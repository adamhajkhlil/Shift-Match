-- Notify every approved employee in their Alerts feed when a colleague publishes
-- a weekly swap offer. A database trigger makes this immediate and independent
-- of the publishing browser staying open.
CREATE OR REPLACE FUNCTION public.notify_employees_of_published_offer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_publisher_name TEXT;
BEGIN
  IF NEW.status <> 'published' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(first_name || ' ' || last_name, 'A colleague')
    INTO v_publisher_name
    FROM public.profiles
   WHERE id = NEW.user_id;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  SELECT p.id,
         'schedule_update',
         'New Published Swap Offer',
         v_publisher_name || ' published a swap offer for the week of ' || NEW.week_start || '. Open Published Swap Offers to view it.',
         '/offers?week=' || NEW.week_start,
         'published_offer:' || NEW.id || ':' || extract(epoch from clock_timestamp())::bigint::text || ':' || p.id::text
    FROM public.profiles p
   WHERE p.status = 'approved'
     AND p.id <> NEW.user_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_published_offer ON public.weekly_offers;
CREATE TRIGGER trg_notify_published_offer
AFTER INSERT OR UPDATE OF status ON public.weekly_offers
FOR EACH ROW
EXECUTE FUNCTION public.notify_employees_of_published_offer();
