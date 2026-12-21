import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { initializeNativeNotifications, requestNativeNotificationPermission } from './services/nativeNotifications';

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
