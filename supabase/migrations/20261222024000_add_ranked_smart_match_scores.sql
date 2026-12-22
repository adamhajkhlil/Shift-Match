ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS match_score smallint NOT NULL DEFAULT 0 CHECK (match_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS match_reasons jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_matches_ranked ON public.matches(week_start, is_active, match_score DESC);
CREATE OR REPLACE FUNCTION public.score_reciprocal_match()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_penalty integer;
  v_bonus integer;
BEGIN
  v_penalty := (GREATEST(1, LEAST(3, COALESCE(NEW.user_a_matched_pref, 3))) - 1) * 10
             + (GREATEST(1, LEAST(3, COALESCE(NEW.user_b_matched_pref, 3))) - 1) * 10;
  v_bonus := (CASE WHEN NEW.days_off_match_a THEN 5 ELSE 0 END)
           + (CASE WHEN NEW.days_off_match_b THEN 5 ELSE 0 END);
  NEW.match_score := GREATEST(50, LEAST(100, 100 - v_penalty + v_bonus));
  NEW.match_reasons := jsonb_build_array(
    'Your colleague matches preference ' || NEW.user_a_matched_pref::text,
    'You match preference ' || NEW.user_b_matched_pref::text,
    CASE WHEN NEW.days_off_match_a AND NEW.days_off_match_b THEN 'Both preferred days-off sets match'
         WHEN NEW.days_off_match_a OR NEW.days_off_match_b THEN 'One preferred days-off set matches'
         ELSE 'Working hours match; preferred days off differ' END
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_score_reciprocal_match ON public.matches;
CREATE TRIGGER trg_score_reciprocal_match
  BEFORE INSERT OR UPDATE OF user_a_matched_pref, user_b_matched_pref, days_off_match_a, days_off_match_b
  ON public.matches FOR EACH ROW EXECUTE FUNCTION public.score_reciprocal_match();
UPDATE public.matches SET
  match_score = GREATEST(50, LEAST(100,
    100 - (GREATEST(1, LEAST(3, user_a_matched_pref)) - 1) * 10
        - (GREATEST(1, LEAST(3, user_b_matched_pref)) - 1) * 10
        + (CASE WHEN days_off_match_a THEN 5 ELSE 0 END)
        + (CASE WHEN days_off_match_b THEN 5 ELSE 0 END))),
  match_reasons = jsonb_build_array(
    'Your colleague matches preference ' || user_a_matched_pref::text,
    'You match preference ' || user_b_matched_pref::text,
    CASE WHEN days_off_match_a AND days_off_match_b THEN 'Both preferred days-off sets match'
         WHEN days_off_match_a OR days_off_match_b THEN 'One preferred days-off set matches'
         ELSE 'Working hours match; preferred days off differ' END
  );
