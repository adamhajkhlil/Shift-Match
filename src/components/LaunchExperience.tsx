import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../hooks/useAuth';

export function LaunchExperience({ children }: { children: ReactNode }) {
  const { loading, user, profile } = useAuth();
  const navigate = useNavigate();
  const hasPlayed = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (loading || !user || profile?.status !== 'approved' || hasPlayed.current) return;

    let timer: number | undefined;
    let readyListener: (() => void) | undefined;

    const playIntro = () => {
      if (hasPlayed.current) return;
      hasPlayed.current = true;
      setPlaying(true);
      timer = window.setTimeout(() => {
        setPlaying(false);
        navigate('/', { replace: true });
      }, 1420);
    };

    const ready = !Capacitor.isNativePlatform()
      || document.documentElement.dataset.shiftmatchReady === 'true';

    if (ready) {
      playIntro();
    } else {
      readyListener = playIntro;
      window.addEventListener('shiftmatch:app-ready', readyListener);
      if (document.documentElement.dataset.shiftmatchReady === 'true') playIntro();
    }

    return () => {
      if (readyListener) window.removeEventListener('shiftmatch:app-ready', readyListener);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [loading, user?.id, profile?.status, navigate]);

  return (
    <>
      <div className={playing ? 'pointer-events-none select-none opacity-0 transition-opacity duration-300' : 'transition-opacity duration-300'}>
        {children}
      </div>
      {playing && (
        <div className="sm-launch-intro" role="status" aria-label="Opening ShiftMatch">
          <div className="sm-launch-glow" />
          <div className="sm-launch-orbit sm-launch-orbit-one" />
          <div className="sm-launch-orbit sm-launch-orbit-two" />
          <div className="sm-launch-logo-wrap">
            <img src="/icons/icon-512.png" alt="" className="sm-launch-logo" />
          </div>
          <div className="sm-launch-wordmark">ShiftMatch</div>
          <div className="sm-launch-tagline">Make every shift work.</div>
          <div className="sm-launch-progress"><span /></div>
        </div>
      )}
    </>
  );
}
