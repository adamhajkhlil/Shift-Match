-- =============================================================================
-- ShiftMatch Migration 0001: Initial Normalized PostgreSQL Schema
-- All 16 required tables, enums, constraints, indexes, UTC timestamps
-- Default timezone: Africa/Tunis | Week: Monday–Sunday | Shift span: 9h (1h break)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ---------- ENUMS ----------
CREATE TYPE public.app_role AS ENUM ('owner', 'supervisor', 'employee');
CREATE TYPE public.account_status AS ENUM ('pending', 'approved', 'rejected', 'suspended');
CREATE TYPE public.offer_status AS ENUM ('draft', 'published', 'matched', 'pending_swap', 'completed', 'withdrawn');
CREATE TYPE public.match_category AS ENUM ('great', 'good');
CREATE TYPE public.swap_status AS ENUM (
  'pending',
  'accepted_by_colleague',
  'rejected_by_colleague',
  'awaiting_management',
  'approved',
  'rejected_by_management',
  'cancelled',
  'completed'
);
CREATE TYPE public.conversation_type AS ENUM ('private', 'group', 'management_direct');
CREATE TYPE public.notification_type AS ENUM (
  'great_match',
  'good_match',
  'private_message',
  'group_message',
  'swap_request',
  'swap_accepted',
  'swap_rejected',
  'swap_approved',
  'swap_rejected_management',
  'announcement',
  'account_approved',
  'account_rejected',
  'schedule_update'
);

-- ---------- UPDATED_AT TRIGGER HELPER ----------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = timezone('utc', now());
  RETURN NEW;
END;
$$;

-- ---------- 1. APPLICATION_SETTINGS (singleton row id = 1) ----------
CREATE TABLE public.application_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  default_timezone TEXT NOT NULL DEFAULT 'Africa/Tunis',
  shift_span_minutes INTEGER NOT NULL DEFAULT 540 CHECK (shift_span_minutes > 0 AND shift_span_minutes <= 1440),
  break_duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (break_duration_minutes >= 0 AND break_duration_minutes < shift_span_minutes),
  weekly_days_off_count INTEGER NOT NULL DEFAULT 2 CHECK (weekly_days_off_count >= 1 AND weekly_days_off_count <= 4),
  require_management_approval BOOLEAN NOT NULL DEFAULT TRUE,
  employees_can_create_groups BOOLEAN NOT NULL DEFAULT TRUE,
  match_expiration_days INTEGER NOT NULL DEFAULT 14 CHECK (match_expiration_days >= 1),
  owner_initialized BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

INSERT INTO public.application_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER trg_application_settings_updated_at
  BEFORE UPDATE ON public.application_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 2. PROFILES ----------
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL CHECK (char_length(trim(first_name)) >= 1 AND char_length(first_name) <= 100),
  last_name TEXT NOT NULL CHECK (char_length(trim(last_name)) >= 1 AND char_length(last_name) <= 100),
  phone TEXT,
  show_phone_to_colleagues BOOLEAN NOT NULL DEFAULT FALSE,
  avatar_url TEXT,
  status public.account_status NOT NULL DEFAULT 'pending',
  availability_note TEXT,
  notification_preferences JSONB NOT NULL DEFAULT '{
    "push_enabled": false,
    "match_alerts": true,
    "message_alerts": true,
    "swap_alerts": true,
    "announcement_alerts": true
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_profiles_status ON public.profiles(status);
CREATE INDEX idx_profiles_name ON public.profiles(lower(first_name), lower(last_name));

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 3. USER_ROLES ----------
CREATE TABLE public.user_roles (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'employee',
  permissions JSONB NOT NULL DEFAULT '{
    "can_approve_registrations": false,
    "can_approve_swaps": false,
    "can_send_announcements": false,
    "can_view_audit_logs": false,
    "can_manage_config": false
  }'::jsonb,
  appointed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE UNIQUE INDEX idx_single_owner ON public.user_roles(role) WHERE role = 'owner';

CREATE TRIGGER trg_user_roles_updated_at
  BEFORE UPDATE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 4. ACCOUNT_APPROVALS ----------
CREATE TABLE public.account_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action public.account_status NOT NULL,
  reason TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_account_approvals_user ON public.account_approvals(user_id, created_at DESC);

-- ---------- 5. WEEKLY_OFFERS ----------
CREATE TABLE public.weekly_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  week_end DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  shift_span_minutes INTEGER NOT NULL DEFAULT 540,
  paid_minutes INTEGER NOT NULL DEFAULT 480,
  day_off_1 DATE NOT NULL,
  day_off_2 DATE NOT NULL,
  status public.offer_status NOT NULL DEFAULT 'draft',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_week_monday CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  CONSTRAINT chk_week_sunday CHECK (week_end = week_start + 6),
  CONSTRAINT chk_distinct_days_off CHECK (day_off_1 <> day_off_2),
  CONSTRAINT chk_day_off_1_in_week CHECK (day_off_1 BETWEEN week_start AND week_end),
  CONSTRAINT chk_day_off_2_in_week CHECK (day_off_2 BETWEEN week_start AND week_end),
  CONSTRAINT uq_active_offer_per_user_week UNIQUE (user_id, week_start)
);

CREATE INDEX idx_weekly_offers_week_status ON public.weekly_offers(week_start, status);
CREATE INDEX idx_weekly_offers_user_week ON public.weekly_offers(user_id, week_start DESC);

CREATE TRIGGER trg_weekly_offers_updated_at
  BEFORE UPDATE ON public.weekly_offers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 6. SCHEDULE_PREFERENCES ----------
CREATE TABLE public.schedule_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id UUID NOT NULL UNIQUE REFERENCES public.weekly_offers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  pref1_start_time TIME NOT NULL,
  pref1_end_time TIME NOT NULL,
  pref1_is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  pref2_start_time TIME,
  pref2_end_time TIME,
  pref2_is_overnight BOOLEAN NOT NULL DEFAULT FALSE,
  pref_day_off_1 DATE NOT NULL,
  pref_day_off_2 DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_pref_distinct_days_off CHECK (pref_day_off_1 <> pref_day_off_2),
  CONSTRAINT chk_pref_day_off_1_in_week CHECK (pref_day_off_1 BETWEEN week_start AND (week_start + 6)),
  CONSTRAINT chk_pref_day_off_2_in_week CHECK (pref_day_off_2 BETWEEN week_start AND (week_start + 6)),
  CONSTRAINT chk_pref2_pair CHECK (
    (pref2_start_time IS NULL AND pref2_end_time IS NULL)
    OR (pref2_start_time IS NOT NULL AND pref2_end_time IS NOT NULL)
  ),
  CONSTRAINT uq_pref_user_week UNIQUE (user_id, week_start)
);

CREATE INDEX idx_schedule_prefs_week ON public.schedule_preferences(week_start);

CREATE TRIGGER trg_schedule_preferences_updated_at
  BEFORE UPDATE ON public.schedule_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 7. MATCHES ----------
CREATE TABLE public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start DATE NOT NULL,
  offer_a_id UUID NOT NULL REFERENCES public.weekly_offers(id) ON DELETE CASCADE,
  offer_b_id UUID NOT NULL REFERENCES public.weekly_offers(id) ON DELETE CASCADE,
  user_a_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category public.match_category NOT NULL,
  user_a_matched_pref SMALLINT NOT NULL CHECK (user_a_matched_pref IN (1, 2)),
  user_b_matched_pref SMALLINT NOT NULL CHECK (user_b_matched_pref IN (1, 2)),
  days_off_match_a BOOLEAN NOT NULL DEFAULT FALSE,
  days_off_match_b BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_distinct_match_users CHECK (user_a_id <> user_b_id),
  CONSTRAINT chk_canonical_pair CHECK (user_a_id < user_b_id),
  CONSTRAINT uq_match_week_pair UNIQUE (week_start, user_a_id, user_b_id)
);

CREATE INDEX idx_matches_user_a ON public.matches(user_a_id, week_start, is_active);
CREATE INDEX idx_matches_user_b ON public.matches(user_b_id, week_start, is_active);

CREATE TRIGGER trg_matches_updated_at
  BEFORE UPDATE ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 8. SWAP_REQUESTS ----------
CREATE TABLE public.swap_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id UUID REFERENCES public.matches(id) ON DELETE SET NULL,
  week_start DATE NOT NULL,
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_offer_id UUID NOT NULL REFERENCES public.weekly_offers(id) ON DELETE CASCADE,
  target_offer_id UUID NOT NULL REFERENCES public.weekly_offers(id) ON DELETE CASCADE,
  match_category public.match_category NOT NULL,
  status public.swap_status NOT NULL DEFAULT 'pending',
  requester_note TEXT,
  target_response_note TEXT,
  management_note TEXT,
  requires_management_approval BOOLEAN NOT NULL DEFAULT TRUE,
  colleague_responded_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  -- Immutable snapshot of the agreed swap for history
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT chk_swap_distinct_users CHECK (requester_id <> target_id)
);

-- Prevent duplicate active swap requests for the same pair and week
CREATE UNIQUE INDEX idx_unique_active_swap
  ON public.swap_requests(
    week_start,
    LEAST(requester_id, target_id),
    GREATEST(requester_id, target_id)
  )
  WHERE status IN ('pending', 'accepted_by_colleague', 'awaiting_management', 'approved');

CREATE INDEX idx_swap_requests_requester ON public.swap_requests(requester_id, created_at DESC);
CREATE INDEX idx_swap_requests_target ON public.swap_requests(target_id, created_at DESC);
CREATE INDEX idx_swap_requests_status ON public.swap_requests(status, created_at DESC);

CREATE TRIGGER trg_swap_requests_updated_at
  BEFORE UPDATE ON public.swap_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 9. CONVERSATIONS ----------
CREATE TABLE public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type public.conversation_type NOT NULL DEFAULT 'private',
  name TEXT,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_management_channel BOOLEAN NOT NULL DEFAULT FALSE,
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_conversations_last_msg ON public.conversations(last_message_at DESC NULLS LAST);

CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 10. CONVERSATION_MEMBERS ----------
CREATE TABLE public.conversation_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT '1970-01-01T00:00:00Z'::timestamptz,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_conversation_member UNIQUE (conversation_id, user_id)
);

CREATE INDEX idx_conv_members_user ON public.conversation_members(user_id);
CREATE INDEX idx_conv_members_conv ON public.conversation_members(conversation_id);

-- ---------- 11. MESSAGES ----------
CREATE TABLE public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(trim(body)) >= 1 AND char_length(body) <= 4000),
  client_message_id TEXT, -- idempotency key to prevent duplicate messages after offline reconnect
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_message_client_id UNIQUE (sender_id, client_message_id)
);

CREATE INDEX idx_messages_conv_created ON public.messages(conversation_id, created_at ASC);

-- ---------- 12. ANNOUNCEMENTS ----------
CREATE TABLE public.announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (char_length(trim(title)) >= 1 AND char_length(title) <= 200),
  body TEXT NOT NULL CHECK (char_length(trim(body)) >= 1 AND char_length(body) <= 5000),
  sender_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  audience_type TEXT NOT NULL CHECK (audience_type IN ('everyone', 'selected_employees', 'selected_groups')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_announcements_created ON public.announcements(created_at DESC);

-- ---------- 13. ANNOUNCEMENT_RECIPIENTS ----------
CREATE TABLE public.announcement_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id UUID NOT NULL REFERENCES public.announcements(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_announcement_recipient UNIQUE (announcement_id, user_id)
);

CREATE INDEX idx_announcement_recipients_user ON public.announcement_recipients(user_id, read_at);

-- ---------- 14. NOTIFICATIONS ----------
CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.notification_type NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  action_url TEXT NOT NULL DEFAULT '/notifications',
  dedupe_key TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT uq_notification_dedupe UNIQUE (user_id, dedupe_key)
);

CREATE INDEX idx_notifications_user_unread ON public.notifications(user_id, is_read, created_at DESC);

-- ---------- 15. PUSH_SUBSCRIPTIONS ----------
CREATE TABLE public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_push_subs_user ON public.push_subscriptions(user_id);

CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------- 16. AUDIT_LOGS ----------
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX idx_audit_logs_created ON public.audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);

-- ---------- ENABLE REALTIME ON LIVE TABLES ----------
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE public.matches;
ALTER PUBLICATION supabase_realtime ADD TABLE public.swap_requests;
ALTER PUBLICATION supabase_realtime ADD TABLE public.announcements;
