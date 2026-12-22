CREATE TABLE IF NOT EXISTS public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_name_ci ON public.teams (lower(name));
CREATE TABLE IF NOT EXISTS public.team_members (
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'member' CHECK (member_role IN ('member','manager')),
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON public.team_members(user_id, team_id);
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS teams_select_member_or_management ON public.teams;
CREATE POLICY teams_select_member_or_management ON public.teams FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()) OR EXISTS (SELECT 1 FROM public.team_members tm WHERE tm.team_id = teams.id AND tm.user_id = auth.uid()));
DROP POLICY IF EXISTS teams_manage_management ON public.teams;
CREATE POLICY teams_manage_management ON public.teams FOR ALL TO authenticated
  USING (public.is_management(auth.uid())) WITH CHECK (public.is_management(auth.uid()));
DROP POLICY IF EXISTS team_members_select_team_or_management ON public.team_members;
CREATE POLICY team_members_select_team_or_management ON public.team_members FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()) OR EXISTS (SELECT 1 FROM public.team_members mine WHERE mine.team_id = team_members.team_id AND mine.user_id = auth.uid()));
DROP POLICY IF EXISTS team_members_manage_management ON public.team_members;
CREATE POLICY team_members_manage_management ON public.team_members FOR ALL TO authenticated
  USING (public.is_management(auth.uid())) WITH CHECK (public.is_management(auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.teams TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.team_members TO authenticated;
DROP TRIGGER IF EXISTS trg_teams_updated_at ON public.teams;
CREATE TRIGGER trg_teams_updated_at BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='teams') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.teams;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='team_members') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.team_members;
  END IF;
END $$;