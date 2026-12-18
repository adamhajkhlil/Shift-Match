-- =============================================================================
-- ShiftMatch Migration 0003: Backend Validation, Matching Engine,
-- Swap Request Workflow RPCs, Atomic Owner Setup, and Audit Logging
-- =============================================================================

-- ---------- SHIFT DURATION HELPER (HANDLES OVERNIGHT SHIFTS) ----------
CREATE OR REPLACE FUNCTION public.compute_shift_duration_minutes(p_start TIME, p_end TIME)
RETURNS INTEGER LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_start_min INTEGER;
  v_end_min INTEGER;
BEGIN
  v_start_min := EXTRACT(HOUR FROM p_start)::int * 60 + EXTRACT(MINUTE FROM p_start)::int;
  v_end_min := EXTRACT(HOUR FROM p_end)::int * 60 + EXTRACT(MINUTE FROM p_end)::int;
  IF v_end_min <= v_start_min THEN
    RETURN (1440 - v_start_min) + v_end_min;
  END IF;
  RETURN v_end_min - v_start_min;
END;
$$;

-- ---------- VALIDATE WEEKLY OFFER DURATION ----------
CREATE OR REPLACE FUNCTION public.validate_weekly_offer()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_settings RECORD;
  v_duration INTEGER;
BEGIN
  SELECT shift_span_minutes, break_duration_minutes
    INTO v_settings
    FROM public.application_settings
    WHERE id = 1;

  v_duration := public.compute_shift_duration_minutes(NEW.start_time, NEW.end_time);

  IF v_duration <> v_settings.shift_span_minutes THEN
    RAISE EXCEPTION 'Invalid shift duration: % minutes. Expected exactly % minutes (including % min break).',
      v_duration, v_settings.shift_span_minutes, v_settings.break_duration_minutes;
  END IF;

  NEW.is_overnight := (NEW.end_time <= NEW.start_time);
  NEW.shift_span_minutes := v_duration;
  NEW.paid_minutes := v_duration - v_settings.break_duration_minutes;

  -- Prevent modifying an offer that is already completed or locked in an approved swap
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' THEN
    RAISE EXCEPTION 'Completed schedule offers cannot be modified.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_weekly_offer
  BEFORE INSERT OR UPDATE ON public.weekly_offers
  FOR EACH ROW EXECUTE FUNCTION public.validate_weekly_offer();

-- ---------- VALIDATE SCHEDULE PREFERENCES DURATION ----------
CREATE OR REPLACE FUNCTION public.validate_schedule_preferences()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_settings RECORD;
  v_dur1 INTEGER;
  v_dur2 INTEGER;
BEGIN
  SELECT shift_span_minutes, break_duration_minutes
    INTO v_settings
    FROM public.application_settings
    WHERE id = 1;

  v_dur1 := public.compute_shift_duration_minutes(NEW.pref1_start_time, NEW.pref1_end_time);
  IF v_dur1 <> v_settings.shift_span_minutes THEN
    RAISE EXCEPTION 'Preference 1 must be exactly % minutes (including % min break).',
      v_settings.shift_span_minutes, v_settings.break_duration_minutes;
  END IF;
  NEW.pref1_is_overnight := (NEW.pref1_end_time <= NEW.pref1_start_time);

  IF NEW.pref2_start_time IS NOT NULL AND NEW.pref2_end_time IS NOT NULL THEN
    v_dur2 := public.compute_shift_duration_minutes(NEW.pref2_start_time, NEW.pref2_end_time);
    IF v_dur2 <> v_settings.shift_span_minutes THEN
      RAISE EXCEPTION 'Preference 2 must be exactly % minutes (including % min break).',
        v_settings.shift_span_minutes, v_settings.break_duration_minutes;
    END IF;
    NEW.pref2_is_overnight := (NEW.pref2_end_time <= NEW.pref2_start_time);
  ELSE
    NEW.pref2_is_overnight := FALSE;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_schedule_preferences
  BEFORE INSERT OR UPDATE ON public.schedule_preferences
  FOR EACH ROW EXECUTE FUNCTION public.validate_schedule_preferences();

-- ---------- DAYS OFF SET EQUALITY HELPER ----------
CREATE OR REPLACE FUNCTION public.days_off_match_exact(
  a1 DATE, a2 DATE,
  b1 DATE, b2 DATE
)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT (a1 = b1 AND a2 = b2) OR (a1 = b2 AND a2 = b1);
$$;

-- ---------- TRUSTED BACKEND RECIPROCAL MATCHING ENGINE ----------
CREATE OR REPLACE FUNCTION public.recompute_matches_for_week(p_week_start DATE)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pair RECORD;
  v_a_pref SMALLINT;
  v_b_pref SMALLINT;
  v_a_days_ok BOOLEAN;
  v_b_days_ok BOOLEAN;
  v_cat public.match_category;
  v_count INTEGER := 0;
  v_dedupe_a TEXT;
  v_dedupe_b TEXT;
  v_name_a TEXT;
  v_name_b TEXT;
BEGIN
  -- Deactivate existing matches for the week; we will reactivate/upsert valid ones
  UPDATE public.matches
  SET is_active = FALSE, updated_at = timezone('utc', now())
  WHERE week_start = p_week_start;

  -- Evaluate all unique pairs (canonical ordering user_a_id < user_b_id)
  FOR v_pair IN
    SELECT
      oa.id AS offer_a_id, oa.user_id AS user_a_id,
      oa.start_time AS a_start, oa.end_time AS a_end, oa.day_off_1 AS a_off1, oa.day_off_2 AS a_off2,
      pa.pref1_start_time AS a_p1_start, pa.pref1_end_time AS a_p1_end,
      pa.pref2_start_time AS a_p2_start, pa.pref2_end_time AS a_p2_end,
      pa.pref_day_off_1 AS a_pref_off1, pa.pref_day_off_2 AS a_pref_off2,
      ob.id AS offer_b_id, ob.user_id AS user_b_id,
      ob.start_time AS b_start, ob.end_time AS b_end, ob.day_off_1 AS b_off1, ob.day_off_2 AS b_off2,
      pb.pref1_start_time AS b_p1_start, pb.pref1_end_time AS b_p1_end,
      pb.pref2_start_time AS b_p2_start, pb.pref2_end_time AS b_p2_end,
      pb.pref_day_off_1 AS b_pref_off1, pb.pref_day_off_2 AS b_pref_off2,
      pra.first_name || ' ' || pra.last_name AS name_a,
      prb.first_name || ' ' || prb.last_name AS name_b
    FROM public.weekly_offers oa
    JOIN public.schedule_preferences pa ON pa.offer_id = oa.id
    JOIN public.profiles pra ON pra.id = oa.user_id AND pra.status = 'approved'
    JOIN public.weekly_offers ob ON ob.week_start = oa.week_start AND oa.user_id < ob.user_id
    JOIN public.schedule_preferences pb ON pb.offer_id = ob.id
    JOIN public.profiles prb ON prb.id = ob.user_id AND prb.status = 'approved'
    WHERE oa.week_start = p_week_start
      AND oa.status IN ('published', 'matched')
      AND ob.status IN ('published', 'matched')
  LOOP
    -- Priority: Preference 1 over Preference 2 for User A wanting User B's hours
    IF v_pair.a_p1_start = v_pair.b_start AND v_pair.a_p1_end = v_pair.b_end THEN
      v_a_pref := 1;
    ELSIF v_pair.a_p2_start IS NOT NULL AND v_pair.a_p2_start = v_pair.b_start AND v_pair.a_p2_end = v_pair.b_end THEN
      v_a_pref := 2;
    ELSE
      v_a_pref := NULL;
    END IF;

    -- Priority: Preference 1 over Preference 2 for User B wanting User A's hours
    IF v_pair.b_p1_start = v_pair.a_start AND v_pair.b_p1_end = v_pair.a_end THEN
      v_b_pref := 1;
    ELSIF v_pair.b_p2_start IS NOT NULL AND v_pair.b_p2_start = v_pair.a_start AND v_pair.b_p2_end = v_pair.a_end THEN
      v_b_pref := 2;
    ELSE
      v_b_pref := NULL;
    END IF;

    -- Reciprocal requirement: BOTH must receive hours they selected
    IF v_a_pref IS NOT NULL AND v_b_pref IS NOT NULL THEN
      v_a_days_ok := public.days_off_match_exact(v_pair.a_pref_off1, v_pair.a_pref_off2, v_pair.b_off1, v_pair.b_off2);
      v_b_days_ok := public.days_off_match_exact(v_pair.b_pref_off1, v_pair.b_pref_off2, v_pair.a_off1, v_pair.a_off2);

      IF v_a_days_ok AND v_b_days_ok THEN
        v_cat := 'great';
      ELSE
        v_cat := 'good';
      END IF;

      INSERT INTO public.matches (
        week_start, offer_a_id, offer_b_id, user_a_id, user_b_id,
        category, user_a_matched_pref, user_b_matched_pref,
        days_off_match_a, days_off_match_b, is_active
      )
      VALUES (
        p_week_start, v_pair.offer_a_id, v_pair.offer_b_id, v_pair.user_a_id, v_pair.user_b_id,
        v_cat, v_a_pref, v_b_pref, v_a_days_ok, v_b_days_ok, TRUE
      )
      ON CONFLICT (week_start, user_a_id, user_b_id) DO UPDATE SET
        offer_a_id = EXCLUDED.offer_a_id,
        offer_b_id = EXCLUDED.offer_b_id,
        category = EXCLUDED.category,
        user_a_matched_pref = EXCLUDED.user_a_matched_pref,
        user_b_matched_pref = EXCLUDED.user_b_matched_pref,
        days_off_match_a = EXCLUDED.days_off_match_a,
        days_off_match_b = EXCLUDED.days_off_match_b,
        is_active = TRUE,
        updated_at = timezone('utc', now());

      v_count := v_count + 1;

      -- Update offers to 'matched' if they are currently 'published'
      UPDATE public.weekly_offers
      SET status = 'matched'
      WHERE id IN (v_pair.offer_a_id, v_pair.offer_b_id) AND status = 'published';

      -- Deduplicated notifications per user, pair, week, and category
      v_dedupe_a := 'match:' || p_week_start || ':' || v_pair.user_b_id || ':' || v_cat;
      v_dedupe_b := 'match:' || p_week_start || ':' || v_pair.user_a_id || ':' || v_cat;
      v_name_a := v_pair.name_a;
      v_name_b := v_pair.name_b;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (
        v_pair.user_a_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Great Match Found!' ELSE 'Good Match Found' END,
        v_name_b || ' matches your Preference ' || v_a_pref || ' for the week of ' || p_week_start || '.',
        '/matches?week=' || p_week_start,
        v_dedupe_a
      ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (
        v_pair.user_b_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Great Match Found!' ELSE 'Good Match Found' END,
        v_name_a || ' matches your Preference ' || v_b_pref || ' for the week of ' || p_week_start || '.',
        '/matches?week=' || p_week_start,
        v_dedupe_b
      ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;
    END IF;
  END LOOP;

  -- Revert 'matched' offers back to 'published' if they no longer have active matches
  UPDATE public.weekly_offers wo
  SET status = 'published'
  WHERE wo.week_start = p_week_start
    AND wo.status = 'matched'
    AND NOT EXISTS (
      SELECT 1 FROM public.matches m
      WHERE m.is_active = TRUE AND (m.offer_a_id = wo.id OR m.offer_b_id = wo.id)
    );

  RETURN v_count;
END;
$$;

-- Trigger automatic recompute whenever offers or preferences change
CREATE OR REPLACE FUNCTION public.trigger_recompute_matches()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_matches_for_week(OLD.week_start);
    RETURN OLD;
  ELSE
    PERFORM public.recompute_matches_for_week(NEW.week_start);
    RETURN NEW;
  END IF;
END;
$$;

CREATE TRIGGER trg_offers_recompute_matches
  AFTER INSERT OR UPDATE OF start_time, end_time, day_off_1, day_off_2, status ON public.weekly_offers
  FOR EACH ROW EXECUTE FUNCTION public.trigger_recompute_matches();

CREATE TRIGGER trg_prefs_recompute_matches
  AFTER INSERT OR UPDATE OR DELETE ON public.schedule_preferences
  FOR EACH ROW EXECUTE FUNCTION public.trigger_recompute_matches();

-- Recompute when a user is suspended or approved
CREATE OR REPLACE FUNCTION public.trigger_recompute_on_profile_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_week DATE;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    FOR v_week IN
      SELECT DISTINCT week_start FROM public.weekly_offers
      WHERE user_id = NEW.id AND status IN ('published', 'matched')
    LOOP
      PERFORM public.recompute_matches_for_week(v_week);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profile_status_recompute
  AFTER UPDATE OF status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trigger_recompute_on_profile_status();

-- ---------- SWAP REQUEST WORKFLOW RPCs ----------
CREATE OR REPLACE FUNCTION public.create_swap_request(
  p_match_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This match is no longer active.';
  END IF;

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
    match_id, week_start, requester_id, target_id,
    requester_offer_id, target_offer_id, match_category,
    status, requester_note, requires_management_approval, snapshot
  )
  VALUES (
    v_match.id, v_match.week_start, v_uid, v_target_id,
    v_req_offer.id, v_tgt_offer.id, v_match.category,
    'pending', p_note, v_require_mgmt,
    jsonb_build_object(
      'requester_hours', to_char(v_req_offer.start_time, 'HH24:MI') || '-' || to_char(v_req_offer.end_time, 'HH24:MI'),
      'requester_days_off', jsonb_build_array(v_req_offer.day_off_1, v_req_offer.day_off_2),
      'target_hours', to_char(v_tgt_offer.start_time, 'HH24:MI') || '-' || to_char(v_tgt_offer.end_time, 'HH24:MI'),
      'target_days_off', jsonb_build_array(v_tgt_offer.day_off_1, v_tgt_offer.day_off_2)
    )
  )
  RETURNING id INTO v_swap_id;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (
    v_target_id, 'swap_request', 'New Swap Request',
    v_req_name || ' sent you a swap request for week ' || v_match.week_start || '.',
    '/swaps/' || v_swap_id,
    'swap_req:' || v_swap_id
  ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN v_swap_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_swap_request(
  p_swap_id UUID,
  p_action TEXT, -- 'accept', 'reject', 'cancel'
  p_note TEXT DEFAULT NULL
)
RETURNS public.swap_status LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sr RECORD;
  v_new_status public.swap_status;
  v_actor_name TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN
    RAISE EXCEPTION 'Unauthorized.';
  END IF;

  SELECT * INTO v_sr FROM public.swap_requests WHERE id = p_swap_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Swap request not found.';
  END IF;

  SELECT first_name || ' ' || last_name INTO v_actor_name FROM public.profiles WHERE id = v_uid;

  IF p_action = 'cancel' THEN
    IF v_sr.requester_id <> v_uid AND v_sr.target_id <> v_uid THEN
      RAISE EXCEPTION 'Only participants can cancel this swap.';
    END IF;
    IF v_sr.status NOT IN ('pending', 'accepted_by_colleague', 'awaiting_management') THEN
      RAISE EXCEPTION 'Cannot cancel a swap in status %.', v_sr.status;
    END IF;
    v_new_status := 'cancelled';
    UPDATE public.swap_requests SET status = v_new_status WHERE id = p_swap_id;
    UPDATE public.weekly_offers SET status = 'published'
      WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id) AND status = 'pending_swap';
    PERFORM public.recompute_matches_for_week(v_sr.week_start);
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
      SET status = v_new_status, target_response_note = p_note, colleague_responded_at = timezone('utc', now())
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
        SET status = v_new_status, target_response_note = p_note, colleague_responded_at = timezone('utc', now())
        WHERE id = p_swap_id;
      UPDATE public.weekly_offers SET status = 'pending_swap'
        WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id);
      INSERT INTO public.notifications (user_id, type, title, body, action_url)
      VALUES (v_sr.requester_id, 'swap_accepted', 'Swap Accepted — Awaiting Approval',
        v_actor_name || ' accepted your swap! It is now awaiting management approval.',
        '/swaps/' || p_swap_id);
    ELSE
      v_new_status := 'completed';
      UPDATE public.swap_requests
        SET status = v_new_status, target_response_note = p_note,
            colleague_responded_at = timezone('utc', now()), completed_at = timezone('utc', now())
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

CREATE OR REPLACE FUNCTION public.review_swap_as_management(
  p_swap_id UUID,
  p_decision TEXT, -- 'approve' or 'reject'
  p_note TEXT DEFAULT NULL
)
RETURNS public.swap_status LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_sr RECORD;
  v_new_status public.swap_status;
BEGIN
  IF NOT public.has_permission(v_uid, 'can_approve_swaps') THEN
    RAISE EXCEPTION 'You are not authorized to approve or reject swaps.';
  END IF;

  SELECT * INTO v_sr FROM public.swap_requests WHERE id = p_swap_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Swap request not found.';
  END IF;

  -- Prevent anyone from approving their own swap as a manager
  IF v_sr.requester_id = v_uid OR v_sr.target_id = v_uid THEN
    RAISE EXCEPTION 'You cannot approve or reject your own swap request.';
  END IF;

  IF v_sr.status NOT IN ('awaiting_management', 'accepted_by_colleague') THEN
    RAISE EXCEPTION 'Swap is not awaiting management review.';
  END IF;

  IF p_decision = 'approve' THEN
    v_new_status := 'completed';
    UPDATE public.swap_requests
      SET status = v_new_status, management_note = p_note,
          reviewed_by = v_uid, reviewed_at = timezone('utc', now()), completed_at = timezone('utc', now())
      WHERE id = p_swap_id;
    UPDATE public.weekly_offers SET status = 'completed'
      WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id);
    PERFORM public.recompute_matches_for_week(v_sr.week_start);

    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES
      (v_sr.requester_id, 'swap_approved', 'Swap Approved!', 'Your swap for week ' || v_sr.week_start || ' was approved and completed.', '/swaps/' || p_swap_id),
      (v_sr.target_id, 'swap_approved', 'Swap Approved!', 'Your swap for week ' || v_sr.week_start || ' was approved and completed.', '/swaps/' || p_swap_id);
  ELSIF p_decision = 'reject' THEN
    v_new_status := 'rejected_by_management';
    UPDATE public.swap_requests
      SET status = v_new_status, management_note = p_note,
          reviewed_by = v_uid, reviewed_at = timezone('utc', now())
      WHERE id = p_swap_id;
    UPDATE public.weekly_offers SET status = 'published'
      WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id) AND status = 'pending_swap';
    PERFORM public.recompute_matches_for_week(v_sr.week_start);

    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES
      (v_sr.requester_id, 'swap_rejected_management', 'Swap Rejected by Management', 'Your swap for week ' || v_sr.week_start || ' was not approved.', '/swaps/' || p_swap_id),
      (v_sr.target_id, 'swap_rejected_management', 'Swap Rejected by Management', 'Your swap for week ' || v_sr.week_start || ' was not approved.', '/swaps/' || p_swap_id);
  ELSE
    RAISE EXCEPTION 'Invalid decision.';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_uid, 'swap_' || p_decision, 'swap_request', p_swap_id::text, jsonb_build_object('week_start', v_sr.week_start, 'note', p_note));

  RETURN v_new_status;
END;
$$;

-- ---------- CONVERSATION TIMESTAMP & NOTIFICATION TRIGGER ----------
CREATE OR REPLACE FUNCTION public.on_new_message()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_conv RECORD;
  v_sender_name TEXT;
  v_member RECORD;
BEGIN
  UPDATE public.conversations SET last_message_at = NEW.created_at WHERE id = NEW.conversation_id;
  SELECT * INTO v_conv FROM public.conversations WHERE id = NEW.conversation_id;
  SELECT first_name || ' ' || last_name INTO v_sender_name FROM public.profiles WHERE id = NEW.sender_id;

  FOR v_member IN
    SELECT user_id FROM public.conversation_members
    WHERE conversation_id = NEW.conversation_id AND user_id <> NEW.sender_id
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, action_url)
    VALUES (
      v_member.user_id,
      CASE WHEN v_conv.type = 'group' THEN 'group_message'::public.notification_type ELSE 'private_message'::public.notification_type END,
      CASE WHEN v_conv.type = 'group' THEN COALESCE(v_conv.name, 'Group Chat') ELSE v_sender_name END,
      left(NEW.body, 140),
      '/messages/' || NEW.conversation_id
    );
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_on_new_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.on_new_message();

-- ---------- START OR GET PRIVATE CONVERSATION RPC ----------
CREATE OR REPLACE FUNCTION public.get_or_create_private_conversation(p_other_user_id UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_conv_id UUID;
  v_type public.conversation_type := 'private';
  v_is_mgmt BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) OR NOT public.is_approved(p_other_user_id) THEN
    RAISE EXCEPTION 'Both users must be approved employees.';
  END IF;
  IF v_uid = p_other_user_id THEN
    RAISE EXCEPTION 'Cannot start a conversation with yourself.';
  END IF;

  SELECT c.id INTO v_conv_id
  FROM public.conversations c
  JOIN public.conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = v_uid
  JOIN public.conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = p_other_user_id
  WHERE c.type IN ('private', 'management_direct')
  LIMIT 1;

  IF v_conv_id IS NOT NULL THEN
    RETURN v_conv_id;
  END IF;

  IF public.is_management(v_uid) OR public.is_management(p_other_user_id) THEN
    v_type := 'management_direct';
    v_is_mgmt := TRUE;
  END IF;

  INSERT INTO public.conversations (type, created_by, is_management_channel)
  VALUES (v_type, v_uid, v_is_mgmt)
  RETURNING id INTO v_conv_id;

  INSERT INTO public.conversation_members (conversation_id, user_id, is_admin)
  VALUES (v_conv_id, v_uid, TRUE), (v_conv_id, p_other_user_id, FALSE);

  RETURN v_conv_id;
END;
$$;
