-- Employees can join immediately after completing their own profile.
-- Management retains the ability to suspend or reactivate accounts afterwards.

-- Ensure every existing profile has a standard employee role unless it already
-- has an explicitly assigned role (owner/supervisor).
INSERT INTO public.user_roles (user_id, role)
SELECT p.id, 'employee'::public.app_role
FROM public.profiles p
ON CONFLICT (user_id) DO NOTHING;

-- Existing registrations must not remain blocked after this policy change.
-- The status guard is for authenticated client writes. This one-time data
-- migration intentionally clears the old pending state for every employee.
ALTER TABLE public.profiles DISABLE TRIGGER trg_guard_profile_status;
UPDATE public.profiles
SET status = 'approved'::public.account_status
WHERE status = 'pending'::public.account_status;
ALTER TABLE public.profiles ENABLE TRIGGER trg_guard_profile_status;

DROP POLICY IF EXISTS "profiles_insert_self_pending" ON public.profiles;
CREATE POLICY "profiles_insert_self_approved" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND status = 'approved'::public.account_status);

-- Pending approval alerts are no longer relevant.
DROP TRIGGER IF EXISTS trg_notify_pending_registration ON public.profiles;

CREATE OR REPLACE FUNCTION public.provision_employee_and_notify_management()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
  v_manager RECORD;
BEGIN
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'employee'::public.app_role)
  ON CONFLICT (user_id) DO NOTHING;

  v_name := trim(coalesce(NEW.first_name, '') || ' ' || coalesce(NEW.last_name, ''));
  IF v_name = '' THEN
    v_name := NEW.email;
  END IF;

  FOR v_manager IN
    SELECT ur.user_id
    FROM public.user_roles ur
    JOIN public.profiles manager_profile ON manager_profile.id = ur.user_id
    WHERE manager_profile.status = 'approved'::public.account_status
      AND (ur.role = 'owner'::public.app_role
        OR (ur.role = 'supervisor'::public.app_role
          AND coalesce((ur.permissions->>'can_approve_registrations')::boolean, false)))
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
    VALUES (
      v_manager.user_id,
      'account_approved'::public.notification_type,
      'New Employee Joined',
      v_name || ' has completed registration and can now use ShiftMatch.',
      '/management/employees?tab=all',
      'new-employee:' || NEW.id::text
    )
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_provision_employee_and_notify_management ON public.profiles;
CREATE TRIGGER trg_provision_employee_and_notify_management
  AFTER INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.provision_employee_and_notify_management();
