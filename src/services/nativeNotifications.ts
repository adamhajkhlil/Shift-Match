import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';

const NORMAL_CHANNEL = 'shiftmatch_alerts';
const CHIME_CHANNEL = 'shiftmatch_alerts_chime';
const SOFT_CHANNEL = 'shiftmatch_alerts_soft';
const URGENT_CHANNEL = 'shiftmatch_urgent';

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function initializeNativeNotifications(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await LocalNotifications.createChannel({
      id: NORMAL_CHANNEL,
      name: 'ShiftMatch alerts',
      description: 'Messages, matches, swaps, offers and announcements',
      importance: 4,
      sound: 'default',
      vibration: true,
      visibility: 1,
    });
    await LocalNotifications.createChannel({
      id: CHIME_CHANNEL,
      name: 'ShiftMatch chime alerts',
      description: 'ShiftMatch alerts with the chime sound',
      importance: 4,
      sound: 'shiftmatch_chime',
      vibration: true,
      visibility: 1,
    });
    await LocalNotifications.createChannel({
      id: SOFT_CHANNEL,
      name: 'ShiftMatch soft alerts',
      description: 'ShiftMatch alerts with the soft sound',
      importance: 4,
      sound: 'shiftmatch_soft',
      vibration: true,
      visibility: 1,
    });
    await LocalNotifications.createChannel({
      id: URGENT_CHANNEL,
      name: 'Urgent ShiftMatch calls',
      description: 'Incoming audio and video call alerts',
      importance: 5,
      sound: 'default',
      vibration: true,
      visibility: 1,
    });
  } catch (error) {
    console.warn('Could not initialize Android notification channels', error);
  }
}

export async function requestNativeNotificationPermission(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const current = await LocalNotifications.checkPermissions();
    const permission = current.display === 'granted'
      ? current
      : await LocalNotifications.requestPermissions();
    return permission.display === 'granted';
  } catch (error) {
    console.warn('Android notification permission request failed', error);
    return false;
  }
}

export async function showNativeNotification(input: {
  title: string;
  body: string;
  id?: number;
  urgent?: boolean;
  extra?: Record<string, string>;
}): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const allowed = await requestNativeNotificationPermission();
  if (!allowed) return false;
  await initializeNativeNotifications();
  const urgent = Boolean(input.urgent);
  const savedSound = await Preferences.get({ key: 'shiftmatch.notification-sound' });
  const normalChannel = savedSound.value === 'chime' ? CHIME_CHANNEL : savedSound.value === 'soft' ? SOFT_CHANNEL : NORMAL_CHANNEL;
  await LocalNotifications.schedule({
    notifications: [{
      id: input.id ?? Math.floor(Date.now() % 2147483000),
      title: input.title,
      body: input.body,
      channelId: urgent ? URGENT_CHANNEL : normalChannel,
      sound: 'default',
      smallIcon: 'ic_stat_icon_config_sample',
      schedule: { at: new Date(Date.now() + 250) },
      extra: input.extra || {},
      autoCancel: !urgent,
      ongoing: urgent,
    }],
  });
  return true;
}

export async function testNativeNotification(urgent = false): Promise<boolean> {
  return showNativeNotification({
    title: urgent ? 'Urgent call alert test' : 'ShiftMatch notification test',
    body: urgent
      ? 'Urgent notification channel is active. Android may still apply your system settings.'
      : 'Your Android notification permission and ShiftMatch channel are working.',
    urgent,
  });
}
