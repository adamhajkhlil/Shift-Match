CREATE TABLE IF NOT EXISTS public.group_member_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, user_id)
);
ALTER TABLE public.group_member_invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS group_invites_select_creator ON public.group_member_invites;
CREATE POLICY group_invites_select_creator ON public.group_member_invites
FOR SELECT TO authenticated
USING (public.is_approved(auth.uid()) AND public.is_conversation_creator(conversation_id, auth.uid()));
REVOKE ALL ON public.group_member_invites FROM anon, authenticated;
GRANT SELECT ON public.group_member_invites TO authenticated;

CREATE OR REPLACE FUNCTION public.add_group_member(p_conversation_id uuid, p_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_uid uuid := auth.uid(); v_creator uuid;
BEGIN
 IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 SELECT created_by INTO v_creator FROM public.conversations WHERE id=p_conversation_id AND type='group'::public.conversation_type;
 IF v_creator IS NULL OR NOT public.is_conversation_member(p_conversation_id,v_uid) THEN RAISE EXCEPTION 'Only group members can add people' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_user_id AND status='approved'::public.account_status) THEN RAISE EXCEPTION 'User is not approved'; END IF;
 IF EXISTS (SELECT 1 FROM public.conversation_members WHERE conversation_id=p_conversation_id AND user_id=p_user_id) THEN RETURN 'already_member'; END IF;
 IF v_uid = v_creator THEN
   INSERT INTO public.conversation_members(conversation_id,user_id,is_admin) VALUES(p_conversation_id,p_user_id,false) ON CONFLICT(conversation_id,user_id) DO NOTHING;
   RETURN 'added';
 ELSE
   INSERT INTO public.group_member_invites(conversation_id,user_id,invited_by) VALUES(p_conversation_id,p_user_id,v_uid)
   ON CONFLICT(conversation_id,user_id) DO UPDATE SET invited_by=EXCLUDED.invited_by, created_at=now();
   INSERT INTO public.notifications(user_id,type,title,body,action_url,dedupe_key)
   VALUES(v_creator,'schedule_update','Group member approval needed','A group member requested to add a colleague. Review the request in the group chat.','/messages/'||p_conversation_id,'group_invite:'||p_conversation_id||':'||p_user_id||':'||extract(epoch from clock_timestamp())::bigint::text);
   RETURN 'pending';
 END IF;
END; $$;

CREATE OR REPLACE FUNCTION public.review_group_member_invite(p_invite_id uuid,p_approve boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_uid uuid:=auth.uid(); v_inv public.group_member_invites%ROWTYPE;
BEGIN
 IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_inv FROM public.group_member_invites WHERE id=p_invite_id FOR UPDATE;
 IF NOT FOUND OR NOT public.is_conversation_creator(v_inv.conversation_id,v_uid) THEN RAISE EXCEPTION 'Only the group creator can approve members' USING ERRCODE='42501'; END IF;
 IF p_approve THEN
   INSERT INTO public.conversation_members(conversation_id,user_id,is_admin) VALUES(v_inv.conversation_id,v_inv.user_id,false) ON CONFLICT(conversation_id,user_id) DO NOTHING;
 END IF;
 DELETE FROM public.group_member_invites WHERE id=p_invite_id;
END; $$;

CREATE OR REPLACE FUNCTION public.remove_group_member(p_conversation_id uuid,p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_uid uuid:=auth.uid();
BEGIN
 IF v_uid IS NULL OR NOT public.is_approved(v_uid) OR NOT public.is_conversation_creator(p_conversation_id,v_uid) THEN
   RAISE EXCEPTION 'Only the group creator can remove members' USING ERRCODE='42501';
 END IF;
 IF p_user_id=v_uid THEN RAISE EXCEPTION 'The creator cannot remove themselves'; END IF;
 DELETE FROM public.conversation_members WHERE conversation_id=p_conversation_id AND user_id=p_user_id;
END; $$;
REVOKE ALL ON FUNCTION public.add_group_member(uuid,uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.review_group_member_invite(uuid,boolean) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.remove_group_member(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.add_group_member(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_group_member_invite(uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_group_member(uuid,uuid) TO authenticated;
