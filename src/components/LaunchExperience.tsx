import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../hooks/useAuth';

const INTRO_DURATION_MS = 2420;

export function LaunchExperience({ children }: { children: ReactNode }) {
  const { loading, user, profile } = useAuth();
  const navigate = useNavigate();
  const hasPlayed = useRef(false);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    // Start on native WebView startup without waiting for auth or network checks.
    const shouldPlay = nativeAndroid || (!loading && !!user && profile?.status === 'approved');
    if (!shouldPlay || hasPlayed.current) return;

    hasPlayed.current = true;
    setPlaying(true);
    let timer = 0;
    const finishWhenReady = () => {
      // Keep the branded intro visible if the saved login session is still
      // being restored; never expose an intermediate loading screen.
      if (nativeAndroid && loadingRef.current) {
        timer = window.setTimeout(finishWhenReady, 80);
        return;
      }
      setPlaying(false);
      if (nativeAndroid) {
        document.documentElement.dataset.shiftmatchIntroFinished = 'true';
        window.dispatchEvent(new Event('shiftmatch:intro-finished'));
      }
      navigate('/', { replace: true });
    };
    timer = window.setTimeout(finishWhenReady, INTRO_DURATION_MS);

    // Do not cancel on React StrictMode's development effect replay; the
    // one-shot timer belongs to this app launch, not the effect lifecycle.
  }, [loading, user?.id, profile?.status, navigate]);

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
            <img src="/icons/icon-512.png" alt="ShiftMatch" className="sm-launch-logo" />
          </div>
          <div className="sm-launch-wordmark">ShiftMatch</div>
          <div className="sm-launch-tagline">Make every shift work.</div>
          <div className="sm-launch-progress"><span /></div>
        </div>
      )}
    </>
  );
}
