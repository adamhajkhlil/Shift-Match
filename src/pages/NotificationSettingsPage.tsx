import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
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
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pushSupported = isWebPushSupported();
  const iosNotInstalled = isIOSBrowserNotInstalled();

  const handleEnablePush = async () => {
    if (!user) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await enableWebPush(user.id);
      setStatus(res.message);
      if (res.ok) {
        const next = { ...prefs, push_enabled: true };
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

  const handleDisablePush = async () => {
    if (!user) return;
    setBusy(true);
    try {
      await disableWebPush(user.id);
      const next = { ...prefs, push_enabled: false };
      setPrefs(next);
      await updateOwnProfile(user.id, { notification_preferences: next });
      await refreshAuth();
      setStatus('Push notifications disabled on this device.');
    } finally {
      setBusy(false);
    }
  };

  const saveToggles = async (next: typeof prefs) => {
    if (!user) return;
    setPrefs(next);
    await updateOwnProfile(user.id, { notification_preferences: next });
    await refreshAuth();
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <Link to="/profile" className="text-sm font-semibold text-brand-600 hover:underline">← Back to profile</Link>
      <div>
        <h1 className="text-2xl font-bold">Notification Settings</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Control in-app alerts and optional Web Push notifications on this device.
        </p>
      </div>

      {iosNotInstalled && (
        <div className="card p-4 border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-bold">iPhone Push Requirement</p>
          <p>
            To receive Web Push notifications on iPhone (iOS 16.4+), tap <strong>Share</strong> in Safari →{' '}
            <strong>Add to Home Screen</strong>, then open ShiftMatch from your Home Screen icon and tap Enable Notifications below.
          </p>
        </div>
      )}

      <div className="card p-5 space-y-4">
        <div>
          <h2 className="font-bold text-base">Device Push Notifications</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {pushSupported
              ? 'Your browser supports standards-based Web Push. We only ask permission when you tap the button below.'
              : 'Web Push is not supported in this browser. In-app notifications and unread indicators remain active.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button onClick={handleEnablePush} disabled={busy || !pushSupported} className="btn-primary">
            Enable Notifications
          </button>
          <button onClick={handleDisablePush} disabled={busy || !pushSupported} className="btn-secondary">
            Disable on This Device
          </button>
        </div>

        {status && <p className="text-sm font-medium text-brand-700 dark:text-brand-300">{status}</p>}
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
                onChange={(e) => saveToggles({ ...prefs, [k]: e.target.checked })}
                className="w-4 h-4 accent-brand-600"
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}
