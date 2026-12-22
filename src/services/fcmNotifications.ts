import { Capacitor } from '@capacitor/core';
import { PushNotifications, type PushNotificationSchema } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { requireSupabase } from '../lib/supabase';
import { showNativeNotification } from './nativeNotifications';

let listenersReady = false;
let activeUserId: string | null = null;
let registrationWaiter: ((ok: boolean) => void) | null = null;
let registrationTimeout: ReturnType<typeof setTimeout> | null = null;

function isAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

async function saveToken(token: string): Promise<boolean> {
  if (!activeUserId || !token) return false;
  const now = new Date().toISOString();
  const { error } = await requireSupabase().from('device_push_tokens').upsert(
    {
      user_id: activeUserId,
      token,
      platform: 'android',
      updated_at: now,
      last_seen_at: now,
    },
    { onConflict: 'token' }
  );
  if (error) {
    console.error('Could not save Android FCM token', error);
    return false;
  }
  await Preferences.set({ key: 'shiftmatch.fcm-token', value: token });
  return true;
}

async function ensureListeners(): Promise<void> {
  if (listenersReady || !isAndroid()) return;

  await PushNotifications.addListener('registration', (token) => {
    void saveToken(token.value).then((ok) => {
      if (registrationTimeout) clearTimeout(registrationTimeout);
      registrationTimeout = null;
      registrationWaiter?.(ok);
      registrationWaiter = null;
    });
  });

  await PushNotifications.addListener('registrationError', (error) => {
    console.error('Android FCM registration failed', error);
    if (registrationTimeout) clearTimeout(registrationTimeout);
    registrationTimeout = null;
    registrationWaiter?.(false);
    registrationWaiter = null;
  });

  await PushNotifications.addListener('pushNotificationReceived', (notification: PushNotificationSchema) => {
    const data = notification.data || {};
    const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
    void showNativeNotification({
      title: notification.title || 'ShiftMatch',
      body: notification.body || 'You have a new update.',
      urgent: data.kind === 'incoming_call',
      extra: { url },
    });
    window.dispatchEvent(new CustomEvent('shiftmatch:remote-push-received', { detail: notification }));
  });

  await PushNotifications.addListener('pushNotificationActionPerformed', (event) => {
    const data = event.notification.data || {};
    const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/notifications';
    window.location.assign(url);
  });

  listenersReady = true;
}

export async function hasNativePushRegistration(userId: string): Promise<boolean> {
  if (!isAndroid() || !userId) return false;
  const { data, error } = await requireSupabase()
    .from('device_push_tokens')
    .select('id')
    .eq('user_id', userId)
    .limit(1);
  if (error) {
    console.warn('Could not check Android FCM registration', error);
    return false;
  }
  return Boolean(data?.length);
}

export async function registerNativePush(userId: string): Promise<boolean> {
  if (!isAndroid() || !userId) return false;
  activeUserId = userId;
  await ensureListeners();

  const localPermission = await LocalNotifications.checkPermissions();
  if (localPermission.display !== 'granted') {
    const requested = await LocalNotifications.requestPermissions();
    if (requested.display !== 'granted') return false;
  }

  let permission = await PushNotifications.checkPermissions();
  if (permission.receive === 'prompt') permission = await PushNotifications.requestPermissions();
  if (permission.receive !== 'granted') return false;

  const result = new Promise<boolean>((resolve) => {
    if (registrationTimeout) clearTimeout(registrationTimeout);
    registrationWaiter = resolve;
    registrationTimeout = setTimeout(() => {
      registrationTimeout = null;
      registrationWaiter = null;
      resolve(false);
    }, 15000);
  });

  try {
    await PushNotifications.register();
  } catch (error) {
    if (registrationTimeout) clearTimeout(registrationTimeout);
    registrationTimeout = null;
    registrationWaiter = null;
    console.error('Could not start Android FCM registration', error);
    return false;
  }
  return result;
}

export async function registerNativePushIfEnabled(userId: string): Promise<void> {
  if (!isAndroid() || !userId) return;
  try {
    const { data, error } = await requireSupabase()
      .from('profiles')
      .select('notification_preferences')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    const prefs = data?.notification_preferences || {};
    const mode = prefs.delivery_mode || (prefs.push_enabled ? 'both' : 'banner');
    // Retry native registration whenever the user selected push delivery.
    // push_enabled can remain false after an earlier permission/network failure;
    // using it as a gate here would prevent recovery on the next app launch.
    if (mode === 'push' || mode === 'both') {
      const alreadyRegistered = await hasNativePushRegistration(userId);
      if (!alreadyRegistered) await registerNativePush(userId);
    }
  } catch (error) {
    console.warn('Could not restore Android FCM registration', error);
  }
}

export async function unregisterNativePush(userId: string): Promise<void> {
  if (!isAndroid() || !userId) return;
  try {
    const stored = await Preferences.get({ key: 'shiftmatch.fcm-token' });
    if (stored.value) {
      await requireSupabase()
        .from('device_push_tokens')
        .delete()
        .eq('user_id', userId)
        .eq('token', stored.value);
    }
    await PushNotifications.unregister().catch(() => undefined);
    await Preferences.remove({ key: 'shiftmatch.fcm-token' });
    activeUserId = null;
  } catch (error) {
    console.warn('Could not unregister Android push device', error);
  }
}
