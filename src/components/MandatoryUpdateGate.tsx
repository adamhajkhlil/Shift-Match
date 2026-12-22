import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { App } from '@capacitor/app';

const CURRENT_BUILD = Number(import.meta.env.VITE_ANDROID_BUILD_NUMBER || 0);
const LATEST_RELEASE_API = 'https://api.github.com/repos/adamhajkhlil/Shift-Match/releases/latest';

type ReleaseInfo = { build: number; downloadUrl: string; name: string };

export function MandatoryUpdateGate() {
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');

  const check = async () => {
    setChecking(true);
    setError('');
    try {
      // Keep this as a simple cross-origin GET. Custom request headers trigger a
      // CORS preflight in Android WebView, which can fail as "Failed to fetch".
      const response = await fetch(`${LATEST_RELEASE_API}?_=${Date.now()}`, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Update service returned HTTP ${response.status}. Please check your connection and retry.`);
      const data = await response.json();
      const match = String(data.tag_name || '').match(/^android-(\d+)$/);
      const asset = Array.isArray(data.assets)
        ? data.assets.find((item: { name?: string }) => item.name === 'ShiftMatch.apk' || item.name === 'app-debug.apk')
        : null;
      if (!match || !asset?.browser_download_url) {
        throw new Error('The latest Android update is not available yet. Please try again shortly.');
      }
      const latest = Number(match[1]);
      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && latest > CURRENT_BUILD) {
        setRelease({ build: latest, downloadUrl: asset.browser_download_url, name: String(data.name || 'ShiftMatch update') });
      } else {
        setRelease(null);
      }
    } catch (err) {
      setError(err instanceof Error ? (err.message === 'Failed to fetch' ? 'Could not reach the update service. Check your internet connection, then retry.' : err.message) : 'Update check failed.');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    void check();

    // Re-check whenever Android brings ShiftMatch back to the foreground.
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void check();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else appStateListener = listener;
    });

    // Also catch a release published while the app remains open.
    const interval = window.setInterval(() => void check(), 5 * 60 * 1000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      if (appStateListener) void appStateListener.remove();
    };
  }, []);

  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return null;

  const install = async () => {
    if (!release) return;
    await Browser.open({ url: release.downloadUrl, presentationStyle: 'fullscreen' });
  };

  if (checking) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 text-white"><div className="text-center p-8"><div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-white/30 border-t-white" /><h1 className="text-xl font-bold">Checking for updates</h1><p className="mt-2 text-sm text-slate-300">Please wait while ShiftMatch verifies this version.</p></div></div>;
  }

  if (release) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><div className="mb-4 inline-flex rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-800">Update required</div><h1 className="text-2xl font-bold">A new ShiftMatch version is available</h1><p className="mt-3 text-sm text-slate-600">You must install version {release.build} before continuing. This update includes the latest fixes and features.</p><button className="btn-primary mt-6 w-full justify-center" onClick={install}>Download and install update</button><p className="mt-3 text-xs text-slate-500">Android may ask you to allow installs from this source and confirm installation. Return to ShiftMatch after installing.</p></div></div>;
  }

  if (error) {
    return <div className="fixed inset-0 z-[10000] grid place-items-center bg-slate-950 p-6 text-white"><div className="w-full max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-2xl"><h1 className="text-xl font-bold">Update check required</h1><p className="mt-3 text-sm text-slate-600">{error}</p><button className="btn-primary mt-6 w-full justify-center" onClick={check}>Retry</button></div></div>;
  }
  return null;
}
