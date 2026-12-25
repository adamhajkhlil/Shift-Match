-- The owner-only delete-employee-account Edge Function uses the service role
-- to verify the caller's role, preserve team ownership, remove the profile,
-- and write an audit event. Keep these grants narrowly scoped.
GRANT SELECT ON TABLE public.user_roles TO service_role;
GRANT SELECT (created_by), UPDATE (created_by) ON TABLE public.teams TO service_role;
GRANT DELETE ON TABLE public.profiles TO service_role;
GRANT INSERT (actor_id, action, entity_type, entity_id, metadata)
  ON TABLE public.audit_logs TO service_role;
