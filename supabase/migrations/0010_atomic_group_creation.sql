CREATE OR REPLACE FUNCTION public.create_group_conversation(p_name text, p_member_ids uuid[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_conversation_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved(v_uid) THEN
    RAISE EXCEPTION 'You do not have permission to perform this action.' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN
    RAISE EXCEPTION 'Group name is required.';
  END IF;
  IF p_member_ids IS NULL OR cardinality(p_member_ids) = 0 THEN
    RAISE EXCEPTION 'Select at least one colleague.';
  END IF;
  INSERT INTO public.conversations(type, name, created_by, is_management_channel)
  VALUES ('group'::public.conversation_type, btrim(p_name), v_uid, false)
  RETURNING id INTO v_conversation_id;
  INSERT INTO public.conversation_members(conversation_id, user_id, is_admin)
  SELECT v_conversation_id, member_id, member_id = v_uid
  FROM (SELECT DISTINCT unnest(array_append(p_member_ids, v_uid)) AS member_id) members
  JOIN public.profiles p ON p.id = members.member_id AND p.status = 'approved'::public.account_status;
  IF (SELECT count(*) FROM public.conversation_members WHERE conversation_id = v_conversation_id) < 2 THEN
    RAISE EXCEPTION 'One or more selected colleagues are not approved users.';
  END IF;
  RETURN v_conversation_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_group_conversation(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group_conversation(text, uuid[]) TO authenticated;
