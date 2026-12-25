import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../hooks/useAuth';

const INTRO_DURATION_MS = 3000;

export function LaunchExperience({ children }: { children: ReactNode }) {
  const { loading, user, profile } = useAuth();
  const navigate = useNavigate();
  const hasPlayed = useRef(false);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  // Mount the branded intro immediately on Android so it covers the update check
  // and the WebView's first render instead of exposing a loading/blank screen.
  const [playing, setPlaying] = useState(nativeAndroid);
  const [updateReady, setUpdateReady] = useState(() =>
    !(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') ||
    document.documentElement.dataset.shiftmatchReady === 'true'
  );

  useEffect(() => {
    const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    if (!nativeAndroid) document.getElementById('shiftmatch-startup-cover')?.remove();
    const onUpdateReady = () => setUpdateReady(true);
    window.addEventListener('shiftmatch:update-ready', onUpdateReady);
    if (document.documentElement.dataset.shiftmatchReady === 'true') setUpdateReady(true);
    return () => window.removeEventListener('shiftmatch:update-ready', onUpdateReady);
  }, []);

  useEffect(() => {
    const shouldPlay = nativeAndroid || (!loading && !!user && profile?.status === 'approved');
    if (!shouldPlay || hasPlayed.current) return;

    hasPlayed.current = true;
    setPlaying(true);
    const finishWhenReady = () => {
      // Keep the branded intro visible if the saved login session is still
      // being restored; never expose an intermediate loading screen.
      if (nativeAndroid && (document.documentElement.dataset.shiftmatchReady !== 'true' || loadingRef.current)) {
        window.setTimeout(finishWhenReady, 80);
        return;
      }
      setPlaying(false);
      if (nativeAndroid) {
        document.documentElement.dataset.shiftmatchIntroFinished = 'true';
        window.dispatchEvent(new Event('shiftmatch:intro-finished'));
      }
      navigate('/', { replace: true });
    };
    window.setTimeout(finishWhenReady, INTRO_DURATION_MS);

    // Do not cancel on React StrictMode's development effect replay; the
    // one-shot timer belongs to this app launch, not the effect lifecycle.
  }, [loading, user?.id, profile?.status, navigate, updateReady, nativeAndroid]);

  useEffect(() => {
    // Remove the HTML cover only after React has committed the intro overlay.
    if (playing) document.getElementById('shiftmatch-startup-cover')?.remove();
  }, [playing]);

  return (
    <>
      <div className={playing ? 'pointer-events-none select-none opacity-0' : 'transition-opacity duration-200'}>
        {children}
      </div>
      {playing && (
        <div className="sm-launch-intro" role="status" aria-label="Opening ShiftMatch">
          <div className="sm-launch-glow" />
          <div className="sm-launch-orbit sm-launch-orbit-one" />
          <div className="sm-launch-orbit sm-launch-orbit-two" />
          <div className="sm-launch-logo-wrap">
            <img src="/icons/icon-512.png?v=4" alt="ShiftMatch" className="sm-launch-logo" />
          </div>
          <div className="sm-launch-wordmark">ShiftMatch</div>
          <div className="sm-launch-tagline">Make every shift count.</div>
          <div className="sm-launch-progress"><span /></div>
        </div>
      )}
    </>
  );
}
