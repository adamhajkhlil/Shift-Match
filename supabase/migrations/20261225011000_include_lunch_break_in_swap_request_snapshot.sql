CREATE OR REPLACE FUNCTION public.create_swap_request(p_match_id UUID, p_note TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_match RECORD;
  v_target_id UUID;
  v_req_offer RECORD;
  v_tgt_offer RECORD;
  v_require_mgmt BOOLEAN;
  v_swap_id UUID;
  v_req_name TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN
    RAISE EXCEPTION 'Only approved employees can request swaps.';
  END IF;

  SELECT * INTO v_match FROM public.matches WHERE id = p_match_id AND is_active = TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This match is no longer active.'; END IF;
  IF v_match.user_a_id <> v_uid AND v_match.user_b_id <> v_uid THEN
    RAISE EXCEPTION 'You are not a participant in this match.';
  END IF;

  IF v_match.user_a_id = v_uid THEN
    v_target_id := v_match.user_b_id;
    SELECT * INTO v_req_offer FROM public.weekly_offers WHERE id = v_match.offer_a_id;
    SELECT * INTO v_tgt_offer FROM public.weekly_offers WHERE id = v_match.offer_b_id;
  ELSE
    v_target_id := v_match.user_a_id;
    SELECT * INTO v_req_offer FROM public.weekly_offers WHERE id = v_match.offer_b_id;
    SELECT * INTO v_tgt_offer FROM public.weekly_offers WHERE id = v_match.offer_a_id;
  END IF;

  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;
  SELECT first_name || ' ' || last_name INTO v_req_name FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.swap_requests (
    match_id, week_start, requester_id, target_id, requester_offer_id, target_offer_id,
    match_category, status, requester_note, requires_management_approval, snapshot
  )
  VALUES (
    v_match.id, v_match.week_start, v_uid, v_target_id, v_req_offer.id, v_tgt_offer.id,
    v_match.category, 'pending', p_note, v_require_mgmt,
    jsonb_build_object(
      'requester_hours', to_char(v_req_offer.start_time, 'HH24:MI') || '-' || to_char(v_req_offer.end_time, 'HH24:MI'),
      'requester_break', CASE WHEN v_req_offer.break_start_time IS NULL THEN NULL ELSE to_char(v_req_offer.break_start_time, 'HH24:MI') || '-' || to_char((v_req_offer.break_start_time + interval '1 hour')::time, 'HH24:MI') END,
      'requester_days_off', jsonb_build_array(v_req_offer.day_off_1, v_req_offer.day_off_2, v_req_offer.day_off_3),
      'target_hours', to_char(v_tgt_offer.start_time, 'HH24:MI') || '-' || to_char(v_tgt_offer.end_time, 'HH24:MI'),
      'target_break', CASE WHEN v_tgt_offer.break_start_time IS NULL THEN NULL ELSE to_char(v_tgt_offer.break_start_time, 'HH24:MI') || '-' || to_char((v_tgt_offer.break_start_time + interval '1 hour')::time, 'HH24:MI') END,
      'target_days_off', jsonb_build_array(v_tgt_offer.day_off_1, v_tgt_offer.day_off_2, v_tgt_offer.day_off_3)
    )
  ) RETURNING id INTO v_swap_id;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (v_target_id, 'swap_request', 'New Swap Request',
    v_req_name || ' sent you a swap request for week ' || v_match.week_start || '.',
    '/swaps/' || v_swap_id, 'swap_req:' || v_swap_id)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN v_swap_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_swap_request_from_offer(p_target_offer_id UUID, p_note TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
   WHERE wo.id = p_target_offer_id AND wo.status = 'published'
   FOR UPDATE OF wo;

  IF NOT FOUND THEN RAISE EXCEPTION 'This published offer is no longer available.'; END IF;
  IF v_target.user_id = v_uid THEN RAISE EXCEPTION 'You cannot request your own offer.'; END IF;

  SELECT * INTO v_requester_offer
    FROM public.weekly_offers
   WHERE user_id = v_uid AND week_start = v_target.week_start
     AND status IN ('published', 'matched')
   ORDER BY updated_at DESC LIMIT 1 FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publish your own schedule for this same week before requesting a swap.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.swap_requests sr
    WHERE sr.week_start = v_target.week_start
      AND sr.status IN ('pending', 'accepted_by_colleague', 'awaiting_management')
      AND ((sr.requester_id = v_uid AND sr.target_id = v_target.user_id)
        OR (sr.requester_id = v_target.user_id AND sr.target_id = v_uid))
  ) THEN
    RAISE EXCEPTION 'A swap request already exists between these employees for this week.';
  END IF;

  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;
  SELECT first_name || ' ' || last_name INTO v_requester_name FROM public.profiles WHERE id = v_uid;

  INSERT INTO public.swap_requests (
    match_id, week_start, requester_id, target_id, requester_offer_id, target_offer_id,
    match_category, status, requester_note, requires_management_approval, snapshot
  ) VALUES (
    NULL, v_target.week_start, v_uid, v_target.user_id, v_requester_offer.id, v_target.id,
    'good', 'pending', p_note, COALESCE(v_require_mgmt, TRUE),
    jsonb_build_object(
      'requester_hours', to_char(v_requester_offer.start_time, 'HH24:MI') || '-' || to_char(v_requester_offer.end_time, 'HH24:MI'),
      'requester_break', CASE WHEN v_requester_offer.break_start_time IS NULL THEN NULL ELSE to_char(v_requester_offer.break_start_time, 'HH24:MI') || '-' || to_char((v_requester_offer.break_start_time + interval '1 hour')::time, 'HH24:MI') END,
      'requester_days_off', jsonb_build_array(v_requester_offer.day_off_1, v_requester_offer.day_off_2, v_requester_offer.day_off_3),
      'target_hours', to_char(v_target.start_time, 'HH24:MI') || '-' || to_char(v_target.end_time, 'HH24:MI'),
      'target_break', CASE WHEN v_target.break_start_time IS NULL THEN NULL ELSE to_char(v_target.break_start_time, 'HH24:MI') || '-' || to_char((v_target.break_start_time + interval '1 hour')::time, 'HH24:MI') END,
      'target_days_off', jsonb_build_array(v_target.day_off_1, v_target.day_off_2, v_target.day_off_3)
    )
  ) RETURNING id INTO v_swap_id;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (v_target.user_id, 'swap_request', 'New Swap Request',
    v_requester_name || ' selected your published offer for the week of ' || v_target.week_start || '.',
    '/swaps/' || v_swap_id, 'swap_req:' || v_swap_id)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN v_swap_id;
END;
$function$;
