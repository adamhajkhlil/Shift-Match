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

// Receive the OAuth code forwarded from the system browser and exchange it
// inside the app, where the PKCE verifier and persistent session are stored.
if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
  void CapacitorApp.addListener('appUrlOpen', async ({ url }) => {
    try {
      const callback = new URL(url);
      const code = callback.searchParams.get('code');
      if (callback.protocol === 'shiftmatch:' && callback.hostname === 'auth' && code && supabase) {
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
      }
    } catch (error) {
      console.error('Android sign-in callback failed', error);
      window.dispatchEvent(new CustomEvent('shiftmatch:auth-error', { detail: 'Google sign-in could not be completed. Please try again.' }));
    }
  });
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
