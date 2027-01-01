-- Strict reciprocal matching and contract-safe permanent preference alerts.
-- A shift must match both its exact start and end time, and contracts must agree.

CREATE OR REPLACE FUNCTION public.recompute_matches_for_week(p_week_start DATE)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pair RECORD;
  v_a_pref SMALLINT;
  v_b_pref SMALLINT;
  v_a_days_ok BOOLEAN;
  v_b_days_ok BOOLEAN;
  v_a_days_exact BOOLEAN;
  v_b_days_exact BOOLEAN;
  v_cat public.match_category;
  v_count INTEGER := 0;
  v_dedupe_a TEXT;
  v_dedupe_b TEXT;
BEGIN
  UPDATE public.matches
  SET is_active = FALSE, updated_at = timezone('utc', now())
  WHERE week_start = p_week_start;

  FOR v_pair IN
    SELECT
      oa.id AS offer_a_id, oa.user_id AS user_a_id,
      oa.start_time AS a_start, oa.end_time AS a_end,
      oa.day_off_1 AS a_off1, oa.day_off_2 AS a_off2, oa.day_off_3 AS a_off3,
      pa.pref1_start_time AS a_p1_start, pa.pref1_end_time AS a_p1_end,
      pa.pref2_start_time AS a_p2_start, pa.pref2_end_time AS a_p2_end,
      pa.pref3_start_time AS a_p3_start, pa.pref3_end_time AS a_p3_end,
      pa.pref_day_off_1 AS a_pref_off1, pa.pref_day_off_2 AS a_pref_off2, pa.pref_day_off_3 AS a_pref_off3,
      ob.id AS offer_b_id, ob.user_id AS user_b_id,
      ob.start_time AS b_start, ob.end_time AS b_end,
      ob.day_off_1 AS b_off1, ob.day_off_2 AS b_off2, ob.day_off_3 AS b_off3,
      pb.pref1_start_time AS b_p1_start, pb.pref1_end_time AS b_p1_end,
      pb.pref2_start_time AS b_p2_start, pb.pref2_end_time AS b_p2_end,
      pb.pref3_start_time AS b_p3_start, pb.pref3_end_time AS b_p3_end,
      pb.pref_day_off_1 AS b_pref_off1, pb.pref_day_off_2 AS b_pref_off2, pb.pref_day_off_3 AS b_pref_off3
    FROM public.weekly_offers oa
    JOIN public.schedule_preferences pa ON pa.offer_id = oa.id
    JOIN public.profiles pra ON pra.id = oa.user_id AND pra.status = 'approved'
    JOIN public.weekly_offers ob ON ob.week_start = oa.week_start AND oa.user_id < ob.user_id
    JOIN public.schedule_preferences pb ON pb.offer_id = ob.id
    JOIN public.profiles prb ON prb.id = ob.user_id
      AND prb.status = 'approved'
      AND prb.weekly_hours = pra.weekly_hours
    WHERE oa.week_start = p_week_start
      AND oa.status IN ('published', 'matched')
      AND ob.status IN ('published', 'matched')
  LOOP
    v_a_pref := NULL;
    v_b_pref := NULL;

    IF v_pair.a_p1_start = v_pair.b_start AND v_pair.a_p1_end = v_pair.b_end THEN v_a_pref := 1;
    ELSIF v_pair.a_p2_start = v_pair.b_start AND v_pair.a_p2_end = v_pair.b_end THEN v_a_pref := 2;
    ELSIF v_pair.a_p3_start = v_pair.b_start AND v_pair.a_p3_end = v_pair.b_end THEN v_a_pref := 3;
    END IF;

    IF v_pair.b_p1_start = v_pair.a_start AND v_pair.b_p1_end = v_pair.a_end THEN v_b_pref := 1;
    ELSIF v_pair.b_p2_start = v_pair.a_start AND v_pair.b_p2_end = v_pair.a_end THEN v_b_pref := 2;
    ELSIF v_pair.b_p3_start = v_pair.a_start AND v_pair.b_p3_end = v_pair.a_end THEN v_b_pref := 3;
    END IF;

    v_a_days_ok := public.days_off_overlap(v_pair.a_pref_off1, v_pair.a_pref_off2, v_pair.a_pref_off3, v_pair.b_off1, v_pair.b_off2, v_pair.b_off3);
    v_b_days_ok := public.days_off_overlap(v_pair.b_pref_off1, v_pair.b_pref_off2, v_pair.b_pref_off3, v_pair.a_off1, v_pair.a_off2, v_pair.a_off3);
    v_a_days_exact := public.days_off_match_exact(v_pair.a_pref_off1, v_pair.a_pref_off2, v_pair.a_pref_off3, v_pair.b_off1, v_pair.b_off2, v_pair.b_off3);
    v_b_days_exact := public.days_off_match_exact(v_pair.b_pref_off1, v_pair.b_pref_off2, v_pair.b_pref_off3, v_pair.a_off1, v_pair.a_off2, v_pair.a_off3);

    -- Both offered shifts must be explicitly selected by the other employee.
    -- A good match needs at least one side's preferred day off to overlap; perfect needs both exact sets.
    IF v_a_pref IS NOT NULL AND v_b_pref IS NOT NULL AND (v_a_days_ok OR v_b_days_ok) THEN
      v_cat := CASE
        WHEN v_a_days_exact AND v_b_days_exact THEN 'great'::public.match_category
        ELSE 'good'::public.match_category
      END;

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
      v_dedupe_a := 'match:' || p_week_start || ':' || v_pair.user_b_id || ':' || v_cat;
      v_dedupe_b := 'match:' || p_week_start || ':' || v_pair.user_a_id || ':' || v_cat;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (
        v_pair.user_a_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Perfect Match Found!' ELSE 'Good Match Found' END,
        CASE WHEN v_cat = 'great'
          THEN 'All your preferred days off and exact preferred shift times match with a colleague for the week of ' || p_week_start || '.'
          ELSE 'An exact preferred shift time and at least one preferred day off match with a colleague for the week of ' || p_week_start || '.' END,
        '/matches?week=' || p_week_start, v_dedupe_a
      ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (
        v_pair.user_b_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Perfect Match Found!' ELSE 'Good Match Found' END,
        CASE WHEN v_cat = 'great'
          THEN 'All your preferred days off and exact preferred shift times match with a colleague for the week of ' || p_week_start || '.'
          ELSE 'An exact preferred shift time and at least one preferred day off match with a colleague for the week of ' || p_week_start || '.' END,
        '/matches?week=' || p_week_start, v_dedupe_b
      ) ON CONFLICT (user_id, dedupe_key) DO NOTHING;
    END IF;
  END LOOP;

  UPDATE public.weekly_offers wo
  SET status = 'published'
  WHERE wo.week_start = p_week_start AND wo.status = 'matched'
    AND NOT EXISTS (
      SELECT 1 FROM public.matches m
      WHERE m.is_active = TRUE AND (m.offer_a_id = wo.id OR m.offer_b_id = wo.id)
    );

  -- Remove old match alerts that no longer correspond to a current, valid match.
  DELETE FROM public.notifications n
  WHERE n.type::text IN ('good_match', 'great_match')
    AND n.dedupe_key LIKE 'match:' || p_week_start || ':%'
    AND NOT EXISTS (
      SELECT 1
      FROM public.matches m
      WHERE m.is_active = TRUE
        AND m.week_start = p_week_start
        AND n.dedupe_key = 'match:' || p_week_start || ':' ||
          CASE WHEN n.user_id = m.user_a_id THEN m.user_b_id::text ELSE m.user_a_id::text END ||
          ':' || m.category::text
        AND n.user_id IN (m.user_a_id, m.user_b_id)
    );

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_matching_permanent_preferences()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name TEXT;
  v_publisher_hours SMALLINT;
BEGIN
  IF NEW.status <> 'published' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN RETURN NEW; END IF;

  SELECT first_name || ' ' || last_name, weekly_hours
    INTO v_name, v_publisher_hours
  FROM public.profiles
  WHERE id = NEW.user_id;

  INSERT INTO public.notifications(user_id, type, title, body, action_url, dedupe_key)
  SELECT pref.user_id, 'schedule_update',
    'Your preferred shift is available',
    v_name || ' published a schedule that exactly matches one of your permanent preferred shifts and your weekly contract.',
    '/offers?week=' || NEW.week_start,
    'permanent_pref_offer:' || NEW.id || ':' || pref.user_id
  FROM public.permanent_schedule_preferences pref
  JOIN public.profiles recipient ON recipient.id = pref.user_id AND recipient.status = 'approved'
  WHERE pref.user_id <> NEW.user_id
    AND recipient.weekly_hours = v_publisher_hours
    AND (
      (pref.pref1_start_time = NEW.start_time AND pref.pref1_end_time = NEW.end_time)
      OR (pref.pref2_start_time IS NOT NULL AND pref.pref2_start_time = NEW.start_time AND pref.pref2_end_time = NEW.end_time)
      OR (pref.pref3_start_time IS NOT NULL AND pref.pref3_start_time = NEW.start_time AND pref.pref3_end_time = NEW.end_time)
    )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

-- Remove already-stored permanent-preference alerts that fail the corrected exact-time
-- or same-contract rule. This also clears false alerts from the previous implementation.
DELETE FROM public.notifications n
USING public.weekly_offers offer, public.profiles publisher, public.profiles recipient
WHERE n.type::text = 'schedule_update'
  AND n.dedupe_key = 'permanent_pref_offer:' || offer.id || ':' || n.user_id
  AND publisher.id = offer.user_id
  AND recipient.id = n.user_id
  AND (
    publisher.weekly_hours IS DISTINCT FROM recipient.weekly_hours
    OR NOT EXISTS (
      SELECT 1 FROM public.permanent_schedule_preferences pref
      WHERE pref.user_id = recipient.id
        AND (
          (pref.pref1_start_time = offer.start_time AND pref.pref1_end_time = offer.end_time)
          OR (pref.pref2_start_time IS NOT NULL AND pref.pref2_start_time = offer.start_time AND pref.pref2_end_time = offer.end_time)
          OR (pref.pref3_start_time IS NOT NULL AND pref.pref3_start_time = offer.start_time AND pref.pref3_end_time = offer.end_time)
        )
    )
  );

-- Rebuild every existing published week to deactivate any cross-contract or non-exact matches.
DO $$
DECLARE v_week DATE;
BEGIN
  FOR v_week IN
    SELECT DISTINCT week_start
    FROM public.weekly_offers
    WHERE status IN ('published', 'matched')
  LOOP
    PERFORM public.recompute_matches_for_week(v_week);
  END LOOP;
END;
$$;
