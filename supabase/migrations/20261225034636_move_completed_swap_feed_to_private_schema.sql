-- Keep the SECURITY DEFINER implementation outside the exposed public schema.
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.get_completed_swap_feed()
RETURNS TABLE (
  id uuid,
  week_start date,
  match_category public.match_category,
  status public.swap_status,
  completed_at timestamptz,
  requester jsonb,
  target jsonb,
  requester_hours text,
  target_hours text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Only approved employees can view completed swaps.';
  END IF;

  RETURN QUERY
  SELECT
    sr.id,
    sr.week_start,
    sr.match_category,
    sr.status,
    sr.completed_at,
    jsonb_build_object('id', requester.id, 'first_name', requester.first_name, 'last_name', requester.last_name, 'avatar_url', requester.avatar_url),
    jsonb_build_object('id', target.id, 'first_name', target.first_name, 'last_name', target.last_name, 'avatar_url', target.avatar_url),
    COALESCE(sr.snapshot->>'requester_hours', ''),
    COALESCE(sr.snapshot->>'target_hours', '')
  FROM public.swap_requests sr
  JOIN public.profiles requester ON requester.id = sr.requester_id AND requester.status = 'approved'
  JOIN public.profiles target ON target.id = sr.target_id AND target.status = 'approved'
  WHERE sr.status IN ('completed', 'approved')
  ORDER BY COALESCE(sr.completed_at, sr.created_at) DESC;
END;
$$;

REVOKE ALL ON FUNCTION private.get_completed_swap_feed() FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.get_completed_swap_feed() TO authenticated;

DROP FUNCTION IF EXISTS public.get_completed_swap_feed();
CREATE OR REPLACE FUNCTION public.get_completed_swap_feed()
RETURNS TABLE (
  id uuid,
  week_start date,
  match_category public.match_category,
  status public.swap_status,
  completed_at timestamptz,
  requester jsonb,
  target jsonb,
  requester_hours text,
  target_hours text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT * FROM private.get_completed_swap_feed();
$$;

REVOKE ALL ON FUNCTION public.get_completed_swap_feed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_completed_swap_feed() TO authenticated;
