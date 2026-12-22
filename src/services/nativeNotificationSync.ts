import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { requireSupabase } from '../lib/supabase';
import { showNativeNotification } from './nativeNotifications';

const SEEN_KEY = 'shiftmatch.native-notified-alert-ids';

function stableNotificationId(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2_000_000_000 || 1;
}

export async function notifyNativeAlert(input: {
  id: string;
  title: string;
  body: string;
  actionUrl?: string | null;
}): Promise<void> {
  const actionUrl = input.actionUrl || '/notifications';
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await showNativeNotification({
      id: stableNotificationId(input.id),
      title: input.title,
      body: input.body,
      extra: { url: actionUrl },
    });
    return;
  }

  // Installed PWAs and mobile browsers can display missed alerts through
  // their existing service worker even when the app was not open at insert time.
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const options: NotificationOptions = {
    body: input.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `shiftmatch-${input.id}`,
    requireInteraction: true,
    data: { url: actionUrl },
  };
  try {
    const registration = 'serviceWorker' in navigator
      ? await navigator.serviceWorker.getRegistration()
      : undefined;
    if (registration) await registration.showNotification(input.title, options);
    else new Notification(input.title, options);
  } catch (error) {
    console.warn('Could not display ShiftMatch system notification', error);
  }
}

let syncInFlight: Promise<void> | null = null;

export function notifyUnreadNativeAlerts(userId: string): Promise<void> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      // Android FCM already delivers background alerts. Replaying unread rows as
      // local notifications on app resume duplicates those same alerts.
      if (nativeAndroid) return;
      const { data: ownProfile, error: profileError } = await requireSupabase()
        .from('profiles')
        .select('notification_preferences')
        .eq('id', userId)
        .maybeSingle();
      if (profileError) throw profileError;
      const preferences = ownProfile?.notification_preferences;
      const deliveryMode = preferences?.delivery_mode || (preferences?.push_enabled ? 'both' : 'banner');
      if (deliveryMode !== 'push' && deliveryMode !== 'both') return;

      const stored = nativeAndroid
        ? await Preferences.get({ key: SEEN_KEY })
        : { value: window.localStorage.getItem(SEEN_KEY) };
      let seen: string[] = [];
      try {
        const parsed = stored.value ? JSON.parse(stored.value) : [];
        if (Array.isArray(parsed)) seen = parsed.filter((value): value is string => typeof value === 'string');
      } catch {
        seen = [];
      }

      const { data, error } = await requireSupabase()
        .from('notifications')
        .select('id,title,body,action_url,created_at')
        .eq('user_id', userId)
        .eq('is_read', false)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;

      const seenSet = new Set(seen);
      const unseen = (data || []).filter((item) => !seenSet.has(item.id)).slice(0, 8).reverse();
      for (const item of unseen) {
        await notifyNativeAlert({
          id: item.id,
          title: item.title || 'ShiftMatch alert',
          body: item.body || 'You have a new update.',
          actionUrl: item.action_url,
        });
      }

      if (unseen.length > 0) {
        const nextSeen = [...seen, ...unseen.map((item) => item.id)].slice(-150);
        if (nativeAndroid) await Preferences.set({ key: SEEN_KEY, value: JSON.stringify(nextSeen) });
        else window.localStorage.setItem(SEEN_KEY, JSON.stringify(nextSeen));
      }
    } catch (error) {
      console.warn('Could not restore missed Android notifications', error);
    }
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}
