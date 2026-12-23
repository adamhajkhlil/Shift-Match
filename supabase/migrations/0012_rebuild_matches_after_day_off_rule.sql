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