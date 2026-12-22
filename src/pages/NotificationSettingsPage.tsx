import { useEffect, useState } from 'react';
import { Preferences } from '@capacitor/preferences';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import {
  enableWebPush,
  isIOSBrowserNotInstalled,
  isWebPushSupported,
} from '../services/messageService';
import { updateOwnProfile } from '../services/scheduleService';
import { friendlyErrorMessage } from '../utils/errors';
import { isNativeAndroid, testNativeNotification } from '../services/nativeNotifications';
import { hasNativePushRegistration, registerNativePush } from '../services/fcmNotifications';

type DeliveryMode = 'banner' | 'push' | 'both';

export function NotificationSettingsPage() {
  const { user, profile, refreshAuth } = useAuth();
  const [prefs, setPrefs] = useState(profile?.notification_preferences || {
    push_enabled: false,
    delivery_mode: 'banner' as DeliveryMode,
    match_alerts: true,
    message_alerts: true,
    swap_alerts: true,
    announcement_alerts: true,
    reaction_alerts: true,
    call_alerts: true,
    urgent_call_alerts: true,
    urgent_alerts: true,
  });
  const [mode, setMode] = useState<DeliveryMode>(
    profile?.notification_preferences?.delivery_mode ||
    (profile?.notification_preferences?.push_enabled ? 'both' : 'banner')
  );
  const [pushOn, setPushOn] = useState(false);
  const [checkingPush, setCheckingPush] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [notificationSound, setNotificationSound] = useState<'default' | 'chime' | 'soft'>(profile?.notification_preferences?.notification_sound || 'default');

  const nativeAndroid = isNativeAndroid();
  const pushSupported = nativeAndroid || isWebPushSupported();
  const iosNotInstalled = isIOSBrowserNotInstalled();

  useEffect(() => {
    if (!profile?.notification_preferences) return;
    const saved = profile.notification_preferences;
    setPrefs({ reaction_alerts: true, call_alerts: true, urgent_call_alerts: true, urgent_alerts: true, ...saved });
    setMode(saved.delivery_mode || (saved.push_enabled ? 'both' : 'banner'));
    setNotificationSound(saved.notification_sound || 'default');
    if (nativeAndroid) void Preferences.set({ key: 'shiftmatch.notification-sound', value: saved.notification_sound || 'default' });
  }, [profile?.notification_preferences]);

  useEffect(() => {
    let active = true;
    const checkActualPushState = async () => {
      if (nativeAndroid) {
        try {
          const registered = user?.id ? await hasNativePushRegistration(user.id) : false;
          if (active) setPushOn(registered);
        } catch {
          if (active) setPushOn(false);
        } finally {
          if (active) setCheckingPush(false);
        }
        return;
      }
      if (!pushSupported) {
        if (active) { setPushOn(false); setCheckingPush(false); }
        return;
      }
      try {
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
          if (active) setPushOn(false);
        } else {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = reg ? await reg.pushManager.getSubscription() : null;
          if (active) setPushOn(Boolean(sub));
        }
      } catch {
        if (active) setPushOn(false);
      } finally {
        if (active) setCheckingPush(false);
      }
    };
    void checkActualPushState();
    return () => { active = false; };
  }, [pushSupported, nativeAndroid, user?.id]);

  const persistMode = async (nextMode: DeliveryMode, hasPush: boolean) => {
    if (!user) return;
    const next = { ...prefs, delivery_mode: nextMode, push_enabled: hasPush && (nextMode === 'push' || nextMode === 'both') };
    await updateOwnProfile(user.id, { notification_preferences: next });
    setPrefs(next);
    setMode(nextMode);
    await refreshAuth();
  };

  const handleModeChange = async (nextMode: DeliveryMode) => {
    if (!user || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      if (nextMode === 'push' || nextMode === 'both') {
        if (nativeAndroid) {
          const registered = await registerNativePush(user.id);
          setPushOn(registered);
          await persistMode(nextMode, registered);
          setStatus(registered
            ? 'Android push is registered with Firebase Cloud Messaging on this device. Use Test push notification to verify server delivery.'
            : 'Android push registration did not complete. Check that notifications are allowed in Android settings, then try again.');
          return;
        }
        if (!pushSupported) {
          await persistMode(nextMode, false);
          setStatus('Your preference was saved, but this browser cannot register background push. In-app alerts remain available; background delivery requires a supported push-capable browser/device.');
          return;
        }
        let hasPush = pushOn;
        if (!hasPush) {
          const result = await enableWebPush(user.id);
          if (!result.ok) {
            setStatus(result.message);
            return;
          }
          hasPush = true;
          setPushOn(true);
        }
        await persistMode(nextMode, hasPush);
        setStatus(nextMode === 'both' ? 'Both delivery methods are enabled on this device.' : 'Push notifications are enabled on this device.');
      } else {
        await persistMode('banner', false);
        setStatus('In-app banners are enabled. They appear while ShiftMatch is open.');
      }
    } catch (err) {
      setStatus(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTestBanner = () => {
    window.dispatchEvent(new CustomEvent('shiftmatch:test-banner', {
      detail: {
        id: `banner-test-${Date.now()}`,
        title: 'ShiftMatch banner test',
        body: 'If you can see this banner at the top of the app, in-app banners are working.',
        action_url: '/notifications',
      },
    }));
    setStatus('In-app banner test displayed. This test works while ShiftMatch is open.');
  };

  const handleTestPush = async () => {
    if (!user || !pushOn || testingPush || (mode !== 'push' && mode !== 'both')) return;
    setTestingPush(true);
    setStatus(null);
    try {
      const { data, error } = await requireSupabase().functions.invoke('send-push', {
        body: {
          userIds: [user.id],
          title: 'ShiftMatch push test',
          body: 'This is a test of your device push notification.',
          url: '/notifications/test',
          tag: `push-test-${Date.now()}`,
          kind: 'test',
        },
      });
      if (error) throw error;
      if (nativeAndroid && data?.fcmConfigured === false) {
        setStatus('Android FCM sender is not configured on the server yet. Closed-app Android push cannot be delivered until the Firebase server credential is installed.');
      } else if (data?.delivered > 0) {
        setStatus('Push provider accepted the test for delivery. Check the Android notification shade. The app cannot confirm whether Android displayed a heads-up banner.');
      } else {
        setStatus(`Push test was not delivered: ${data?.reason || 'No active push subscription was found.'}`);
      }
    } catch (err) {
      setStatus(`Push test failed: ${friendlyErrorMessage(err)}`);
    } finally {
      setTestingPush(false);
    }
  };

  const saveSound = async (value: 'default' | 'chime' | 'soft') => {
    if (!user) return;
    setNotificationSound(value);
    const next = { ...prefs, notification_sound: value };
    setPrefs(next);
    await Preferences.set({ key: 'shiftmatch.notification-sound', value });
    await updateOwnProfile(user.id, { notification_preferences: next });
    await refreshAuth();
    setStatus('Notification sound preference saved. Android may require ShiftMatch notifications to be allowed in system settings.');
  };

  const saveToggles = async (next: typeof prefs) => {
    if (!user) return;
    setPrefs(next);
    await updateOwnProfile(user.id, { notification_preferences: next });
    await refreshAuth();
  };

  const permissionDenied =
    !nativeAndroid && pushSupported && typeof Notification !== 'undefined' && Notification.permission === 'denied';

  const pushStatus = checkingPush
    ? 'Checking device subscription…'
    : nativeAndroid
    ? pushOn ? 'Firebase Cloud Messaging registered on this device' : 'Android push not registered'
    : !pushSupported
    ? 'Not supported in this browser'
    : permissionDenied
    ? 'Blocked in browser settings'
    : pushOn
    ? 'Subscription registered on this device'
    : 'Not enabled on this device';

  return (
    <div className="space-y-5 max-w-2xl">
      <Link to="/profile" className="text-sm font-semibold text-brand-600 hover:underline">← Back to profile</Link>
      <div>
        <h1 className="text-2xl font-bold">Notification Settings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Choose how ShiftMatch alerts appear on this device.</p>
      </div>

      {iosNotInstalled && (
        <div className="card p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-bold">iPhone Push Requirement</p>
          <p>To receive push notifications on iPhone (iOS 16.4+), tap <strong>Share</strong> in Safari → <strong>Add to Home Screen</strong>, then open ShiftMatch from its Home Screen icon.</p>
        </div>
      )}

      <div className="card p-5 space-y-4">
        <h2 className="font-bold text-base">Delivery method</h2>
        <div className="space-y-2">
          {([
            ['banner', 'In-app banner', 'Shows a banner inside ShiftMatch while the app is open.'],
            ['push', 'Push notifications', 'Background notifications when this device supports push. Includes messages, matches, swap activity, join requests and announcements when the event is configured for delivery.'],
            ['both', 'Both', 'Shows in-app banners and requests background push for supported alert events.'],
          ] as [DeliveryMode, string, string][]).map(([value, label, description]) => (
            <label key={value} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${mode === value ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-950/30' : 'border-slate-200 dark:border-slate-700'} `}>
              <input
                type="radio"
                name="notification-delivery"
                value={value}
                checked={mode === value}
                disabled={busy || checkingPush}
                onChange={() => void handleModeChange(value)}
                className="mt-1 accent-brand-600"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{label}</span>
                <span className="block mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</span>
              </span>
            </label>
          ))}
        </div>

        {nativeAndroid && <div className="space-y-2"><label className="label-text" htmlFor="notification-sound">Android notification sound</label><select id="notification-sound" className="input-field" value={notificationSound} onChange={(e) => void saveSound(e.target.value as 'default' | 'chime' | 'soft')}><option value="default">Default system sound</option><option value="chime">ShiftMatch chime</option><option value="soft">ShiftMatch soft ping</option></select><p className="text-xs text-slate-500">Android stores sound per notification channel. If you previously changed a channel's sound in Android settings, that system choice may take priority.</p></div>}

        <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300 space-y-1">
          <p className="font-semibold">Device push status: {pushStatus}</p>
          <p>{nativeAndroid ? 'Android push registration uses Firebase Cloud Messaging. Android controls sound, heads-up banners and lock-screen visibility separately; the app cannot override system notification settings or Do Not Disturb.' : 'Push subscription status confirms registration only. If this browser reports unsupported, you can still save your preference, but background delivery will not work on this device until push support is available. Android controls sound and heads-up banners separately.'}</p>
          {pushOn && (
            <p>For Android pop-up banners, open Android Settings → Apps → ShiftMatch (or Chrome) → Notifications, then allow alerting/pop-up notifications and sound. Menu names vary by Android version.</p>
          )}
        </div>

        {mode !== 'banner' && !pushOn && !checkingPush && pushSupported && (
          <button type="button" onClick={() => void handleModeChange(mode)} disabled={busy} className="btn-primary text-sm disabled:opacity-50">
            {busy ? 'Enabling push…' : 'Enable push on this device'}
          </button>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleTestBanner} className="btn-secondary text-sm">Test in-app banner</button>
          <button
            type="button"
            onClick={() => void handleTestPush()}
            disabled={!pushOn || (mode !== 'push' && mode !== 'both') || testingPush || busy}
            className="btn-secondary text-sm disabled:opacity-50"
          >
            {testingPush ? 'Sending push test…' : 'Test push notification'}
          </button>
        </div>
        {status && <p role="status" aria-live="polite" className="text-xs font-medium text-slate-700 dark:text-slate-200">{status}</p>}
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-bold text-base">Alert Categories</h2>
        {[
          { key: 'match_alerts', label: 'New Great Match & Good Match alerts' },
          { key: 'message_alerts', label: 'Private and group messages' },
          { key: 'swap_alerts', label: 'Swap requests, acceptances, and approvals' },
          { key: 'announcement_alerts', label: 'Management announcements' },
          { key: 'reaction_alerts', label: 'Message likes and reactions' },
          { key: 'call_alerts', label: 'Incoming audio and video calls' },
        ].map(({ key, label }) => {
          const k = key as keyof typeof prefs;
          return (
            <label key={key} className="flex items-center justify-between text-sm py-1.5 cursor-pointer">
              <span>{label}</span>
              <input
                type="checkbox"
                checked={Boolean(prefs[k])}
                onChange={(e) => void saveToggles({ ...prefs, [k]: e.target.checked })}
                className="w-4 h-4 accent-brand-600"
              />
            </label>
          );
        })}
        <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-3">
          <h3 className="font-semibold text-sm">Urgent notification behavior</h3>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Urgent full-screen style for incoming calls</span>
            <input type="checkbox" checked={prefs.urgent_call_alerts !== false} onChange={(e) => void saveToggles({ ...prefs, urgent_call_alerts: e.target.checked })} className="w-4 h-4 accent-brand-600" />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Urgent / high-priority alerts for other events</span>
            <input type="checkbox" checked={prefs.urgent_alerts !== false} onChange={(e) => void saveToggles({ ...prefs, urgent_alerts: e.target.checked })} className="w-4 h-4 accent-brand-600" />
          </label>
          {isNativeAndroid() && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void testNativeNotification(false).then(ok => setStatus(ok ? 'Android notification test scheduled.' : 'Android notification permission is not enabled.'))} className="btn-secondary text-sm">Test selected sound</button>
              <button type="button" onClick={() => void testNativeNotification(true).then(ok => setStatus(ok ? 'Urgent Android notification test scheduled.' : 'Android notification permission is not enabled.'))} className="btn-secondary text-sm">Test urgent alert</button>
            </div>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">Urgent Android alerts use a separate high-importance notification channel. You can still change sound, pop-up display and lock-screen visibility in Android notification settings.</p>
        </div>
      </div>
    </div>
  );
}
