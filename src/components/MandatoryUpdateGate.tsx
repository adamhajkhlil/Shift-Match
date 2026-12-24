import { useCallback, useEffect, useRef, useState } from 'react';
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
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installedBuild, setInstalledBuild] = useState(EMBEDDED_BUILD);
  const inFlight = useRef(false);

  const check = useCallback(async () => {
    if (!isAndroidApp() || inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setCheckError(null);
    try {
      // The APK workflow embeds its GitHub Actions run number in this value.
      // App.getInfo().build may be a package versionCode and is not a reliable
      // substitute for the embedded release number.
      const current = EMBEDDED_BUILD;
      if (!Number.isSafeInteger(current) || current <= 0) {
        throw new Error('This installation has no valid build number. Please install the latest ShiftMatch APK.');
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
      if (!response.ok) throw new Error(`The update service returned HTTP ${response.status}.`);
      const data = await response.json() as { build?: number; downloadUrl?: string };
      const latestBuild = Number(data.build);
      const downloadUrl = typeof data.downloadUrl === 'string' ? data.downloadUrl : '';
      if (!Number.isSafeInteger(latestBuild) || latestBuild <= 0 ||
          !downloadUrl.startsWith('https://github.com/adamhajkhlil/Shift-Match/releases/download/android-')) {
        throw new Error('The update service returned an invalid release record.');
      }

      setRelease(latestBuild > current ? { build: latestBuild, downloadUrl } : null);
      setCheckError(null);
    } catch (error) {
      console.error('ShiftMatch mandatory update check failed:', error);
      setRelease(null);
      setCheckError(error instanceof Error && error.name === 'AbortError'
        ? 'The update check timed out. Check your internet connection and try again.'
        : error instanceof Error ? error.message : 'Could not verify the latest ShiftMatch version. Please try again.');
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    void check();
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

  // Android access stays blocked until the version endpoint has positively
  // confirmed that this installed build is current.
  if (checking) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center text-slate-900 shadow-2xl">
        <h1 className="text-xl font-bold">Checking for ShiftMatch updates…</h1>
        <p className="mt-3 text-sm text-slate-600">Please wait while we verify that you have the required version.</p>
      </div>
    </div>;
  }

  if (checkError) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
        <div className="mb-4 inline-flex rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800">Update check required</div>
        <h1 className="text-2xl font-bold">We couldn't verify your app version</h1>
        <p className="mt-3 text-sm text-slate-600">{checkError}</p>
        <button className="btn-primary mt-6 w-full justify-center" onClick={() => void check()}>Try again</button>
        <p className="mt-3 text-xs text-slate-500">ShiftMatch will open as soon as the version check succeeds.</p>
      </div>
    </div>;
  }

  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
        <div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800">Update required</div>
        <h1 className="text-2xl font-bold">A new ShiftMatch version is available</h1>
        <p className="mt-3 text-sm text-slate-600">Installed build: {installedBuild}. Required version: {release.build}. You must install this update before using ShiftMatch.</p>
        <button className="btn-primary mt-6 w-full justify-center" onClick={install}>Download and install update</button>
        <p className="mt-3 text-xs text-slate-500">After downloading, open the APK and confirm installation. Return to ShiftMatch when installation finishes.</p>
      </div>
    </div>;
  }

  return <AndroidPermissionManager />;
}
