-- New self-registration creates an active employee profile, never an elevated role.
DROP POLICY IF EXISTS profiles_insert_self_pending ON public.profiles;
CREATE POLICY profiles_insert_self_approved
ON public.profiles
FOR INSERT
TO authenticated
WITH CHECK (id = auth.uid() AND status = 'approved'::public.account_status);

CREATE OR REPLACE FUNCTION public.on_new_employee_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mgr RECORD;
BEGIN
  -- Every new account receives the ordinary employee role only.
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'employee'::public.app_role)
  ON CONFLICT (user_id) DO NOTHING;

  -- Notify the owner and registration-authorized supervisors that an employee joined.
  FOR v_mgr IN
    SELECT ur.user_id
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE p.status = 'approved'
      AND (
        ur.role = 'owner'
        OR (
          ur.role = 'supervisor'
          AND COALESCE((ur.permissions->>'can_approve_registrations')::boolean, FALSE) = TRUE
        )
      )
      AND ur.user_id <> NEW.id
  LOOP
    INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
    VALUES (
      v_mgr.user_id,
      'account_approved',
      'New Employee Joined',
      NEW.first_name || ' ' || NEW.last_name || ' (' || NEW.email || ') has created a ShiftMatch account.',
      '/management/employees',
      'new_employee:' || NEW.id
    )
    ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_pending_registration ON public.profiles;
DROP TRIGGER IF EXISTS trg_on_new_employee_profile ON public.profiles;
CREATE TRIGGER trg_on_new_employee_profile
AFTER INSERT ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.on_new_employee_profile();
