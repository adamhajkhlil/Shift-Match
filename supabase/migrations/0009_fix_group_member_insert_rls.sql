-- Fix group creation membership inserts for the creator.
-- The previous policy queried conversations under member-only SELECT RLS,
-- which hid the new conversation until the creator had already joined it.
CREATE OR REPLACE FUNCTION public.is_conversation_creator(conv_id uuid, uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = conv_id AND c.created_by = uid
  );
$$;

REVOKE ALL ON FUNCTION public.is_conversation_creator(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_conversation_creator(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS conv_members_insert_creator_or_self ON public.conversation_members;
CREATE POLICY conv_members_insert_creator_or_self
ON public.conversation_members
FOR INSERT
TO authenticated
WITH CHECK (
  public.is_approved(auth.uid())
  AND (
    public.is_conversation_creator(conversation_id, auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.conversation_members cm
      WHERE cm.conversation_id = conversation_members.conversation_id
        AND cm.user_id = auth.uid()
        AND cm.is_admin = true
    )
  )
);
