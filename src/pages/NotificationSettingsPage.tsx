import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import {
  disableWebPush,
  enableWebPush,
  isIOSBrowserNotInstalled,
  isWebPushSupported,
} from '../services/messageService';
import { updateOwnProfile } from '../services/scheduleService';
import { friendlyErrorMessage } from '../utils/errors';

export function NotificationSettingsPage() {
  const { user, profile, refreshAuth } = useAuth();
  const [prefs, setPrefs] = useState(
    profile?.notification_preferences || {
      push_enabled: false,
      match_alerts: true,
      message_alerts: true,
      swap_alerts: true,
      announcement_alerts: true,
    }
  );
  const [pushOn, setPushOn] = useState(false);
  const [checkingPush, setCheckingPush] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingPush, setTestingPush] = useState(false);

  const pushSupported = isWebPushSupported();
  const iosNotInstalled = isIOSBrowserNotInstalled();

  useEffect(() => {
    let active = true;
    const checkActualPushState = async () => {
      if (!pushSupported) {
        if (active) {
          setPushOn(false);
          setCheckingPush(false);
        }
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
  }, [pushSupported]);

  const handleTogglePush = async () => {
    if (!user || busy || checkingPush || !pushSupported) return;
    setBusy(true);
    setStatus(null);
    try {
      if (!pushOn) {
        const res = await enableWebPush(user.id);
        if (res.ok) {
          setPushOn(true);
          const next = { ...prefs, push_enabled: true };
          setPrefs(next);
          await updateOwnProfile(user.id, { notification_preferences: next });
          await refreshAuth();
        } else {
          setPushOn(false);
          setStatus(res.message);
        }
      } else {
        await disableWebPush(user.id);
        setPushOn(false);
        const next = { ...prefs, push_enabled: false };
        setPrefs(next);
        await updateOwnProfile(user.id, { notification_preferences: next });
        await refreshAuth();
      }
    } catch (err) {
      setStatus(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTestPush = async () => {
    if (!user || !pushOn || testingPush) return;
    setTestingPush(true);
    setStatus(null);
    try {
      const { data, error } = await requireSupabase().functions.invoke('send-push', {
        body: {
          userIds: [user.id],
          title: 'ShiftMatch test notification',
          body: 'Your device push notification is working.',
          url: '/notifications/test',
          tag: `push-test-${Date.now()}`,
          kind: 'test',
        },
      });
      if (error) throw error;
      if (data?.delivered > 0) {
        setStatus('Test push sent to your device. Check your Android notification shade.');
      } else {
        setStatus(`Test push was not delivered: ${data?.reason || 'No active push subscription was found.'}`);
      }
    } catch (err) {
      setStatus(`Test push failed: ${friendlyErrorMessage(err)}`);
    } finally {
      setTestingPush(false);
    }
  };

  const saveToggles = async (next: typeof prefs) => {
    if (!user) return;
    setPrefs(next);
    await updateOwnProfile(user.id, { notification_preferences: next });
    await refreshAuth();
  };

  const permissionDenied =
    pushSupported && typeof Notification !== 'undefined' && Notification.permission === 'denied';

  const statusLabel = checkingPush
    ? 'Checking…'
    : !pushSupported
    ? 'Not supported in this browser'
    : permissionDenied
    ? 'Blocked in browser settings'
    : pushOn
    ? 'On'
    : 'Off';

  return (
    <div className="space-y-5 max-w-2xl">
      <Link to="/profile" className="text-sm font-semibold text-brand-600 hover:underline">← Back to profile</Link>
      <div>
        <h1 className="text-2xl font-bold">Notification Settings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Control in-app alerts and push notifications on this device.
        </p>
      </div>

      {iosNotInstalled && (
        <div className="card p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-bold">iPhone Push Requirement</p>
          <p>
            To receive push notifications on iPhone (iOS 16.4+), tap <strong>Share</strong> in Safari →{' '}
            <strong>Add to Home Screen</strong>, then open ShiftMatch from your Home Screen icon and turn the switch on below.
          </p>
        </div>
      )}

      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-bold text-base">Device Push Notifications</h2>
            <p
              className={`text-xs font-medium mt-0.5 ${
                pushOn && !checkingPush && pushSupported && !permissionDenied
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {statusLabel}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pushOn}
            aria-label="Toggle device push notifications"
            onClick={handleTogglePush}
            disabled={busy || checkingPush || !pushSupported}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50 ${
              pushOn ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
              pushOn ? 'translate-x-6' : 'translate-x-1'
            }`} />
          </button>
        </div>
        {pushOn && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200 space-y-1">
            <p className="font-semibold">Want pop-up banners on Android?</p>
            <p>Android controls heads-up banners outside the website. In Android Settings, open Apps → ShiftMatch (or Chrome) → Notifications, select the ShiftMatch notification category, and enable Pop on screen / Show as pop-up and sound. Set it to Alerting / High if your Android version offers that option. Keep notification permission enabled here too.</p>
          </div>
        )}
        {pushOn && (
          <button
            type="button"
            onClick={() => void handleTestPush()}
            disabled={testingPush || busy}
            className="btn-secondary text-sm disabled:opacity-50"
          >
            {testingPush ? 'Sending test…' : 'Send test notification'}
          </button>
        )}
        {status && <p role="status" className="text-xs font-medium text-amber-600 dark:text-amber-400">{status}</p>}
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="font-bold text-base">Alert Categories</h2>
        {[
          { key: 'match_alerts', label: 'New Great Match & Good Match alerts' },
          { key: 'message_alerts', label: 'Private and group messages' },
          { key: 'swap_alerts', label: 'Swap requests, acceptances, and approvals' },
          { key: 'announcement_alerts', label: 'Management announcements' },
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
      </div>
    </div>
  );
}
