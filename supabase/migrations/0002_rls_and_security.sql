-- =============================================================================
-- ShiftMatch Migration 0002: Row Level Security (RLS) & Access Control
-- All permissions are enforced in PostgreSQL, never solely in the frontend.
-- =============================================================================

-- ---------- SECURITY HELPER FUNCTIONS ----------
CREATE OR REPLACE FUNCTION public.is_approved(uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = uid AND status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_user_role(uid UUID)
RETURNS public.app_role LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.user_roles WHERE user_id = uid;
$$;

CREATE OR REPLACE FUNCTION public.is_owner(uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid AND ur.role = 'owner' AND p.status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_management(uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid AND ur.role IN ('owner', 'supervisor') AND p.status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.has_permission(uid UUID, perm_key TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = uid
      AND p.status = 'approved'
      AND (
        ur.role = 'owner'
        OR (ur.role = 'supervisor' AND COALESCE((ur.permissions->>perm_key)::boolean, FALSE) = TRUE)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_conversation_member(conv_id UUID, uid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_members cm
    WHERE cm.conversation_id = conv_id AND cm.user_id = uid
  );
$$;

-- ---------- ENABLE RLS ON ALL 16 TABLES ----------
ALTER TABLE public.application_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.swap_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcement_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ---------- 1. APPLICATION_SETTINGS ----------
CREATE POLICY "settings_read_approved" ON public.application_settings
  FOR SELECT TO authenticated
  USING (TRUE);

CREATE POLICY "settings_update_owner" ON public.application_settings
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'can_manage_config'))
  WITH CHECK (public.has_permission(auth.uid(), 'can_manage_config'));

-- ---------- 2. PROFILES ----------
CREATE POLICY "profiles_select_self" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE POLICY "profiles_select_approved_directory" ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND status = 'approved');

CREATE POLICY "profiles_select_management" ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));

-- Users can register themselves ONLY as 'pending'
CREATE POLICY "profiles_insert_self_pending" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = auth.uid() AND status = 'pending');

-- Users can update their own non-privileged profile fields (status locked via trigger)
CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY "profiles_update_management" ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.has_permission(auth.uid(), 'can_approve_registrations'))
  WITH CHECK (public.has_permission(auth.uid(), 'can_approve_registrations'));

-- Trigger to prevent users from changing their own account status
CREATE OR REPLACE FUNCTION public.guard_profile_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF current_setting('role', TRUE) <> 'service_role'
       AND NOT public.has_permission(auth.uid(), 'can_approve_registrations') THEN
      RAISE EXCEPTION 'Not authorized to change account status';
    END IF;
    -- Protect Owner account from suspension/rejection by non-Owner
    IF public.get_user_role(OLD.id) = 'owner' AND NEW.status <> 'approved' THEN
      RAISE EXCEPTION 'The Owner account cannot be suspended or rejected';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_profile_status
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_status();

-- ---------- 3. USER_ROLES ----------
CREATE POLICY "user_roles_select_self" ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "user_roles_select_approved" ON public.user_roles
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()));

-- Only Owner can appoint/modify/revoke supervisors. Nobody can demote Owner or create another Owner.
CREATE POLICY "user_roles_insert_owner_only" ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_owner(auth.uid()) AND role IN ('supervisor', 'employee'));

CREATE POLICY "user_roles_update_owner_only" ON public.user_roles
  FOR UPDATE TO authenticated
  USING (public.is_owner(auth.uid()) AND role <> 'owner')
  WITH CHECK (public.is_owner(auth.uid()) AND role IN ('supervisor', 'employee'));

CREATE POLICY "user_roles_delete_owner_only" ON public.user_roles
  FOR DELETE TO authenticated
  USING (public.is_owner(auth.uid()) AND role <> 'owner');

-- ---------- 4. ACCOUNT_APPROVALS ----------
CREATE POLICY "approvals_select_management" ON public.account_approvals
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));

CREATE POLICY "approvals_insert_authorized" ON public.account_approvals
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(auth.uid(), 'can_approve_registrations') AND reviewed_by = auth.uid());

-- ---------- 5. WEEKLY_OFFERS ----------
CREATE POLICY "offers_select_own" ON public.weekly_offers
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "offers_select_management" ON public.weekly_offers
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));

-- Matched colleagues can view the offer involved in their active match or swap
CREATE POLICY "offers_select_matched_or_swap" ON public.weekly_offers
  FOR SELECT TO authenticated
  USING (
    public.is_approved(auth.uid()) AND (
      EXISTS (
        SELECT 1 FROM public.matches m
        WHERE m.is_active = TRUE
          AND ((m.user_a_id = auth.uid() AND m.offer_b_id = weekly_offers.id)
            OR (m.user_b_id = auth.uid() AND m.offer_a_id = weekly_offers.id))
      )
      OR EXISTS (
        SELECT 1 FROM public.swap_requests sr
        WHERE (sr.requester_id = auth.uid() AND sr.target_offer_id = weekly_offers.id)
           OR (sr.target_id = auth.uid() AND sr.requester_offer_id = weekly_offers.id)
      )
    )
  );

CREATE POLICY "offers_insert_own" ON public.weekly_offers
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "offers_update_own" ON public.weekly_offers
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()) AND status NOT IN ('completed'))
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "offers_delete_own_draft" ON public.weekly_offers
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()) AND status IN ('draft', 'withdrawn'));

-- ---------- 6. SCHEDULE_PREFERENCES ----------
CREATE POLICY "prefs_select_own" ON public.schedule_preferences
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "prefs_select_management" ON public.schedule_preferences
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));

CREATE POLICY "prefs_insert_own" ON public.schedule_preferences
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "prefs_update_own" ON public.schedule_preferences
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "prefs_delete_own" ON public.schedule_preferences
  FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()));

-- ---------- 7. MATCHES ----------
CREATE POLICY "matches_select_participant" ON public.matches
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND (user_a_id = auth.uid() OR user_b_id = auth.uid()));

CREATE POLICY "matches_select_management" ON public.matches
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));
-- Note: Direct client INSERT/UPDATE/DELETE on matches is denied; handled exclusively by backend RPC.

-- ---------- 8. SWAP_REQUESTS ----------
CREATE POLICY "swaps_select_participant" ON public.swap_requests
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND (requester_id = auth.uid() OR target_id = auth.uid()));

CREATE POLICY "swaps_select_management" ON public.swap_requests
  FOR SELECT TO authenticated
  USING (public.is_management(auth.uid()));
-- Note: All swap creation & state transitions are executed via validated SECURITY DEFINER RPC functions.

-- ---------- 9. CONVERSATIONS (PRIVACY-STRICT) ----------
-- Management does NOT automatically read ordinary private conversations!
CREATE POLICY "conversations_select_member_only" ON public.conversations
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND public.is_conversation_member(id, auth.uid()));

CREATE POLICY "conversations_insert_approved" ON public.conversations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_approved(auth.uid())
    AND created_by = auth.uid()
    AND (
      type = 'private'
      OR (type = 'management_direct' AND public.is_management(auth.uid()))
      OR (type = 'group' AND (
        public.is_management(auth.uid())
        OR (SELECT employees_can_create_groups FROM public.application_settings WHERE id = 1)
      ))
    )
  );

CREATE POLICY "conversations_update_creator" ON public.conversations
  FOR UPDATE TO authenticated
  USING (public.is_approved(auth.uid()) AND created_by = auth.uid())
  WITH CHECK (public.is_approved(auth.uid()) AND created_by = auth.uid());

-- ---------- 10. CONVERSATION_MEMBERS ----------
CREATE POLICY "conv_members_select_member_only" ON public.conversation_members
  FOR SELECT TO authenticated
  USING (
    public.is_approved(auth.uid())
    AND (user_id = auth.uid() OR public.is_conversation_member(conversation_id, auth.uid()))
  );

CREATE POLICY "conv_members_insert_creator_or_self" ON public.conversation_members
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_approved(auth.uid())
    AND (
      EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.created_by = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.conversation_members cm
        WHERE cm.conversation_id = conversation_members.conversation_id
          AND cm.user_id = auth.uid()
          AND cm.is_admin = TRUE
      )
    )
  );

CREATE POLICY "conv_members_update_self_read" ON public.conversation_members
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

CREATE POLICY "conv_members_delete_admin_or_self" ON public.conversation_members
  FOR DELETE TO authenticated
  USING (
    public.is_approved(auth.uid())
    AND (
      user_id = auth.uid()
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.created_by = auth.uid())
    )
  );

-- ---------- 11. MESSAGES (STRICT MEMBER-ONLY PRIVACY) ----------
CREATE POLICY "messages_select_member_only" ON public.messages
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND public.is_conversation_member(conversation_id, auth.uid()));

CREATE POLICY "messages_insert_member_only" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_approved(auth.uid())
    AND sender_id = auth.uid()
    AND public.is_conversation_member(conversation_id, auth.uid())
  );

-- ---------- 12. ANNOUNCEMENTS ----------
CREATE POLICY "announcements_select_recipient_or_mgmt" ON public.announcements
  FOR SELECT TO authenticated
  USING (
    public.is_approved(auth.uid()) AND (
      sender_id = auth.uid()
      OR public.is_management(auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.announcement_recipients ar
        WHERE ar.announcement_id = announcements.id AND ar.user_id = auth.uid()
      )
    )
  );

CREATE POLICY "announcements_insert_authorized" ON public.announcements
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(auth.uid(), 'can_send_announcements') AND sender_id = auth.uid());

-- ---------- 13. ANNOUNCEMENT_RECIPIENTS ----------
CREATE POLICY "ann_recipients_select_own_or_mgmt" ON public.announcement_recipients
  FOR SELECT TO authenticated
  USING (
    public.is_approved(auth.uid())
    AND (user_id = auth.uid() OR public.has_permission(auth.uid(), 'can_send_announcements'))
  );

CREATE POLICY "ann_recipients_insert_authorized" ON public.announcement_recipients
  FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(auth.uid(), 'can_send_announcements'));

CREATE POLICY "ann_recipients_update_self_read" ON public.announcement_recipients
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

-- ---------- 14. NOTIFICATIONS ----------
CREATE POLICY "notifications_select_self" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "notifications_update_self" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "notifications_delete_self" ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- ---------- 15. PUSH_SUBSCRIPTIONS ----------
CREATE POLICY "push_subs_self_all" ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

-- ---------- 16. AUDIT_LOGS ----------
CREATE POLICY "audit_logs_select_authorized" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_permission(auth.uid(), 'can_view_audit_logs'));
