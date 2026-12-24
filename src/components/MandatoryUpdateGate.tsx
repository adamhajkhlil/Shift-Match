import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import ApkUpdater from 'cordova-plugin-apkupdater';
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
  const [downloading, setDownloading] = useState(false);
  const [downloadReady, setDownloadReady] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [installError, setInstallError] = useState<string | null>(null);
  const [installPermissionNeeded, setInstallPermissionNeeded] = useState(false);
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

  const downloadUpdate = async () => {
    if (!release || downloading || downloadReady) return;
    setInstallError(null);
    setInstallPermissionNeeded(false);
    try {
      setDownloading(true);
      setDownloadProgress(0);
      await ApkUpdater.download(release.downloadUrl, {
        onDownloadProgress: ({ progress }: { progress: number }) => {
          setDownloadProgress(Math.max(0, Math.min(100, Math.round(progress))));
        },
      });
      setDownloadProgress(100);
      setDownloadReady(true);
    } catch (error) {
      console.error('ShiftMatch in-app APK download failed:', error);
      setInstallError(error instanceof Error ? error.message : 'The update could not be downloaded. Please try again.');
    } finally {
      setDownloading(false);
    }
  };

  const installUpdate = async () => {
    if (!downloadReady || installing) return;
    setInstallError(null);
    setInstallPermissionNeeded(false);
    try {
      const allowed = await ApkUpdater.canRequestPackageInstalls();
      if (!allowed) {
        setInstallPermissionNeeded(true);
        await ApkUpdater.openInstallSetting();
        return;
      }
      setInstalling(true);
      await ApkUpdater.install();
    } catch (error) {
      console.error('ShiftMatch native APK installation failed:', error);
      setInstallError(error instanceof Error ? error.message : 'Android could not start the installation. Please try again.');
    } finally {
      setInstalling(false);
    }
  };

  // Android access stays blocked until the version endpoint has positively
  // confirmed that this installed build is current.
  if (checking) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
        <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">Checking for ShiftMatch updates…</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Please wait while we verify that you have the required version.</p>
      </div>
    </div>;
  }

  if (checkError) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
        <div className="mb-4 inline-flex rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">Update check required</div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">We couldn't verify your app version</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{checkError}</p>
        <button className="btn-primary mt-6 w-full justify-center" onClick={() => void check()}>Try again</button>
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">ShiftMatch will open as soon as the version check succeeds.</p>
      </div>
    </div>;
  }

  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
        <div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800 dark:bg-blue-950/70 dark:text-blue-200">Update required</div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">A new ShiftMatch version is available</h1>
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Installed build: {installedBuild}. Required version: {release.build}. You must install this update before using ShiftMatch.</p>
        <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{downloadReady ? "Update downloaded" : downloading ? "Downloading ShiftMatch update" : "Ready to update"}</span>
            <span className="text-sm font-bold tabular-nums text-blue-700 dark:text-blue-300">{downloadReady ? "100%" : downloading ? downloadProgress + "%" : " "}</span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div className="h-full rounded-full bg-blue-600 transition-all duration-300" style={{ width: (downloadReady ? 100 : downloadProgress) + "%" }} />
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{downloadReady ? "The update is safely downloaded and ready to install." : downloading ? "Keep ShiftMatch open while the update downloads." : "Download the update securely without leaving this screen."}</p>
        </div>
        <button className="btn-primary mt-4 w-full justify-center" onClick={() => void (downloadReady ? installUpdate() : downloadUpdate())} disabled={downloading || installing}>
          {downloading ? "Downloading…" : installing ? "Opening installer…" : downloadReady ? "Install update" : "Download update"}
        </button>
        {installPermissionNeeded && <p className="mt-3 text-sm text-amber-700">Allow ShiftMatch to install app updates in Android settings, then return here and tap Install update.</p>}
        {installError && <p className="mt-3 text-sm text-red-600">{installError}</p>}
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{downloadReady ? "Android will ask you to confirm the installation. Your existing app and its data will be kept." : "The download runs inside ShiftMatch. Android only opens its installer after you tap Install update."}</p>
      </div>
    </div>;
  }

  return <AndroidPermissionManager />;
}
