DO $$
DECLARE
  v_definition TEXT;
BEGIN
  SELECT pg_get_functiondef('public.recompute_matches_for_week(date)'::regprocedure)
    INTO v_definition;
  v_definition := replace(v_definition,
    'IF v_a_days_ok AND v_b_days_ok THEN',
    'IF v_a_days_ok OR v_b_days_ok THEN');
  v_definition := replace(v_definition,
    'At least one of your preferred days off matches a colleague for the week of ',
    'At least one preferred day-off choice overlaps for this pair in the week of ');
  EXECUTE v_definition;
END;
$$;

CREATE OR REPLACE FUNCTION public.score_reciprocal_match()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_penalty INTEGER;
  v_bonus INTEGER;
BEGIN
  v_penalty :=
    CASE WHEN NEW.user_a_matched_pref IS NULL THEN 35
         ELSE (GREATEST(1, LEAST(3, NEW.user_a_matched_pref)) - 1) * 10 END
    +
    CASE WHEN NEW.user_b_matched_pref IS NULL THEN 35
         ELSE (GREATEST(1, LEAST(3, NEW.user_b_matched_pref)) - 1) * 10 END;
  v_bonus := (CASE WHEN NEW.days_off_match_a THEN 5 ELSE 0 END)
           + (CASE WHEN NEW.days_off_match_b THEN 5 ELSE 0 END);
  NEW.match_score := GREATEST(50, LEAST(100, 100 - v_penalty + v_bonus));
  NEW.match_reasons := jsonb_build_array(
    CASE WHEN NEW.user_a_matched_pref IS NULL THEN 'The offered shift does not match a preferred shift time'
         ELSE 'Colleague matches preferred shift ' || NEW.user_a_matched_pref::text END,
    CASE WHEN NEW.user_b_matched_pref IS NULL THEN 'Your offered shift does not match a preferred shift time'
         ELSE 'You match preferred shift ' || NEW.user_b_matched_pref::text END,
    CASE WHEN NEW.category = 'great' THEN 'All days off match and both preferred shift times match'
         ELSE 'At least one preferred day-off choice overlaps for this pair' END
  );
  RETURN NEW;
END;
$$;

UPDATE public.matches SET category = category;
