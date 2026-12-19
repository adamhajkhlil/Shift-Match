-- Notify Owners and registration-approving Supervisors about new pending profiles.
-- Apply only after migration 0004 has committed.

CREATE OR REPLACE FUNCTION public.notify_management_of_pending_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_manager RECORD;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  v_name := trim(coalesce(NEW.first_name, '') || ' ' || coalesce(NEW.last_name, ''));
  IF v_name = '' THEN
    v_name := NEW.email;
  END IF;

  FOR v_manager IN
    SELECT ur.user_id
    FROM public.user_roles ur
    JOIN public.profiles manager_profile ON manager_profile.id = ur.user_id
    WHERE manager_profile.status = 'approved'
      AND public.has_permission(ur.user_id, 'can_approve_registrations')
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
    VALUES (
      v_manager.user_id,
      'account_pending',
      'New Registration Request',
      v_name || ' has requested access to ShiftMatch.',
      '/management/employees?tab=pending',
      'pending-registration:' || NEW.id::text
    )
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_pending_registration ON public.profiles;
CREATE TRIGGER trg_notify_pending_registration
  AFTER INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_management_of_pending_registration();
