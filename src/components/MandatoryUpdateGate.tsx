import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { App } from '@capacitor/app';

const CURRENT_BUILD = Number(import.meta.env.VITE_ANDROID_BUILD_NUMBER || 0);
const LATEST_RELEASE_API = 'https://api.github.com/repos/adamhajkhlil/Shift-Match/releases/latest';
const LATEST_RELEASE_PAGE = 'https://github.com/adamhajkhlil/Shift-Match/releases/latest';

type ReleaseInfo = { build: number; downloadUrl: string; name: string };

export function MandatoryUpdateGate() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installedBuild, setInstalledBuild] = useState(CURRENT_BUILD);

  const check = useCallback(async () => {
    setChecking(true);
    setCheckError(null);
    try {
      // Android's native versionCode is the authoritative installed build number.
      let installed = CURRENT_BUILD;
      try {
        const info = await App.getInfo();
        const nativeBuild = Number(info.build);
        if (Number.isFinite(nativeBuild) && nativeBuild > 0) installed = nativeBuild;
      } catch {
        // Fall back to the build number embedded during compilation.
      }
      setInstalledBuild(installed);

      const response = await fetch(`${LATEST_RELEASE_API}?_=${Date.now()}`, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Update service returned HTTP ${response.status}.`);
      const data = await response.json();
      const match = String(data.tag_name || '').match(/^android-(\\d+)$/);
      const asset = Array.isArray(data.assets)
        ? data.assets.find((item: { name?: string }) => item.name === 'ShiftMatch.apk' || item.name === 'app-debug.apk')
        : null;
      if (!match || !asset?.browser_download_url) {
        throw new Error('The latest Android release or its APK could not be found.');
      }

      const latest = Number(match[1]);
      if (latest > installed) {
        setRelease({ build: latest, downloadUrl: asset.browser_download_url, name: String(data.name || 'ShiftMatch update') });
      } else {
        setRelease(null);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown update-check error.';
      console.error('ShiftMatch update check failed:', err);
      setCheckError(message);
      setRelease(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    void check();

    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void check();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else appStateListener = listener;
    });

    const interval = window.setInterval(() => void check(), 5 * 60 * 1000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      if (appStateListener) void appStateListener.remove();
    };
  }, [check]);

  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return null;

  const install = async () => {
    if (!release) return;
    await Browser.open({ url: release.downloadUrl, presentationStyle: 'fullscreen' });
  };

  const openLatestRelease = async () => {
    await Browser.open({ url: LATEST_RELEASE_PAGE, presentationStyle: 'fullscreen' });
  };

  if (checking && !release && !checkError) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><p className="text-sm font-semibold text-blue-700">Checking for updates</p><h1 className="mt-2 text-2xl font-bold">Verifying your ShiftMatch version</h1><p className="mt-3 text-sm text-slate-600">Please wait while we check whether a required update is available.</p></div></div>;
  }

  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800">Update required</div><h1 className="text-2xl font-bold">A new ShiftMatch version is available</h1><p className="mt-3 text-sm text-slate-600">Installed version: {installedBuild}. Required version: {release.build}. You must install the update before continuing.</p><button className="btn-primary mt-6 w-full justify-center" onClick={install}>Download and install update</button><p className="mt-3 text-xs text-slate-500">Android may ask you to allow installs from this source and confirm installation. Return to ShiftMatch after installing.</p></div></div>;
  }

  if (checkError) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800">Update check failed</div><h1 className="text-2xl font-bold">ShiftMatch can't verify this app version</h1><p className="mt-3 text-sm text-slate-600">Installed build: {installedBuild}. Automatic update verification failed: {checkError}</p><button className="btn-primary mt-6 w-full justify-center" onClick={() => void check()}>Retry update check</button><button className="mt-3 w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold" onClick={openLatestRelease}>Open latest APK release</button><p className="mt-3 text-xs text-slate-500">You cannot continue until the update check succeeds or the latest required APK is installed.</p></div></div>;
  }

  return null;
}
