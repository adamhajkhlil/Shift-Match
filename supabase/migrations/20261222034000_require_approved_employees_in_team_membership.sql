DROP POLICY IF EXISTS team_members_manage_management ON public.team_members;
CREATE POLICY team_members_manage_management ON public.team_members FOR ALL TO authenticated
  USING (public.is_management(auth.uid()) OR public.is_team_manager(team_members.team_id, auth.uid()))
  WITH CHECK (
    (public.is_management(auth.uid()) OR public.is_team_manager(team_members.team_id, auth.uid()))
    AND public.is_approved(team_members.user_id)
  );