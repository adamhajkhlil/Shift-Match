-- Add a third ranked preferred schedule and include it in reciprocal matching.
ALTER TABLE public.schedule_preferences
  ADD COLUMN IF NOT EXISTS pref3_start_time TIME,
  ADD COLUMN IF NOT EXISTS pref3_end_time TIME,
  ADD COLUMN IF NOT EXISTS pref3_is_overnight BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.schedule_preferences
  DROP CONSTRAINT IF EXISTS chk_pref3_pair;
ALTER TABLE public.schedule_preferences
  ADD CONSTRAINT chk_pref3_pair CHECK (
    (pref3_start_time IS NULL AND pref3_end_time IS NULL)
    OR (pref3_start_time IS NOT NULL AND pref3_end_time IS NOT NULL)
  );

ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_user_a_matched_pref_check;
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_user_b_matched_pref_check;
ALTER TABLE public.matches ADD CONSTRAINT matches_user_a_matched_pref_check CHECK (user_a_matched_pref IN (1,2,3));
ALTER TABLE public.matches ADD CONSTRAINT matches_user_b_matched_pref_check CHECK (user_b_matched_pref IN (1,2,3));

CREATE OR REPLACE FUNCTION public.validate_schedule_preferences()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_settings RECORD;
  v_dur1 INTEGER;
  v_dur2 INTEGER;
  v_dur3 INTEGER;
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

  IF NEW.pref3_start_time IS NOT NULL AND NEW.pref3_end_time IS NOT NULL THEN
    v_dur3 := public.compute_shift_duration_minutes(NEW.pref3_start_time, NEW.pref3_end_time);
    IF v_dur3 <> v_settings.shift_span_minutes THEN
      RAISE EXCEPTION 'Preference 3 must be exactly % minutes (including % min break).',
        v_settings.shift_span_minutes, v_settings.break_duration_minutes;
    END IF;
    NEW.pref3_is_overnight := (NEW.pref3_end_time <= NEW.pref3_start_time);
  ELSE
    NEW.pref3_is_overnight := FALSE;
  END IF;

  RETURN NEW;
END;
$$;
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
      pa.pref3_start_time AS a_p3_start, pa.pref3_end_time AS a_p3_end,
      pa.pref_day_off_1 AS a_pref_off1, pa.pref_day_off_2 AS a_pref_off2,
      ob.id AS offer_b_id, ob.user_id AS user_b_id,
      ob.start_time AS b_start, ob.end_time AS b_end, ob.day_off_1 AS b_off1, ob.day_off_2 AS b_off2,
      pb.pref1_start_time AS b_p1_start, pb.pref1_end_time AS b_p1_end,
      pb.pref2_start_time AS b_p2_start, pb.pref2_end_time AS b_p2_end,
      pb.pref3_start_time AS b_p3_start, pb.pref3_end_time AS b_p3_end,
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
    ELSIF v_pair.a_p3_start IS NOT NULL AND v_pair.a_p3_start = v_pair.b_start AND v_pair.a_p3_end = v_pair.b_end THEN
      v_a_pref := 3;
    ELSE
      v_a_pref := NULL;
    END IF;

    -- Priority: Preference 1 over Preference 2 for User B wanting User A's hours
    IF v_pair.b_p1_start = v_pair.a_start AND v_pair.b_p1_end = v_pair.a_end THEN
      v_b_pref := 1;
    ELSIF v_pair.b_p2_start IS NOT NULL AND v_pair.b_p2_start = v_pair.a_start AND v_pair.b_p2_end = v_pair.a_end THEN
      v_b_pref := 2;
    ELSIF v_pair.b_p3_start IS NOT NULL AND v_pair.b_p3_start = v_pair.a_start AND v_pair.b_p3_end = v_pair.a_end THEN
      v_b_pref := 3;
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
