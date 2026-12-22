DROP POLICY IF EXISTS message_pins_delete_member_or_admin ON public.message_pins;
CREATE POLICY message_pins_delete_member ON public.message_pins FOR DELETE TO authenticated
  USING (public.is_approved(auth.uid()) AND public.is_conversation_member(conversation_id, auth.uid()));