import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { requireSupabase } from '../lib/supabase';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [message, setMessage] = useState('Completing sign-in…');

  useEffect(() => {
    let active = true;
    const complete = async () => {
      const callbackUrl = new URL(window.location.href);
      const code = callbackUrl.searchParams.get('code');
      const isNativeReturn = callbackUrl.searchParams.get('native') === 'true';

      // Google OAuth runs in the system browser. Forward its one-time PKCE
      // authorization code to the installed Android app, where the verifier
      // is stored in Capacitor Preferences.
      if (isNativeReturn && code && !Capacitor.isNativePlatform()) {
        window.location.replace(`shiftmatch://auth/callback?code=${encodeURIComponent(code)}`);
        return;
      }

      if (!code) {
        if (active) {
          setMessage('Sign-in callback did not include an authorization code. Please try again.');
        }
        return;
      }

      try {
        const { error } = await requireSupabase().auth.exchangeCodeForSession(code);
        if (error) throw error;
        if (active) navigate('/', { replace: true });
      } catch (error) {
        console.error('OAuth callback exchange failed', error);
        if (active) setMessage('Sign-in could not be completed. Please return to ShiftMatch and try again.');
      }
    };

    void complete();
    return () => { active = false; };
  }, [navigate]);

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="card max-w-sm w-full p-6 text-center">
        <div className="font-semibold">{message}</div>
      </div>
    </main>
  );
}
