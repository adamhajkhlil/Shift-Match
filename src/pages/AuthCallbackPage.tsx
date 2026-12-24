import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { requireSupabase } from '../lib/supabase';

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [message, setMessage] = useState('Completing sign-in…');

  useEffect(() => {
    let active = true;
    let timeoutId: number | undefined;
    const complete = async () => {
      const callbackUrl = new URL(window.location.href);
      const code = callbackUrl.searchParams.get('code');
      const oauthError = callbackUrl.searchParams.get('error_description') || callbackUrl.searchParams.get('error');
      const isNativeReturn = callbackUrl.searchParams.get('native') === 'true';

      if (oauthError) {
        if (active) setMessage('Google sign-in was not completed. Please return to ShiftMatch and try again.');
        console.error('OAuth provider returned an error', oauthError);
        return;
      }

      // The native Android OAuth flow must return its PKCE code to the app,
      // because the verifier is stored in the app's Capacitor storage.
      if (isNativeReturn && code && !Capacitor.isNativePlatform()) {
        window.location.replace(`shiftmatch://auth/callback?code=${encodeURIComponent(code)}`);
        return;
      }

      const supabase = requireSupabase();
      if (!code) {
        const { data, error } = await supabase.auth.getSession();
        if (!error && data.session) {
          if (active) navigate('/', { replace: true });
          return;
        }
        if (active) setMessage('The sign-in response was incomplete. Please go back and try Google sign-in again.');
        return;
      }

      try {
        const exchange = supabase.auth.exchangeCodeForSession(code);
        const result = await Promise.race([
          exchange,
          new Promise<never>((_, reject) => {
            timeoutId = window.setTimeout(
              () => reject(new Error('Google sign-in timed out while connecting to ShiftMatch.')),
              20000,
            );
          }),
        ]);
        if (result.error) throw result.error;
        if (active) navigate('/', { replace: true });
      } catch (error) {
        console.error('OAuth callback exchange failed', error);
        if (active) {
          setMessage('Sign-in could not be completed. Check your internet connection, then return to ShiftMatch and try again.');
        }
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      }
    };

    void complete().catch((error) => {
      console.error('Unexpected OAuth callback error', error);
      if (active) setMessage('Something interrupted sign-in. Please return to ShiftMatch and try again.');
    });
    return () => {
      active = false;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [navigate]);

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="card max-w-sm w-full p-6 text-center">
        <div className="font-semibold">{message}</div>
      </div>
    </main>
  );
}
