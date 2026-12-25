export type AppRole = 'owner' | 'supervisor' | 'employee';
export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type OfferStatus = 'draft' | 'published' | 'matched' | 'pending_swap' | 'completed' | 'withdrawn';
export type MatchCategory = 'great' | 'good';
export type SwapStatus =
  | 'pending'
  | 'accepted_by_colleague'
  | 'rejected_by_colleague'
  | 'awaiting_management'
  | 'approved'
  | 'rejected_by_management'
  | 'cancelled'
  | 'completed';
export type ConversationType = 'private' | 'group' | 'management_direct';
export type NotificationType =
  | 'great_match'
  | 'good_match'
  | 'private_message'
  | 'group_message'
  | 'swap_request'
  | 'swap_accepted'
  | 'swap_rejected'
  | 'swap_approved'
  | 'swap_rejected_management'
  | 'announcement'
  | 'feed_post'
  | 'feed_reaction'
  | 'account_pending'
  | 'account_approved'
  | 'account_rejected'
  | 'schedule_update';

export interface RolePermissions {
  can_approve_registrations: boolean;
  can_approve_swaps: boolean;
  can_send_announcements: boolean;
  can_view_audit_logs: boolean;
  can_manage_config: boolean;
}

export interface NotificationPreferences {
  push_enabled: boolean;
  delivery_mode?: 'banner' | 'push' | 'both';
  match_alerts: boolean;
  message_alerts: boolean;
  swap_alerts: boolean;
  announcement_alerts: boolean;
  feed_alerts?: boolean;
  reaction_alerts?: boolean;
  call_alerts?: boolean;
  urgent_call_alerts?: boolean;
  urgent_alerts?: boolean;
  notification_sound?: 'default' | 'chime' | 'soft';
}

export interface Profile {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  show_phone_to_colleagues: boolean;
  avatar_url: string | null;
  status: AccountStatus;
  availability_note: string | null;
  weekly_hours: 28 | 40;
  notification_preferences: NotificationPreferences;
  created_at: string;
  updated_at: string;
}

export interface UserRoleRecord {
  user_id: string;
  role: AppRole;
  permissions: RolePermissions;
  appointed_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApplicationSettings {
  id: number;
  default_timezone: string;
  shift_span_minutes: number;
  break_duration_minutes: number;
  weekly_days_off_count: number;
  require_management_approval: boolean;
  employees_can_create_groups: boolean;
  match_expiration_days: number;
  owner_initialized: boolean;
  updated_at: string;
}

export interface WeeklyOffer {
  id: string;
  user_id: string;
  week_start: string;
  week_end: string;
  start_time: string;
  end_time: string;
  break_start_time: string | null;
  is_overnight: boolean;
  shift_span_minutes: number;
  paid_minutes: number;
  day_off_1: string;
  day_off_2: string;
  day_off_3: string | null;
  status: OfferStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface SchedulePreferences {
  id: string;
  offer_id: string;
  user_id: string;
  week_start: string;
  pref1_start_time: string;
  pref1_end_time: string;
  pref1_is_overnight: boolean;
  pref2_start_time: string | null;
  pref2_end_time: string | null;
  pref2_is_overnight: boolean;
  pref3_start_time: string | null;
  pref3_end_time: string | null;
  pref3_is_overnight: boolean;
  pref_day_off_1: string;
  pref_day_off_2: string;
  pref_day_off_3: string | null;
  created_at: string;
  updated_at: string;
}

export interface MatchRecord {
  id: string;
  week_start: string;
  offer_a_id: string;
  offer_b_id: string;
  user_a_id: string;
  user_b_id: string;
  category: MatchCategory;
  user_a_matched_pref: 1 | 2 | 3 | null;
  user_b_matched_pref: 1 | 2 | 3 | null;
  days_off_match_a: boolean;
  days_off_match_b: boolean;
  match_score: number;
  match_reasons: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface EnrichedMatch extends MatchRecord {
  colleague: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url' | 'weekly_hours'>;
  colleague_offer: WeeklyOffer;
  my_offer: WeeklyOffer;
  my_matched_pref: 1 | 2 | 3 | null;
  my_days_off_match: boolean;
  is_completed?: boolean;
}

export interface SwapRequest {
  id: string;
  match_id: string | null;
  week_start: string;
  requester_id: string;
  target_id: string;
  requester_offer_id: string;
  target_offer_id: string;
  match_category: MatchCategory;
  status: SwapStatus;
  requester_note: string | null;
  target_response_note: string | null;
  management_note: string | null;
  requires_management_approval: boolean;
  colleague_responded_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  completed_at: string | null;
  snapshot: {
    requester_hours?: string;
    requester_break?: string | null;
    requester_days_off?: string[];
    target_hours?: string;
    target_break?: string | null;
    target_days_off?: string[];
  };
  created_at: string;
  updated_at: string;
  requester?: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
  target?: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
}

export interface Conversation {
  id: string;
  type: ConversationType;
  name: string | null;
  created_by: string;
  is_management_channel: boolean;
  last_message_at: string | null;
  created_at: string;
  members?: Array<{
    user_id: string;
    is_admin: boolean;
    last_read_at: string;
    profile?: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
  }>;
  unread_count?: number;
  last_message?: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  client_message_id: string | null;
  created_at: string;
  reply_to_id: string | null;
  media_url: string | null;
  media_type: 'image' | 'video' | 'audio' | 'gif' | null;
  media_name: string | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  sender?: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
}

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  sender_id: string;
  audience_type: 'everyone' | 'selected_employees' | 'selected_groups';
  created_at: string;
  sender?: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
  read_at?: string | null;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  action_url: string;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  actor?: Pick<Profile, 'id' | 'first_name' | 'last_name'> | null;
}
