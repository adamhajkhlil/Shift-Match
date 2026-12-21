-- Shift-Match: marketplace visibility and reliable swap cancellation alerts.
-- Safe to run once after migrations 0001-0005.

-- Approved employees may browse offers that their owners explicitly published.
-- Drafts, withdrawn offers, pending swaps, and completed offers remain private.
DROP POLICY IF EXISTS "offers_select_published_marketplace" ON public.weekly_offers;
CREATE POLICY "offers_select_published_marketplace" ON public.weekly_offers
  FOR SELECT TO authenticated
  USING (
    public.is_approved(auth.uid())
    AND status IN ('published', 'matched')
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = weekly_offers.user_id AND p.status = 'approved'
    )
  );

-- A marketplace request is still a normal, validated swap request. The receiving
-- employee can accept/reject it through respond_to_swap_request.
CREATE OR REPLACE FUNCTION public.create_swap_request_from_offer(
  p_target_offer_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target RECORD;
  v_requester_offer RECORD;
  v_require_mgmt BOOLEAN;
  v_swap_id UUID;
  v_requester_name TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN
    RAISE EXCEPTION 'Only approved employees can request swaps.';
  END IF;

  SELECT wo.*, p.first_name, p.last_name
    INTO v_target
    FROM public.weekly_offers wo
    JOIN public.profiles p ON p.id = wo.user_id AND p.status = 'approved'
   WHERE wo.id = p_target_offer_id
     AND wo.status IN ('published', 'matched')
   FOR UPDATE OF wo;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This published offer is no longer available.';
  END IF;
  IF v_target.user_id = v_uid THEN
    RAISE EXCEPTION 'You cannot request your own offer.';
  END IF;

  SELECT * INTO v_requester_offer
    FROM public.weekly_offers
   WHERE user_id = v_uid
     AND week_start = v_target.week_start
     AND status IN ('published', 'matched')
   ORDER BY updated_at DESC
   LIMIT 1
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publish your own schedule for this same week before requesting a swap.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.swap_requests sr
    WHERE sr.week_start = v_target.week_start
      AND sr.status IN ('pending', 'accepted_by_colleague', 'awaiting_management')
      AND (
        (sr.requester_id = v_uid AND sr.target_id = v_target.user_id)
        OR (sr.requester_id = v_target.user_id AND sr.target_id = v_uid)
      )
  ) THEN
    RAISE EXCEPTION 'A swap request already exists between these employees for this week.';
  END IF;

  SELECT require_management_approval INTO v_require_mgmt
    FROM public.application_settings WHERE id = 1;
  SELECT first_name || ' ' || last_name INTO v_requester_name
    FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.swap_requests (
    match_id, week_start, requester_id, target_id,
    requester_offer_id, target_offer_id, match_category,
    status, requester_note, requires_management_approval, snapshot
  ) VALUES (
    NULL, v_target.week_start, v_uid, v_target.user_id,
    v_requester_offer.id, v_target.id, 'good',
    'pending', p_note, COALESCE(v_require_mgmt, TRUE),
    jsonb_build_object(
      'requester_hours', to_char(v_requester_offer.start_time, 'HH24:MI') || '-' || to_char(v_requester_offer.end_time, 'HH24:MI'),
      'requester_days_off', jsonb_build_array(v_requester_offer.day_off_1, v_requester_offer.day_off_2),
      'target_hours', to_char(v_target.start_time, 'HH24:MI') || '-' || to_char(v_target.end_time, 'HH24:MI'),
      'target_days_off', jsonb_build_array(v_target.day_off_1, v_target.day_off_2)
    )
  ) RETURNING id INTO v_swap_id;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (
    v_target.user_id, 'swap_request', 'New Swap Request',
    v_requester_name || ' selected your published offer for the week of ' || v_target.week_start || '.',
    '/swaps/' || v_swap_id,
    'swap_req:' || v_swap_id
  ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN v_swap_id;
END;
$$;

-- Replace the existing RPC so a cancellation always alerts the other participant.
CREATE OR REPLACE FUNCTION public.respond_to_swap_request(
  p_swap_id UUID,
  p_action TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS public.swap_status LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sr RECORD;
  v_new_status public.swap_status;
  v_actor_name TEXT;
  v_other_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN
    RAISE EXCEPTION 'Unauthorized.';
  END IF;

  SELECT * INTO v_sr FROM public.swap_requests WHERE id = p_swap_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Swap request not found.'; END IF;
  SELECT first_name || ' ' || last_name INTO v_actor_name FROM public.profiles WHERE id = v_uid;

  IF p_action = 'cancel' THEN
    IF v_sr.requester_id <> v_uid AND v_sr.target_id <> v_uid THEN
      RAISE EXCEPTION 'Only participants can cancel this swap.';
    END IF;
    IF v_sr.status NOT IN ('pending', 'accepted_by_colleague', 'awaiting_management') THEN
      RAISE EXCEPTION 'Cannot cancel a swap in status %.', v_sr.status;
    END IF;
    v_other_id := CASE WHEN v_sr.requester_id = v_uid THEN v_sr.target_id ELSE v_sr.requester_id END;
    v_new_status := 'cancelled';
    UPDATE public.swap_requests
       SET status = v_new_status,
           management_note = COALESCE(p_note, management_note),
           updated_at = timezone('utc', now())
     WHERE id = p_swap_id;
    UPDATE public.weekly_offers SET status = 'published'
     WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id)
       AND status IN ('pending_swap', 'matched');
    PERFORM public.recompute_matches_for_week(v_sr.week_start);
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_other_id, 'swap_rejected', 'Swap Cancelled',
      v_actor_name || ' cancelled the swap for the week of ' || v_sr.week_start || '.',
      '/swaps/' || p_swap_id
    );
    RETURN v_new_status;
  END IF;

  IF v_sr.target_id <> v_uid THEN
    RAISE EXCEPTION 'Only the receiving colleague can accept or reject this request.';
  END IF;
  IF v_sr.status <> 'pending' THEN
    RAISE EXCEPTION 'This swap request is no longer pending.';
  END IF;

  IF p_action = 'reject' THEN
    v_new_status := 'rejected_by_colleague';
    UPDATE public.swap_requests
       SET status = v_new_status, target_response_note = p_note,
           colleague_responded_at = timezone('utc', now())
     WHERE id = p_swap_id;
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (v_sr.requester_id, 'swap_rejected', 'Swap Request Declined',
      v_actor_name || ' declined your swap request for week ' || v_sr.week_start || '.',
      '/swaps/' || p_swap_id);
    RETURN v_new_status;
  ELSIF p_action = 'accept' THEN
    IF v_sr.requires_management_approval THEN
      v_new_status := 'awaiting_management';
      UPDATE public.swap_requests
         SET status = v_new_status, target_response_note = p_note,
             colleague_responded_at = timezone('utc', now())
       WHERE id = p_swap_id;
      UPDATE public.weekly_offers SET status = 'pending_swap'
       WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id);
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      VALUES (v_sr.requester_id, 'swap_accepted', 'Swap Accepted — Awaiting Approval',
        v_actor_name || ' accepted your swap. It is awaiting management approval.',
        '/swaps/' || p_swap_id);
    ELSE
      v_new_status := 'completed';
      UPDATE public.swap_requests
         SET status = v_new_status, target_response_note = p_note,
             colleague_responded_at = timezone('utc', now()),
             completed_at = timezone('utc', now())
       WHERE id = p_swap_id;
      UPDATE public.weekly_offers SET status = 'completed'
       WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id);
      PERFORM public.recompute_matches_for_week(v_sr.week_start);
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      VALUES (v_sr.requester_id, 'swap_approved', 'Swap Completed!',
        v_actor_name || ' accepted your swap for week ' || v_sr.week_start || '.',
        '/swaps/' || p_swap_id);
    END IF;
    RETURN v_new_status;
  ELSE
    RAISE EXCEPTION 'Invalid action.';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_swap_request_from_offer(UUID, TEXT) TO authenticated;
