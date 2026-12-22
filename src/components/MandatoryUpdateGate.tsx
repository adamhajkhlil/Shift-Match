import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { App } from '@capacitor/app';
import { AndroidPermissionManager } from './AndroidPermissionManager';

const EMBEDDED_BUILD = Number(import.meta.env.VITE_ANDROID_BUILD_NUMBER || 0);
const LATEST_RELEASE_MANIFEST = 'https://raw.githubusercontent.com/adamhajkhlil/Shift-Match/release-manifest/latest-version.json';

type ReleaseInfo = { build: number; downloadUrl: string };
const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export function MandatoryUpdateGate() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [hasCompletedInitialCheck, setHasCompletedInitialCheck] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installedBuild, setInstalledBuild] = useState(EMBEDDED_BUILD);

  const check = useCallback(async () => {
    if (!isAndroidApp()) return;
    setChecking(true);
    setCheckError(null);
    try {
      // The embedded number is injected by the APK workflow and matches its
      // android-N release tag. Capacitor's AppInfo.build can report the package
      // versionCode as "1" on some Android builds, so it must not override this.
      let nativeBuild = 0;
      try {
        const info = await App.getInfo();
        nativeBuild = Number(info.build);
      } catch (error) {
        console.warn('Could not read native ShiftMatch build number; using embedded build.', error);
      }
      const current = Number.isSafeInteger(EMBEDDED_BUILD) && EMBEDDED_BUILD > 0
        ? EMBEDDED_BUILD
        : nativeBuild;
      if (!Number.isSafeInteger(current) || current <= 0) {
        throw new Error('The installed APK has no readable version number. Install the latest APK from the release page.');
      }
      setInstalledBuild(current);

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      let response: Response;
      try {
        response = await fetch(`${LATEST_RELEASE_MANIFEST}?v=${Date.now()}`, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeout);
      }
      if (!response.ok) throw new Error(`Update manifest returned HTTP ${response.status}.`);
      const data = await response.json() as { build?: number; downloadUrl?: string };
      const latestBuild = Number(data.build);
      const downloadUrl = typeof data.downloadUrl === 'string' ? data.downloadUrl : '';
      if (!Number.isSafeInteger(latestBuild) || latestBuild <= 0 || !downloadUrl.startsWith('https://github.com/adamhajkhlil/Shift-Match/releases/download/android-')) {
        throw new Error('The latest Android release manifest is invalid.');
      }
      if (latestBuild > current) setRelease({ build: latestBuild, downloadUrl });
      else setRelease(null);
    } catch (error) {
      const message = error instanceof Error
        ? (error.name === 'AbortError' ? 'The update check timed out. Check your internet connection and retry.' : error.message)
        : 'Unknown update-check error.';
      console.error('ShiftMatch mandatory update check failed:', error);
      setCheckError(message);
      setRelease(null);
    } finally {
      setChecking(false);
      setHasCompletedInitialCheck(true);
    }
  }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    void check();
    // Retry quietly in the background. A temporary GitHub/API outage must never
    // prevent staff from opening Messages, schedules, or emergency contact tools.
    const retryTimer = window.setInterval(() => {
      if (!disposed) void check();
    }, 5 * 60 * 1000);
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive && !disposed) void check();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else appStateListener = listener;
    }).catch((error) => console.error('Could not register update recheck listener:', error));
    return () => {
      disposed = true;
      window.clearInterval(retryTimer);
      if (appStateListener) void appStateListener.remove();
    };
  }, [check]);

  if (!isAndroidApp()) return null;

  const install = async () => {
    if (release) await Browser.open({ url: release.downloadUrl, presentationStyle: 'fullscreen' });
  };

  // Do not hold the entire app hostage while the version service responds.
  // If a newer build is confirmed, the required-update screen below still blocks access.
  if (checking) return hasCompletedInitialCheck ? <AndroidPermissionManager /> : null;
  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800">Update required</div><h1 className="text-2xl font-bold">A new ShiftMatch version is available</h1><p className="mt-3 text-sm text-slate-600">Installed build: {installedBuild}. Required version: {release.build}. You must install this update before using ShiftMatch.</p><button className="btn-primary mt-6 w-full justify-center" onClick={install}>Download and install update</button><p className="mt-3 text-xs text-slate-500">After downloading, open the APK and confirm installation. Return to ShiftMatch when installation finishes.</p></div></div>;
  }
  // A failed/blocked update endpoint is not evidence that the installed APK is unsafe
  // or obsolete. Fail open and retry in the background; only a confirmed newer build
  // is allowed to display the mandatory update lock screen.
  // Permission review runs only after the update check has finished and no mandatory update is pending.
  return <AndroidPermissionManager />;
}
