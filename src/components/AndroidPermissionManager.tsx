import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';

type AndroidPermissionStatus = {
  notifications: boolean;
  microphone: boolean;
  camera: boolean;
  sdk: number;
  fullScreenIntent?: boolean;
  overlay?: boolean;
  supportsFullScreenSetting?: boolean;
};
type AndroidPermissionsBridge = {
  getStatus(): Promise<AndroidPermissionStatus>;
  setCallAudioRoute(options: { active: boolean; speaker: boolean }): Promise<void>;
  openAppSettings(): Promise<void>;
  openFullScreenSettings(): Promise<void>;
  openOverlaySettings(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  openMediaPermissionSettings(): Promise<void>;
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
    { key: 'notifications', title: 'Notifications', ok: status?.notifications, why: 'Allows messages, swap updates and incoming-call alerts to reach this phone when ShiftMatch is closed.', action: () => run('notifications', () => AndroidPermissions.openNotificationSettings()) },
    { key: 'microphone', title: 'Microphone', ok: status?.microphone, why: 'Required to send your voice during audio and video calls.', action: () => run('microphone', () => AndroidPermissions.openMediaPermissionSettings()) },
    { key: 'camera', title: 'Camera', ok: status?.camera, why: 'Required only when you start or answer a video call.', action: () => run('camera', () => AndroidPermissions.openMediaPermissionSettings()) },
    { key: 'overlay', title: 'Display over other apps', ok: status?.overlay, why: 'Android special access for drawing a call overlay above other apps. ShiftMatch must declare this permission in its installed Android manifest before it appears in this list.', action: () => run('overlay', () => AndroidPermissions.openOverlaySettings()) },
    ...(status?.supportsFullScreenSetting ? [{ key: 'fullscreen', title: 'Full-screen call access', ok: status?.fullScreenIntent, why: 'Separate Android 14+ access that allows eligible incoming-call notifications to launch full screen over the lock screen.', action: () => run('fullscreen', () => AndroidPermissions.openFullScreenSettings()) }] : []),
  ];
  return <section className="card p-5 space-y-4">
    <div><h2 className="font-bold text-base">Android App Permissions</h2><p className="text-xs text-slate-500 mt-1">Check and manage the Android access ShiftMatch needs. Android controls the final permission state.</p></div>
    {rows.map((row) => <div key={row.key} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
      <div className="flex items-center justify-between gap-3"><span className="font-semibold text-sm">{row.title}</span><span className={row.ok ? 'text-xs font-semibold text-emerald-600' : 'text-xs font-semibold text-amber-600'}>{status ? (row.ok ? 'Allowed' : 'Not allowed') : 'Checking…'}</span></div>
      <p className="text-xs text-slate-500">{row.why}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{row.ok ? "Currently enabled" : "Currently disabled"}</span>
        <button type="button" disabled={busy !== null} onClick={() => void row.action()} className="btn-secondary shrink-0 text-xs disabled:opacity-50">{busy === row.key ? 'Opening…' : 'Open Android settings'}</button>
      </div>
      <p className="text-[11px] text-slate-400">These buttons open the real Android settings screens. Change the permission there, then return here; the displayed status refreshes automatically.</p>
    </div>)}
    <button type="button" onClick={() => void run('refresh', refresh)} disabled={busy !== null} className="text-sm text-brand-600 font-semibold">Refresh permission status</button>
    <p className="text-xs text-slate-500">Android decides and stores every permission. ShiftMatch cannot silently grant or revoke protected access.</p>
  </section>;
}

export function AndroidPermissionManager() {
  const [status, setStatus] = useState<AndroidPermissionStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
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

  const launchPermissionsReady = Boolean(status && (dismissed || (
    status.notifications &&
    status.microphone &&
    status.camera &&
    status.overlay !== false &&
    !(status.supportsFullScreenSetting && status.fullScreenIntent === false)
  )));

  useEffect(() => {
    if (!nativeAndroid || !launchPermissionsReady) return;
    document.documentElement.dataset.shiftmatchReady = 'true';
    window.dispatchEvent(new Event('shiftmatch:app-ready'));
  }, [nativeAndroid, launchPermissionsReady]);

  if (!nativeAndroid || !status || dismissed) return null;

  const missing = [
    ...(!status.notifications ? [{ key: 'notifications', title: 'Notifications', detail: 'Needed for messages, swap updates and incoming-call alerts.', open: () => AndroidPermissions.openNotificationSettings() }] : []),
    ...(!status.microphone ? [{ key: 'microphone', title: 'Microphone', detail: 'Needed to speak during audio and video calls.', open: () => AndroidPermissions.openMediaPermissionSettings() }] : []),
    ...(!status.camera ? [{ key: 'camera', title: 'Camera', detail: 'Needed when you make or answer video calls.', open: () => AndroidPermissions.openMediaPermissionSettings() }] : []),
    ...(status.overlay === false ? [{ key: 'overlay', title: 'Display over other apps', detail: 'Allows supported call overlays to appear above other apps.', open: () => AndroidPermissions.openOverlaySettings() }] : []),
    ...(status.supportsFullScreenSetting && status.fullScreenIntent === false ? [{ key: 'fullscreen', title: 'Full-screen call access', detail: 'Allows eligible incoming-call screens to appear over the lock screen on supported Android versions.', open: () => AndroidPermissions.openFullScreenSettings() }] : []),
  ];

  if (missing.length === 0) return null;

  const openSettings = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try { await action(); }
    catch (error) { console.error('Could not open Android permission settings:', error); }
    finally { setBusy(null); }
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-end justify-center overflow-y-auto bg-black/65 p-4 sm:items-center">
      <section role="dialog" aria-modal="true" aria-labelledby="android-permission-review-title" className="my-auto w-full max-w-md rounded-2xl border border-slate-700 bg-slate-950 p-5 text-white shadow-2xl">
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-xl">🔐</div>
          <div>
            <h2 id="android-permission-review-title" className="text-lg font-semibold">Review app permissions</h2>
            <p className="text-xs text-slate-400">Some ShiftMatch permissions are turned off</p>
          </div>
        </div>
        <p className="mb-4 text-sm leading-6 text-slate-300">
          You can open Android Settings for any item below to enable it. If you prefer, skip this check and continue using ShiftMatch. Some features may not work until their permission is enabled.
        </p>
        <div className="mb-4 space-y-2">
          {missing.map((item) => (
            <div key={item.key} className="rounded-xl border border-slate-700 bg-slate-900 p-3">
              <div className="font-semibold text-sm text-white">{item.title}</div>
              <p className="mt-1 text-xs leading-5 text-slate-400">{item.detail}</p>
              <button type="button" disabled={busy !== null} onClick={() => void openSettings(item.key, item.open)} className="mt-3 w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {busy === item.key ? 'Opening settings…' : 'Open settings'}
              </button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => setDismissed(true)} className="w-full rounded-xl border border-slate-600 px-4 py-3 text-sm font-semibold text-slate-200">
          Skip and continue
        </button>
        <p className="mt-3 text-center text-[11px] text-slate-500">You can review these permissions later in Profile → App Permissions.</p>
      </section>
    </div>
  );
}
