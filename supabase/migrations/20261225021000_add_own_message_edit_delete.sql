ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Allow employees to edit or soft-delete only their own chat messages.
-- Read receipts reuse conversation_members.last_read_at.
DROP POLICY IF EXISTS messages_update_own ON public.messages;
CREATE POLICY messages_update_own ON public.messages
  FOR UPDATE TO authenticated
  USING (sender_id = auth.uid() AND public.is_approved(auth.uid()) AND public.is_conversation_member(conversation_id, auth.uid()))
  WITH CHECK (sender_id = auth.uid() AND public.is_approved(auth.uid()) AND public.is_conversation_member(conversation_id, auth.uid()));

CREATE OR REPLACE FUNCTION public.edit_own_message(p_message_id uuid, p_body text)
RETURNS TABLE(body text, edited_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF length(trim(coalesce(p_body, ''))) = 0 OR length(trim(p_body)) > 4000 THEN
    RAISE EXCEPTION 'Message must contain between 1 and 4000 characters';
  END IF;

  RETURN QUERY
  UPDATE public.messages AS m
     SET body = trim(p_body), edited_at = now()
   WHERE m.id = p_message_id
     AND m.sender_id = auth.uid()
     AND m.deleted_at IS NULL
     AND public.is_conversation_member(m.conversation_id, auth.uid())
  RETURNING m.body, m.edited_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found or you are not allowed to edit it';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_own_message(p_message_id uuid)
RETURNS TABLE(body text, deleted_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  RETURN QUERY
  UPDATE public.messages AS m
     SET body = 'Message deleted',
         media_url = NULL,
         media_type = NULL,
         media_name = NULL,
         deleted_at = now()
   WHERE m.id = p_message_id
     AND m.sender_id = auth.uid()
     AND m.deleted_at IS NULL
     AND public.is_conversation_member(m.conversation_id, auth.uid())
  RETURNING m.body, m.deleted_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found or you are not allowed to delete it';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.edit_own_message(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_own_message(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.edit_own_message(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_own_message(uuid) TO authenticated;
