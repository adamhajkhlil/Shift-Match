import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

// Native Android WebViews can lose or clear WebView localStorage. Keep the
// Supabase refresh token in Android's persistent app preferences instead.
// Preferences uses localStorage automatically when running as a normal PWA.
const NATIVE_AUTH_STORAGE_KEY = 'shiftmatch-auth-android';
const LEGACY_AUTH_STORAGE_KEY = 'shiftmatch-auth';

const authStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (Capacitor.isNativePlatform()) {
      const nativeKey = `shiftmatch.${key}`;
      const result = await Preferences.get({ key: nativeKey });
      if (result.value !== null) return result.value;
      const legacyNative = await Preferences.get({ key: `shiftmatch.${LEGACY_AUTH_STORAGE_KEY}` });
      if (legacyNative.value !== null) {
        await Preferences.set({ key: nativeKey, value: legacyNative.value });
        await Preferences.remove({ key: `shiftmatch.${LEGACY_AUTH_STORAGE_KEY}` });
        return legacyNative.value;
      }
      const legacyValue = window.localStorage.getItem(LEGACY_AUTH_STORAGE_KEY);
      if (legacyValue !== null) {
        await Preferences.set({ key: nativeKey, value: legacyValue });
        window.localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
        return legacyValue;
      }
      return null;
    }
    return window.localStorage.getItem(key);
  },
  setItem: async (key: string, value: string): Promise<void> => {
    if (Capacitor.isNativePlatform()) {
      // Mirror to WebView storage as a fallback, while Preferences remains
      // the durable source if Android clears WebView storage.
      const writes = await Promise.allSettled([
        Preferences.set({ key: `shiftmatch.${key}`, value }),
        Promise.resolve().then(() => window.localStorage.setItem(key, value)),
      ]);
      if (writes.every((result) => result.status === 'rejected')) {
        throw new Error('Could not persist the ShiftMatch sign-in session on this device.');
      }
      return;
    }
    window.localStorage.setItem(key, value);
  },
  removeItem: async (key: string): Promise<void> => {
    if (Capacitor.isNativePlatform()) {
      await Preferences.remove({ key: `shiftmatch.${key}` });
      await Preferences.remove({ key: `shiftmatch.${LEGACY_AUTH_STORAGE_KEY}` });
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
      return;
    }
    window.localStorage.removeItem(key);
  },
};

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseAnonKey && supabaseUrl.startsWith('http')
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        flowType: 'pkce',
        autoRefreshToken: true,
        // OAuth callbacks are exchanged explicitly by AuthCallbackPage (web) or
        // the native deep-link handler (Android). Auto-detection here races
        // that exchange and can consume the PKCE code in the wrong browser store.
        detectSessionInUrl: false,
        storageKey: Capacitor.isNativePlatform() ? NATIVE_AUTH_STORAGE_KEY : LEGACY_AUTH_STORAGE_KEY,
        storage: authStorage,
      },
      realtime: {
        params: {
          eventsPerSecond: 5,
        },
      },
    })
  : null;

export function requireSupabase() {
  if (!supabase) {
    throw new Error(
      'ShiftMatch is not yet connected to Supabase. Please configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}
