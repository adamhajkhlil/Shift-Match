import { requireSupabase } from '../lib/supabase';
import { APP_DEFAULTS } from '../lib/config';
import type { Announcement, Conversation, Message, NotificationItem } from '../types/database';

export async function getOrCreatePrivateConversation(otherUserId: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('get_or_create_private_conversation', {
    p_other_user_id: otherUserId,
  });
  if (error) throw error;
  return data as string;
}

export async function createGroupConversation(name: string, memberIds: string[], _creatorId: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('create_group_conversation', {
    p_name: name.trim(),
    p_member_ids: Array.from(new Set(memberIds)),
  });
  if (error) throw error;
  if (!data) throw new Error('The group could not be created. Please try again.');
  return data as string;
}

export async function fetchConversations(userId: string): Promise<Conversation[]> {
  const sb = requireSupabase();
  const { data: memberships, error: memErr } = await sb
    .from('conversation_members')
    .select('conversation_id, last_read_at')
    .eq('user_id', userId);
  if (memErr) throw memErr;
  if (!memberships || memberships.length === 0) return [];

  const convIds = memberships.map((m) => m.conversation_id);
  const readMap = new Map(memberships.map((m) => [m.conversation_id, m.last_read_at]));

  const [convsRes, membersRes] = await Promise.all([
    sb.from('conversations').select('*').in('id', convIds).order('last_message_at', { ascending: false, nullsFirst: false }),
    sb
      .from('conversation_members')
      .select('conversation_id, user_id, is_admin, last_read_at, profile:user_id(id, first_name, last_name, avatar_url)')
      .in('conversation_id', convIds),
  ]);
  if (convsRes.error) throw convsRes.error;

  const convs = (convsRes.data || []) as Conversation[];
  const allMembers = membersRes.data || [];

  const enriched = await Promise.all(
    convs.map(async (c) => {
      const lastRead = readMap.get(c.id) || '1970-01-01T00:00:00Z';
      const [lastMsgRes, unreadRes] = await Promise.all([
        sb.from('messages').select('body').eq('conversation_id', c.id).order('created_at', { ascending: false }).limit(1),
        sb
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('conversation_id', c.id)
          .neq('sender_id', userId)
          .gt('created_at', lastRead),
      ]);
      return {
        ...c,
        members: allMembers
          .filter((m) => m.conversation_id === c.id)
          .map((m) => ({
            user_id: m.user_id,
            is_admin: m.is_admin,
            last_read_at: m.last_read_at,
            profile: m.profile as unknown as Conversation['members'] extends Array<infer U>
              ? U extends { profile?: infer P }
                ? P
                : never
              : never,
          })),
        last_message: lastMsgRes.data?.[0]?.body || '',
        unread_count: unreadRes.count || 0,
      } satisfies Conversation;
    })
  );

  return enriched;
}

export async function fetchMessages(conversationId: string): Promise<Message[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('messages')
    .select('*, sender:sender_id(id, first_name, last_name, avatar_url)')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []) as Message[];
}

export async function sendMessage(
  conversationId: string,
  senderId: string,
  body: string,
  clientMessageId?: string
): Promise<Message> {
  const sb = requireSupabase();
  const cid =
    clientMessageId ||
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const { data, error } = await sb
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: senderId,
      body: body.trim(),
      client_message_id: cid,
    })
    .select('*, sender:sender_id(id, first_name, last_name, avatar_url)')
    .single();
  if (error) throw error;
  // Trigger background Web Push notification (non-blocking)
  sb.from('conversation_members')
    .select('user_id')
    .eq('conversation_id', conversationId)
    .neq('user_id', senderId)
    .then(({ data: others }) => {
      const ids = (others || []).map((o) => o.user_id as string);
      if (ids.length === 0) return;
      const sender = (data as Message).sender;
      const senderName = sender ? `${sender.first_name} ${sender.last_name}` : 'New message';
      sb.functions.invoke('send-push', {
        body: {
          userIds: ids,
          title: senderName,
          body: body.trim().slice(0, 140),
          url: `/messages/${conversationId}`,
          tag: `msg-${conversationId}`,
        },
      }).catch(() => {});
    });
  return data as Message;
}

export async function markConversationRead(conversationId: string, userId: string): Promise<void> {
  const sb = requireSupabase();
  const [{ data: member, error: memberError }, { data: latestMessage, error: messageError }] = await Promise.all([
    sb.from('conversation_members').select('last_read_at').eq('conversation_id', conversationId).eq('user_id', userId).maybeSingle(),
    sb.from('messages').select('created_at').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (memberError) throw memberError;
  if (messageError) throw messageError;
  if (!latestMessage?.created_at || (member?.last_read_at && member.last_read_at >= latestMessage.created_at)) return;
  const { error } = await sb
    .from('conversation_members')
    .update({ last_read_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .lt('last_read_at', latestMessage.created_at);
  if (error) throw error;
}

export async function fetchAnnouncements(userId: string): Promise<Announcement[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('announcements')
    .select('*, sender:sender_id(id, first_name, last_name, avatar_url)')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const { data: receipts } = await sb
    .from('announcement_recipients')
    .select('announcement_id, read_at')
    .eq('user_id', userId);
  const readMap = new Map((receipts || []).map((r) => [r.announcement_id, r.read_at]));

  return (data || []).map((a) => ({
    ...(a as Announcement),
    read_at: readMap.get(a.id) ?? null,
  }));
}

export async function markAnnouncementRead(announcementId: string, userId: string): Promise<void> {
  const sb = requireSupabase();
  await sb
    .from('announcement_recipients')
    .update({ read_at: new Date().toISOString() })
    .eq('announcement_id', announcementId)
    .eq('user_id', userId);
}

export async function fetchNotifications(userId: string): Promise<NotificationItem[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return (data || []) as NotificationItem[];
}

export async function markNotificationRead(id: string): Promise<void> {
  const sb = requireSupabase();
  await sb.from('notifications').update({ is_read: true, read_at: new Date().toISOString() }).eq('id', id);
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  const sb = requireSupabase();
  await sb
    .from('notifications')
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('is_read', false)
    .not('type', 'in', '(private_message,group_message)');
}

// ---------- STANDARDS-BASED WEB PUSH HELPERS ----------
function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIOSStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIOS && isStandalone;
}

export function isIOSBrowserNotInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  const isIOS = /iPad|iPhone|iPod/.test(window.navigator.userAgent);
  const isStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return isIOS && !isStandalone;
}

export async function enableWebPush(userId: string): Promise<{ ok: boolean; message: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, message: 'Web Push is not supported in this browser. In-app notifications remain active.' };
  }
  if (!APP_DEFAULTS.vapidPublicKey) {
    return {
      ok: false,
      message: 'Push notifications are not configured yet: the administrator must add a VAPID P-256 public key. In-app alerts still work.',
    };
  }
  // Web Push requires an uncompressed P-256 public key (65 bytes, 0x04 prefix).
  let decodedVapidKey: Uint8Array;
  try {
    decodedVapidKey = urlBase64ToUint8Array(APP_DEFAULTS.vapidPublicKey);
  } catch {
    return { ok: false, message: 'The administrator VAPID public key is malformed. Push cannot be enabled until it is corrected.' };
  }
  if (decodedVapidKey.length !== 65 || decodedVapidKey[0] !== 4) {
    return { ok: false, message: 'The administrator VAPID key is invalid. It must be a P-256 public key; ask the owner to configure matching VAPID keys in Cloudflare and Supabase.' };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, message: 'Notification permission was denied. You will still see all alerts inside ShiftMatch.' };
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodedVapidKey as BufferSource,
    });
  }

  const json = sub.toJSON();
  const sb = requireSupabase();
  const { error } = await sb.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: sub.endpoint,
      p256dh: json.keys?.p256dh || '',
      auth: json.keys?.auth || '',
      user_agent: navigator.userAgent.slice(0, 200),
    },
    { onConflict: 'endpoint' }
  );
  if (error) throw error;
  return { ok: true, message: 'Push notifications enabled on this device.' };
}

export async function disableWebPush(userId: string): Promise<void> {
  if (!isWebPushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    const sb = requireSupabase();
    await sb.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', endpoint);
  }
}
