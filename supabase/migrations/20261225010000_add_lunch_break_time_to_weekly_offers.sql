ALTER TABLE public.weekly_offers
  ADD COLUMN IF NOT EXISTS break_start_time TIME;

CREATE OR REPLACE FUNCTION public.validate_weekly_offer_break_time()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_weekly_hours SMALLINT;
  v_break_offset_minutes INTEGER;
BEGIN
  SELECT weekly_hours INTO v_weekly_hours
  FROM public.profiles
  WHERE id = NEW.user_id;

  v_weekly_hours := COALESCE(v_weekly_hours, 40);

  IF v_weekly_hours = 28 THEN
    NEW.break_start_time := NULL;
    RETURN NEW;
  END IF;

  IF NEW.break_start_time IS NULL THEN
    RAISE EXCEPTION 'Choose when your 1-hour lunch break starts.';
  END IF;

  v_break_offset_minutes :=
    ((EXTRACT(EPOCH FROM (NEW.break_start_time - NEW.start_time))::INTEGER / 60) + 1440) % 1440;

  IF v_break_offset_minutes < 60 OR v_break_offset_minutes > 480 THEN
    RAISE EXCEPTION 'Your 1-hour lunch break must fit inside your 9-hour shift, at least 1 hour after starting.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_weekly_offer_break_time ON public.weekly_offers;
CREATE TRIGGER trg_validate_weekly_offer_break_time
BEFORE INSERT OR UPDATE OF start_time, end_time, break_start_time, user_id
ON public.weekly_offers
FOR EACH ROW
EXECUTE FUNCTION public.validate_weekly_offer_break_time();
