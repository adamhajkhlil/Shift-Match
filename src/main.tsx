import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { initializeNativeNotifications, requestNativeNotificationPermission } from './services/nativeNotifications';
import { App as CapacitorApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { supabase } from './lib/supabase';
import { notifyUnreadNativeAlerts } from './services/nativeNotificationSync';
import { registerNativePushIfEnabled } from './services/fcmNotifications';

// Receive the OAuth code forwarded from the browser. Handle both a warm app
// (appUrlOpen) and a cold app launch (getLaunchUrl), because Android may kill
// the WebView while Chrome is completing Google sign-in.
if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
  let handledOAuthCode: string | null = null;

  const handleOAuthCallback = async (url: string) => {
    try {
      const callback = new URL(url);
      const code = callback.searchParams.get('code');
      const authError = callback.searchParams.get('error_description') || callback.searchParams.get('error');
      if (callback.protocol !== 'shiftmatch:' || callback.hostname !== 'auth') return;
      if (authError) throw new Error(authError);
      if (!code || !supabase || handledOAuthCode === code) return;
      handledOAuthCode = code;

      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) throw error;
      if (!data.session) throw new Error('Google returned a code but no session was created.');

      // Confirm that the refresh token is readable from persistent storage
      // before closing the browser and returning to the app.
      const { data: restored, error: restoreError } = await supabase.auth.getSession();
      if (restoreError || !restored.session) throw restoreError || new Error('Session was not persisted.');
      void notifyUnreadNativeAlerts(data.session.user.id);
      await Browser.close().catch(() => undefined);
      window.location.replace('/');
    } catch (error) {
      console.error('Android sign-in callback failed', error);
      window.dispatchEvent(new CustomEvent('shiftmatch:auth-error', {
        detail: error instanceof Error ? error.message : 'Google sign-in could not be completed. Please try again.',
      }));
    }
  };

  if (supabase) {
    supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) window.setTimeout(() => void registerNativePushIfEnabled(session.user.id), 0);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user) void registerNativePushIfEnabled(data.session.user.id);
    });
  }

  void CapacitorApp.addListener('appUrlOpen', ({ url }) => handleOAuthCallback(url));
  void CapacitorApp.getLaunchUrl().then((launch) => {
    if (launch?.url) return handleOAuthCallback(launch.url);
  }).catch((error) => console.warn('Could not read Android launch URL', error));

  void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive && supabase) {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user) void notifyUnreadNativeAlerts(data.session.user.id);
      });
    }
  });

  void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const url = event.notification.extra?.url;
    if (typeof url === 'string' && url.startsWith('/')) window.location.assign(url);
  });
}

// Android asks for notification permission on first launch; channel setup is native-only.
void initializeNativeNotifications().then(() => requestNativeNotificationPermission());

// Register Service Worker for PWA offline shell, updates, and Web Push
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              window.dispatchEvent(new CustomEvent('shiftmatch:sw-update', { detail: registration }));
            }
          });
        });
      })
      .catch(() => {
        // Service worker registration failed silently; app continues online
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
