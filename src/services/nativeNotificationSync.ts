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
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  await showNativeNotification({
    id: stableNotificationId(input.id),
    title: input.title,
    body: input.body,
    extra: { url: input.actionUrl || '/notifications' },
  });
}

let syncInFlight: Promise<void> | null = null;

export function notifyUnreadNativeAlerts(userId: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return Promise.resolve();
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      const stored = await Preferences.get({ key: SEEN_KEY });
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
        await Preferences.set({ key: SEEN_KEY, value: JSON.stringify(nextSeen) });
      }
    } catch (error) {
      console.warn('Could not restore missed Android notifications', error);
    }
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}
