CREATE OR REPLACE FUNCTION public.is_team_member(p_team_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE team_id = p_team_id AND user_id = p_user_id);
$$;
CREATE OR REPLACE FUNCTION public.is_team_manager(p_team_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.team_members WHERE team_id = p_team_id AND user_id = p_user_id AND member_role = 'manager');
$$;
REVOKE EXECUTE ON FUNCTION public.is_team_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_team_manager(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_team_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_team_manager(uuid, uuid) TO authenticated;
DROP POLICY IF EXISTS teams_select_member_or_management ON public.teams;
CREATE POLICY teams_select_member_or_management ON public.teams FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()) OR public.is_team_member(teams.id, auth.uid()));
DROP POLICY IF EXISTS teams_manage_management ON public.teams;
CREATE POLICY teams_manage_management ON public.teams FOR ALL TO authenticated
  USING (public.is_management(auth.uid()) OR public.is_team_manager(teams.id, auth.uid()))
  WITH CHECK (public.is_management(auth.uid()) OR public.is_team_manager(teams.id, auth.uid()));
DROP POLICY IF EXISTS team_members_select_team_or_management ON public.team_members;
CREATE POLICY team_members_select_team_or_management ON public.team_members FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()) OR public.is_team_member(team_members.team_id, auth.uid()));
DROP POLICY IF EXISTS team_members_manage_management ON public.team_members;
CREATE POLICY team_members_manage_management ON public.team_members FOR ALL TO authenticated
  USING (public.is_management(auth.uid()) OR public.is_team_manager(team_members.team_id, auth.uid()))
  WITH CHECK (public.is_management(auth.uid()) OR public.is_team_manager(team_members.team_id, auth.uid()));