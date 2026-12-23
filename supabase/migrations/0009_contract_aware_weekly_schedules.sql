-- ShiftMatch 0009: contract-aware schedules, weekly days off and reciprocal match tiers.
ALTER TABLE public.weekly_offers ADD COLUMN IF NOT EXISTS day_off_3 DATE;
ALTER TABLE public.schedule_preferences ADD COLUMN IF NOT EXISTS pref_day_off_3 DATE;

ALTER TABLE public.matches
  ALTER COLUMN user_a_matched_pref DROP NOT NULL,
  ALTER COLUMN user_b_matched_pref DROP NOT NULL;

ALTER TABLE public.weekly_offers
  DROP CONSTRAINT IF EXISTS chk_day_off_3_in_week,
  DROP CONSTRAINT IF EXISTS chk_day_off_3_distinct;
ALTER TABLE public.weekly_offers
  ADD CONSTRAINT chk_day_off_3_in_week CHECK (day_off_3 IS NULL OR day_off_3 BETWEEN week_start AND week_end),
  ADD CONSTRAINT chk_day_off_3_distinct CHECK (day_off_3 IS NULL OR (day_off_3 <> day_off_1 AND day_off_3 <> day_off_2));

ALTER TABLE public.schedule_preferences
  DROP CONSTRAINT IF EXISTS chk_pref_day_off_3_in_week,
  DROP CONSTRAINT IF EXISTS chk_pref_day_off_3_distinct;
ALTER TABLE public.schedule_preferences
  ADD CONSTRAINT chk_pref_day_off_3_in_week CHECK (pref_day_off_3 IS NULL OR pref_day_off_3 BETWEEN week_start AND (week_start + 6)),
  ADD CONSTRAINT chk_pref_day_off_3_distinct CHECK (pref_day_off_3 IS NULL OR (pref_day_off_3 <> pref_day_off_1 AND pref_day_off_3 <> pref_day_off_2));

CREATE OR REPLACE FUNCTION public.days_off_overlap(a1 DATE, a2 DATE, a3 DATE, b1 DATE, b2 DATE, b3 DATE)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM unnest(ARRAY[a1,a2,a3]) AS a(day_off)
    JOIN unnest(ARRAY[b1,b2,b3]) AS b(day_off) USING (day_off)
    WHERE a.day_off IS NOT NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.days_off_match_exact(a1 DATE, a2 DATE, a3 DATE, b1 DATE, b2 DATE, b3 DATE)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT
    ARRAY(SELECT d FROM unnest(ARRAY[a1,a2,a3]) AS x(d) WHERE d IS NOT NULL ORDER BY d)
    =
    ARRAY(SELECT d FROM unnest(ARRAY[b1,b2,b3]) AS x(d) WHERE d IS NOT NULL ORDER BY d);
$$;

CREATE OR REPLACE FUNCTION public.validate_weekly_offer()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_weekly_hours SMALLINT;
  v_expected_span INTEGER;
  v_break_minutes INTEGER;
  v_duration INTEGER;
BEGIN
  SELECT weekly_hours INTO v_weekly_hours FROM public.profiles WHERE id = NEW.user_id;
  v_weekly_hours := COALESCE(v_weekly_hours, 40);
  v_expected_span := CASE WHEN v_weekly_hours = 28 THEN 420 ELSE 540 END;
  v_break_minutes := CASE WHEN v_weekly_hours = 28 THEN 0 ELSE 60 END;
  v_duration := public.compute_shift_duration_minutes(NEW.start_time, NEW.end_time);

  IF v_duration <> v_expected_span THEN
    RAISE EXCEPTION 'This %h contract requires a % hour shift span per working day.', v_weekly_hours, v_expected_span / 60;
  END IF;

  IF v_weekly_hours = 28 THEN
    IF NEW.day_off_3 IS NULL THEN RAISE EXCEPTION 'A 28-hour schedule requires three days off.'; END IF;
  ELSE
    NEW.day_off_3 := NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' THEN
    RAISE EXCEPTION 'Completed schedule offers cannot be modified.';
  END IF;

  NEW.is_overnight := (NEW.end_time <= NEW.start_time);
  NEW.shift_span_minutes := v_duration;
  NEW.paid_minutes := v_duration - v_break_minutes;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_schedule_preferences()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_weekly_hours SMALLINT;
  v_expected_span INTEGER;
  v_dur INTEGER;
BEGIN
  SELECT weekly_hours INTO v_weekly_hours FROM public.profiles WHERE id = NEW.user_id;
  v_weekly_hours := COALESCE(v_weekly_hours, 40);
  v_expected_span := CASE WHEN v_weekly_hours = 28 THEN 420 ELSE 540 END;

  v_dur := public.compute_shift_duration_minutes(NEW.pref1_start_time, NEW.pref1_end_time);
  IF v_dur <> v_expected_span THEN RAISE EXCEPTION 'Preferred shift 1 must span exactly % minutes.', v_expected_span; END IF;
  NEW.pref1_is_overnight := (NEW.pref1_end_time <= NEW.pref1_start_time);

  IF NEW.pref2_start_time IS NOT NULL AND NEW.pref2_end_time IS NOT NULL THEN
    v_dur := public.compute_shift_duration_minutes(NEW.pref2_start_time, NEW.pref2_end_time);
    IF v_dur <> v_expected_span THEN RAISE EXCEPTION 'Preferred shift 2 must span exactly % minutes.', v_expected_span; END IF;
    NEW.pref2_is_overnight := (NEW.pref2_end_time <= NEW.pref2_start_time);
  ELSE
    NEW.pref2_is_overnight := FALSE;
  END IF;

  IF NEW.pref3_start_time IS NOT NULL AND NEW.pref3_end_time IS NOT NULL THEN
    v_dur := public.compute_shift_duration_minutes(NEW.pref3_start_time, NEW.pref3_end_time);
    IF v_dur <> v_expected_span THEN RAISE EXCEPTION 'Preferred shift 3 must span exactly % minutes.', v_expected_span; END IF;
    NEW.pref3_is_overnight := (NEW.pref3_end_time <= NEW.pref3_start_time);
  ELSE
    NEW.pref3_is_overnight := FALSE;
  END IF;

  IF v_weekly_hours = 28 AND NEW.pref_day_off_3 IS NULL THEN
    RAISE EXCEPTION 'A 28-hour schedule requires three preferred days off.';
  END IF;
  IF v_weekly_hours = 40 THEN NEW.pref_day_off_3 := NULL; END IF;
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
    JOIN public.profiles prb ON prb.id = ob.user_id AND prb.status = 'approved' AND prb.weekly_hours = pra.weekly_hours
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

    -- A good match requires at least one requested day off to overlap for both employees.
    -- A perfect match additionally requires every day off and both preferred shift times to match.
    IF v_a_days_ok AND v_b_days_ok THEN
      v_cat := CASE WHEN v_a_days_exact AND v_b_days_exact AND v_a_pref IS NOT NULL AND v_b_pref IS NOT NULL
                    THEN 'great'::public.match_category ELSE 'good'::public.match_category END;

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
      UPDATE public.weekly_offers SET status = 'matched'
      WHERE id IN (v_pair.offer_a_id, v_pair.offer_b_id) AND status = 'published';

      v_dedupe_a := 'match:' || p_week_start || ':' || v_pair.user_b_id || ':' || v_cat;
      v_dedupe_b := 'match:' || p_week_start || ':' || v_pair.user_a_id || ':' || v_cat;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (v_pair.user_a_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Perfect Match Found!' ELSE 'Good Match Found' END,
        CASE WHEN v_cat = 'great' THEN 'All your days off and preferred shift times match with a colleague for the week of ' || p_week_start || '.'
             ELSE 'At least one of your preferred days off matches a colleague for the week of ' || p_week_start || '.' END,
        '/matches?week=' || p_week_start, v_dedupe_a)
      ON CONFLICT (user_id, dedupe_key) DO NOTHING;

      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (v_pair.user_b_id,
        CASE WHEN v_cat = 'great' THEN 'great_match'::public.notification_type ELSE 'good_match'::public.notification_type END,
        CASE WHEN v_cat = 'great' THEN 'Perfect Match Found!' ELSE 'Good Match Found' END,
        CASE WHEN v_cat = 'great' THEN 'All your days off and preferred shift times match with a colleague for the week of ' || p_week_start || '.'
             ELSE 'At least one of your preferred days off matches a colleague for the week of ' || p_week_start || '.' END,
        '/matches?week=' || p_week_start, v_dedupe_b)
      ON CONFLICT (user_id, dedupe_key) DO NOTHING;
    END IF;
  END LOOP;

  UPDATE public.weekly_offers wo
  SET status = 'published'
  WHERE wo.week_start = p_week_start AND wo.status = 'matched'
    AND NOT EXISTS (SELECT 1 FROM public.matches m WHERE m.is_active = TRUE AND (m.offer_a_id = wo.id OR m.offer_b_id = wo.id));

  RETURN v_count;
END;
$$;

DROP TRIGGER IF EXISTS trg_offers_recompute_matches ON public.weekly_offers;
CREATE TRIGGER trg_offers_recompute_matches
  AFTER INSERT OR UPDATE OF start_time, end_time, day_off_1, day_off_2, day_off_3, status ON public.weekly_offers
  FOR EACH ROW EXECUTE FUNCTION public.trigger_recompute_matches();

CREATE OR REPLACE FUNCTION public.recompute_matches_after_contract_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_offer RECORD;
  v_week DATE;
  v_span INTEGER;
  v_third_day DATE;
BEGIN
  IF OLD.weekly_hours IS DISTINCT FROM NEW.weekly_hours THEN
    v_span := CASE WHEN NEW.weekly_hours = 28 THEN 420 ELSE 540 END;
    FOR v_offer IN
      SELECT * FROM public.weekly_offers
      WHERE user_id = NEW.id AND status IN ('draft', 'published', 'matched')
    LOOP
      v_third_day := NULL;
      IF NEW.weekly_hours = 28 THEN
        SELECT d::date INTO v_third_day
        FROM generate_series(v_offer.week_start::timestamp, v_offer.week_end::timestamp, interval '1 day') AS days(d)
        WHERE d::date NOT IN (v_offer.day_off_1, v_offer.day_off_2)
          AND d::date NOT IN (
            SELECT pref_day_off_1 FROM public.schedule_preferences WHERE offer_id = v_offer.id
            UNION SELECT pref_day_off_2 FROM public.schedule_preferences WHERE offer_id = v_offer.id
          )
        ORDER BY d DESC LIMIT 1;
        IF v_third_day IS NULL THEN
          SELECT d::date INTO v_third_day
          FROM generate_series(v_offer.week_start::timestamp, v_offer.week_end::timestamp, interval '1 day') AS days(d)
          WHERE d::date NOT IN (v_offer.day_off_1, v_offer.day_off_2)
          ORDER BY d DESC LIMIT 1;
        END IF;
      END IF;

      UPDATE public.weekly_offers
      SET end_time = (start_time + make_interval(mins => v_span))::time,
          day_off_3 = v_third_day
      WHERE id = v_offer.id;

      UPDATE public.schedule_preferences
      SET pref1_end_time = (pref1_start_time + make_interval(mins => v_span))::time,
          pref2_end_time = CASE WHEN pref2_start_time IS NULL THEN NULL ELSE (pref2_start_time + make_interval(mins => v_span))::time END,
          pref3_end_time = CASE WHEN pref3_start_time IS NULL THEN NULL ELSE (pref3_start_time + make_interval(mins => v_span))::time END,
          pref_day_off_3 = v_third_day
      WHERE offer_id = v_offer.id;
    END LOOP;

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

DROP TRIGGER IF EXISTS trg_profiles_contract_hours_changed ON public.profiles;
CREATE TRIGGER trg_profiles_contract_hours_changed
AFTER UPDATE OF weekly_hours ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.recompute_matches_after_contract_change();

CREATE OR REPLACE FUNCTION public.validate_swap_contract_match()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_requester_hours SMALLINT;
  v_target_hours SMALLINT;
BEGIN
  SELECT weekly_hours INTO v_requester_hours FROM public.profiles WHERE id = NEW.requester_id;
  SELECT weekly_hours INTO v_target_hours FROM public.profiles WHERE id = NEW.target_id;
  IF v_requester_hours IS DISTINCT FROM v_target_hours THEN
    RAISE EXCEPTION 'Swap requests are only allowed between employees on the same weekly contract.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_swap_contract_match ON public.swap_requests;
CREATE TRIGGER trg_validate_swap_contract_match
BEFORE INSERT OR UPDATE OF requester_id, target_id ON public.swap_requests
FOR EACH ROW EXECUTE FUNCTION public.validate_swap_contract_match();

-- Rebuild all currently published weeks with the new same-contract and match-tier rules.
DO $$
DECLARE v_week DATE;
BEGIN
  FOR v_week IN SELECT DISTINCT week_start FROM public.weekly_offers WHERE status IN ('published', 'matched')
  LOOP
    PERFORM public.recompute_matches_for_week(v_week);
  END LOOP;
END;
$$;
