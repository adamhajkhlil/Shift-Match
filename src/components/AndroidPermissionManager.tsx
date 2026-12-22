import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { useAuth } from '../hooks/useAuth';
import { requestNativeNotificationPermission } from '../services/nativeNotifications';
import { registerNativePush } from '../services/fcmNotifications';

type AndroidPermissionStatus = {
  notifications: boolean;
  microphone: boolean;
  camera: boolean;
  sdk: number;
  fullScreenIntent?: boolean;
  supportsFullScreenSetting?: boolean;
};
type AndroidPermissionsBridge = {
  getStatus(): Promise<AndroidPermissionStatus>;
  setCallAudioRoute(options: { active: boolean; speaker: boolean }): Promise<void>;
  openAppSettings(): Promise<void>;
  openFullScreenSettings(): Promise<void>;
  requestMicrophone(): Promise<{ granted: boolean }>;
  requestCamera(): Promise<{ granted: boolean }>;
};

export async function setNativeCallAudioRoute(active: boolean, speaker: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  await AndroidPermissions.setCallAudioRoute({ active, speaker });
}

export async function ensureCallMediaPermissions(video: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  const microphone = await AndroidPermissions.requestMicrophone();
  const camera = video ? await AndroidPermissions.requestCamera() : { granted: true };
  if (!microphone.granted || !camera.granted) {
    await AndroidPermissions.openAppSettings();
    throw new Error('Allow microphone' + (video ? ' and camera' : '') + ' for ShiftMatch in Android Settings, then return and retry the call.');
  }
}
const AndroidPermissions = registerPlugin<AndroidPermissionsBridge>('AndroidPermissions');


export function AndroidPermissionSettings() {
  const { user } = useAuth();
  const [status, setStatus] = useState<AndroidPermissionStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const refresh = async () => {
    if (!nativeAndroid) return;
    try { setStatus(await AndroidPermissions.getStatus()); }
    catch (error) { console.warn('Could not inspect Android permissions', error); }
  };
  useEffect(() => {
    void refresh();
    if (!nativeAndroid) return;
    let listener: { remove: () => Promise<void> } | undefined;
    let disposed = false;
    void App.addListener('appStateChange', ({ isActive }) => { if (isActive) void refresh(); }).then((handle) => {
      if (disposed) void handle.remove(); else listener = handle;
    });
    return () => { disposed = true; if (listener) void listener.remove(); };
  }, [nativeAndroid]);
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try { await action(); } finally { await refresh(); setBusy(null); }
  };
  if (!nativeAndroid) return <div className="card p-5"><h2 className="font-bold">Android app permissions</h2><p className="mt-2 text-sm text-slate-500">Install and open the Android app to manage microphone, camera, notification and full-screen call permissions here.</p></div>;
  const rows = [
    { key: 'notifications', title: 'Notifications', ok: status?.notifications, why: 'Allows messages, swap updates and incoming-call alerts to reach this phone when ShiftMatch is closed.', action: () => run('notifications', async () => { if (status?.notifications) { await AndroidPermissions.openAppSettings(); } else { await requestNativeNotificationPermission(); if (user?.id) await registerNativePush(user.id); } }) },
    { key: 'microphone', title: 'Microphone', ok: status?.microphone, why: 'Required to send your voice during audio and video calls.', action: () => run('microphone', async () => { if (status?.microphone) await AndroidPermissions.openAppSettings(); else { const result = await AndroidPermissions.requestMicrophone(); if (!result.granted) await AndroidPermissions.openAppSettings(); } }) },
    { key: 'camera', title: 'Camera', ok: status?.camera, why: 'Required only when you start or answer a video call.', action: () => run('camera', async () => { if (status?.camera) await AndroidPermissions.openAppSettings(); else { const result = await AndroidPermissions.requestCamera(); if (!result.granted) await AndroidPermissions.openAppSettings(); } }) },
    { key: 'fullscreen', title: 'Full-screen incoming calls', ok: status?.fullScreenIntent !== false, why: 'Allows Android to display the incoming-call screen over the lock screen. Android 14+ requires this special access.', action: () => run('fullscreen', async () => { await AndroidPermissions.openFullScreenSettings(); }) },
  ];
  return <section className="card p-5 space-y-4">
    <div><h2 className="font-bold text-base">Notifications & App Permissions</h2><p className="text-xs text-slate-500 mt-1">Check and manage the Android access ShiftMatch needs. Android controls the final permission state.</p></div>
    {rows.map((row) => <div key={row.key} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
      <div className="flex items-center justify-between gap-3"><span className="font-semibold text-sm">{row.title}</span><span className={row.ok ? 'text-xs font-semibold text-emerald-600' : 'text-xs font-semibold text-amber-600'}>{status ? (row.ok ? 'Allowed' : 'Not allowed') : 'Checking…'}</span></div>
      <p className="text-xs text-slate-500">{row.why}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{row.ok ? "Currently enabled" : "Currently disabled"}</span>
        <button type="button" role="switch" aria-checked={Boolean(row.ok)} aria-label={"Open Android settings to " + (row.ok ? "disable " : "enable ") + row.title} disabled={busy !== null} onClick={() => void row.action()} className={"relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 " + (row.ok ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-600")}>
          <span className={"inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform " + (row.ok ? "translate-x-6" : "translate-x-1")} />
        </button>
      </div>
      <p className="text-[11px] text-slate-400">The switch opens Android permission controls. Android does not allow apps to flip protected permissions themselves.</p>
    </div>)}
    <button type="button" onClick={() => void run('refresh', refresh)} disabled={busy !== null} className="text-sm text-brand-600 font-semibold">Refresh permission status</button>
    <p className="text-xs text-slate-500">To disable an allowed permission, open its Android settings and switch it off. Apps cannot revoke Android permissions on your behalf.</p>
  </section>;
}

export function AndroidPermissionManager() {
  const { user } = useAuth();
  const [status, setStatus] = useState<AndroidPermissionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const mediaPromptStarted = useRef(false);
  const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  const refresh = async () => {
    if (!nativeAndroid) return;
    try { setStatus(await AndroidPermissions.getStatus()); }
    catch (error) { console.warn('Could not inspect Android permissions', error); }
  };

  useEffect(() => {
    if (!nativeAndroid) return;
    void refresh();
    let listener: { remove: () => Promise<void> } | undefined;
    let disposed = false;
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void refresh();
    }).then((handle) => {
      if (disposed) void handle.remove();
      else listener = handle;
    });
    return () => {
      disposed = true;
      if (listener) void listener.remove();
    };
  }, [nativeAndroid]);

  // Request both media permissions on first app launch, before the user starts a call.
  useEffect(() => {
    if (!nativeAndroid || !status || mediaPromptStarted.current) return;
    if (status.microphone && status.camera) return;
    mediaPromptStarted.current = true;
    void (async () => {
      try {
        if (!status.microphone) await AndroidPermissions.requestMicrophone();
        if (!status.camera) await AndroidPermissions.requestCamera();
        await refresh();
      } catch (error) {
        console.warn('Android call-media permission request was not completed', error);
      }
    })();
  }, [nativeAndroid, status]);

  if (!nativeAndroid || !status || dismissed) return null;
  if (status.notifications && status.fullScreenIntent !== false) return null;

  const enableNotifications = async () => {
    setBusy(true);
    try {
      const granted = await requestNativeNotificationPermission();
      if (granted && user?.id) await registerNativePush(user.id);
      await refresh();
      if (!granted) await AndroidPermissions.openAppSettings();
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <section role="dialog" aria-modal="true" aria-labelledby="android-permission-title" className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-950 p-5 text-white shadow-2xl">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-500/15 text-xl">🔔</div>
          <div>
            <h2 id="android-permission-title" className="text-lg font-semibold">Enable ShiftMatch notifications</h2>
            <p className="text-xs text-slate-400">Android permission required</p>
          </div>
        </div>
        <p className="mb-4 text-sm leading-6 text-slate-300">
          Allow notifications so ShiftMatch can alert you about messages, swap updates, and incoming calls while the app is in the background or your screen is locked. Android may still apply your notification, battery, and lock-screen settings.
        </p>
        {!status.notifications && <div className="mb-4 rounded-xl bg-slate-900 p-3 text-sm">
          <div className="flex items-center justify-between">
            <span>App notifications</span>
            <span className="font-medium text-amber-300">Not allowed</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">This permission is needed for push alerts and call notifications.</p>
        </div>}
        {!status.notifications && <button type="button" disabled={busy} onClick={() => void enableNotifications()} className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold disabled:opacity-50">
          {busy ? 'Checking permission…' : 'Allow notifications'}
        </button>}
        {status.fullScreenIntent === false && <div className="rounded-xl bg-slate-900 p-3 text-sm space-y-2">
          <div className="font-medium">Full-screen incoming calls are not allowed</div>
          <p className="text-xs text-slate-400">Android 14 and newer require separate special access before an app can show a full-screen incoming-call screen while locked.</p>
          <button type="button" onClick={() => void AndroidPermissions.openFullScreenSettings()} className="w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold">Allow full-screen calls in Android settings</button>
        </div>}
        <button type="button" onClick={() => setDismissed(true)} className="mt-2 w-full rounded-xl px-4 py-3 text-sm text-slate-400">
          Not now
        </button>
        <p className="mt-2 text-center text-[11px] text-slate-500">You can enable these permissions later in Android Settings → Apps → ShiftMatch → Notifications.</p>
      </section>
    </div>
  );
}
