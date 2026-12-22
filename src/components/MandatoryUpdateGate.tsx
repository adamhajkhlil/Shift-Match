import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { App } from '@capacitor/app';

const EMBEDDED_BUILD = Number(import.meta.env.VITE_ANDROID_BUILD_NUMBER || 0);
const LATEST_RELEASE_API = 'https://api.github.com/repos/adamhajkhlil/Shift-Match/releases/latest';
const LATEST_RELEASE_PAGE = 'https://github.com/adamhajkhlil/Shift-Match/releases/latest';

type ReleaseInfo = { build: number; downloadUrl: string };
const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export function MandatoryUpdateGate() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [installedBuild, setInstalledBuild] = useState(EMBEDDED_BUILD);

  const check = useCallback(async () => {
    if (!isAndroidApp()) return;
    setChecking(true);
    setCheckError(null);
    try {
      // Android versionCode is generated from the same GitHub run number as the
      // release tag. Prefer the actual installed APK metadata; use the embedded
      // value only as a fallback for older Capacitor runtimes.
      let nativeBuild = 0;
      try {
        const info = await App.getInfo();
        nativeBuild = Number(info.build);
      } catch (error) {
        console.warn('Could not read native ShiftMatch build number; using embedded build.', error);
      }
      // Fail safely: if either build source reports an older valid number,
      // use the lower value so a stale/misreported native version can never
      // hide a mandatory update.
      const validBuilds = [EMBEDDED_BUILD, nativeBuild]
        .filter((value) => Number.isSafeInteger(value) && value > 0);
      const current = validBuilds.length ? Math.min(...validBuilds) : 0;
      if (!Number.isSafeInteger(current) || current <= 0) {
        throw new Error('The installed APK has no readable version number. Install the latest APK from the release page.');
      }
      setInstalledBuild(current);

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      let response: Response;
      try {
        response = await fetch(`${LATEST_RELEASE_API}?cache=${Date.now()}`, {
          method: 'GET',
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' },
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeout);
      }
      if (!response.ok) throw new Error(`Update service returned HTTP ${response.status}.`);
      const data = await response.json();
      const match = String(data.tag_name || '').match(/^android-(\\d+)$/);
      const asset = Array.isArray(data.assets)
        ? data.assets.find((item: { name?: string; browser_download_url?: string }) =>
            item.name === 'app-debug.apk' || item.name === 'ShiftMatch.apk')
        : null;
      if (!match || !asset?.browser_download_url) {
        throw new Error('The latest Android release or its APK could not be found.');
      }
      const latestBuild = Number(match[1]);
      if (!Number.isSafeInteger(latestBuild) || latestBuild <= 0) {
        throw new Error('The latest Android release has an invalid version number.');
      }
      if (latestBuild > current) setRelease({ build: latestBuild, downloadUrl: asset.browser_download_url });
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
    }
  }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    void check();
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive && !disposed) void check();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else appStateListener = listener;
    }).catch((error) => console.error('Could not register update recheck listener:', error));
    return () => {
      disposed = true;
      if (appStateListener) void appStateListener.remove();
    };
  }, [check]);

  if (!isAndroidApp()) return null;

  const openLatestRelease = async () => {
    await Browser.open({ url: LATEST_RELEASE_PAGE, presentationStyle: 'fullscreen' });
  };
  const install = async () => {
    if (release) await Browser.open({ url: release.downloadUrl, presentationStyle: 'fullscreen' });
  };

  if (checking) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><p className="text-sm font-semibold text-blue-700">Mandatory update check</p><h1 className="mt-2 text-2xl font-bold">Verifying your ShiftMatch version</h1><p className="mt-3 text-sm text-slate-600">Please wait while ShiftMatch checks for required updates.</p></div></div>;
  }
  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800">Update required</div><h1 className="text-2xl font-bold">A new ShiftMatch version is available</h1><p className="mt-3 text-sm text-slate-600">Installed build: {installedBuild}. Required version: {release.build}. You must install this update before using ShiftMatch.</p><button className="btn-primary mt-6 w-full justify-center" onClick={install}>Download and install update</button><p className="mt-3 text-xs text-slate-500">After downloading, open the APK and confirm installation. Return to ShiftMatch when installation finishes.</p></div></div>;
  }
  if (checkError) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800">Update verification failed</div><h1 className="text-2xl font-bold">ShiftMatch cannot verify this app version</h1><p className="mt-3 text-sm text-slate-600">Installed build: {installedBuild}. {checkError}</p><button className="btn-primary mt-6 w-full justify-center" onClick={() => void check()}>Retry update check</button><button className="mt-3 w-full rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold" onClick={openLatestRelease}>Open latest APK release</button><p className="mt-3 text-xs text-slate-500">ShiftMatch stays locked until the update check succeeds or the required APK is installed.</p></div></div>;
  }
  return null;
}
