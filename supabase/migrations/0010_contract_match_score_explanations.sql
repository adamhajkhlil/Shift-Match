-- ShiftMatch 0010: score and explain day-off-based matches with nullable shift preferences.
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
         ELSE 'At least one preferred day off overlaps for both employees' END
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_score_reciprocal_match ON public.matches;
CREATE TRIGGER trg_score_reciprocal_match
  BEFORE INSERT OR UPDATE OF user_a_matched_pref, user_b_matched_pref, days_off_match_a, days_off_match_b, category
  ON public.matches FOR EACH ROW EXECUTE FUNCTION public.score_reciprocal_match();

-- Refresh scores/reasons for all existing matches using the updated trigger.
UPDATE public.matches
SET user_a_matched_pref = user_a_matched_pref,
    category = category;
