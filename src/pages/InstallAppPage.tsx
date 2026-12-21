import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const ANDROID_BUILD_URL = 'https://github.com/adamhajkhlil/Shift-Match/actions/workflows/mobile-build.yml';

export function InstallAppPage() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    setIsInstalled(window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installAndroidWebApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <Link to="/" className="text-sm font-medium text-brand-600 hover:underline">← Back to ShiftMatch</Link>
        <h1 className="mt-3 text-2xl font-bold text-slate-900 dark:text-white">Install ShiftMatch</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Install the app on your phone, or add the web app to your Home Screen. Your account and data stay the same.</p>
      </div>

      <section className="card p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Android app (APK)</h2>
          <span className="text-xs rounded-full bg-slate-100 text-slate-700 px-2.5 py-1 font-semibold">Latest build</span>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400">Open the Android build workflow below while signed in to GitHub. Choose the latest successful run, then download its <strong>ShiftMatch-Android-APK</strong> artifact and extract the ZIP to get app-debug.apk.</p>
        <a className="btn-primary w-full sm:w-auto" href={ANDROID_BUILD_URL} target="_blank" rel="noreferrer">Open Android APK builds</a>
        <ol className="list-decimal pl-5 text-sm text-slate-600 dark:text-slate-400 space-y-1">
          <li>On the build page, scroll to <strong>Artifacts</strong> and download <strong>ShiftMatch-Android-APK</strong>.</li>
          <li>Open the ZIP and tap <strong>app-debug.apk</strong>.</li>
          <li>If Android asks, allow your browser or Files app to install unknown apps, then tap Install.</li>
        </ol>
        <p className="text-xs text-slate-500">GitHub may require you to sign in to download workflow artifacts. Only download an artifact from a successful run.</p>
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-lg font-semibold">Add ShiftMatch to Android Home Screen</h2>
        {installPrompt && <button className="btn-primary" onClick={installAndroidWebApp}>Install ShiftMatch</button>}
        {isInstalled && <p className="text-sm text-green-700 dark:text-green-400">ShiftMatch is already installed on this device.</p>}
        <ol className="list-decimal pl-5 text-sm text-slate-600 dark:text-slate-400 space-y-1">
          <li>Open this website in Chrome.</li>
          <li>Tap the three-dot menu (⋮).</li>
          <li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.</li>
        </ol>
      </section>

      <section className="card p-5 space-y-3">
        <h2 className="text-lg font-semibold">Add ShiftMatch to iPhone Home Screen</h2>
        <ol className="list-decimal pl-5 text-sm text-slate-600 dark:text-slate-400 space-y-1">
          <li>Open this website in <strong>Safari</strong> (not an in-app browser).</li>
          <li>Tap the Share button.</li>
          <li>Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
          <li>Launch ShiftMatch using the new Home Screen icon.</li>
        </ol>
        <p className="text-xs text-slate-500">This installs the web app (PWA), not a separately signed native iPhone app. A native iOS app requires Apple signing and provisioning before it can be installed privately.</p>
      </section>
    </div>
  );
}

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};
