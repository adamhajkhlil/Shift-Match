-- Let an employee remove a conversation from their own inbox without
-- deleting the conversation or messages for the other participants.
CREATE OR REPLACE FUNCTION public.remove_own_conversation(p_conversation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  DELETE FROM public.conversation_members
   WHERE conversation_id = p_conversation_id
     AND user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found or you are not a member';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_own_conversation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_own_conversation(uuid) TO authenticated;
