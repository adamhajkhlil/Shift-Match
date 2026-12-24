import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { ApplicationSettings, AppRole, Profile, RolePermissions, UserRoleRecord } from '../types/database';
import { clearUserCache } from '../utils/offlineCache';
import { Capacitor } from '@capacitor/core';
import { notifyUnreadNativeAlerts } from '../services/nativeNotificationSync';
import { registerNativePushIfEnabled, unregisterNativePush } from '../services/fcmNotifications';
import { Browser } from '@capacitor/browser';
import { App as CapacitorApp } from '@capacitor/app';

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  roleRecord: UserRoleRecord | null;
  role: AppRole;
  permissions: RolePermissions;
  settings: ApplicationSettings | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  isOwner: boolean;
  isManagement: boolean;
  hasPermission: (key: keyof RolePermissions) => boolean;
}

const DEFAULT_PERMS: RolePermissions = {
  can_approve_registrations: false,
  can_approve_swaps: false,
  can_send_announcements: false,
  can_view_audit_logs: false,
  can_manage_config: false,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [roleRecord, setRoleRecord] = useState<UserRoleRecord | null>(null);
  const [settings, setSettings] = useState<ApplicationSettings | null>(null);

  const loadUserData = useCallback(async (userId: string) => {
    if (!supabase) return;
    const [profRes, roleRes, setRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase.from('user_roles').select('*').eq('user_id', userId).maybeSingle(),
      supabase.from('application_settings').select('*').eq('id', 1).maybeSingle(),
    ]);
    setProfile((profRes.data as Profile) || null);
    setRoleRecord((roleRes.data as UserRoleRecord) || null);
    setSettings((setRes.data as ApplicationSettings) || null);
  }, []);

  const refreshAuth = useCallback(async () => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    if (data.session?.user) {
      await loadUserData(data.session.user.id);
      void notifyUnreadNativeAlerts(data.session.user.id);
      void registerNativePushIfEnabled(data.session.user.id);
    } else {
      setProfile(null);
      setRoleRecord(null);
    }
    setLoading(false);
  }, [loadUserData]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        // Do not run Supabase queries synchronously inside onAuthStateChange;
        // it can contend with the Auth client's internal lock during refresh.
        queueMicrotask(() => {
          void loadUserData(nextSession.user.id)
            .then(() => {
              void notifyUnreadNativeAlerts(nextSession.user.id);
              void registerNativePushIfEnabled(nextSession.user.id);
            })
            .catch((error) => console.warn('Could not restore ShiftMatch profile data', error))
            .finally(() => setLoading(false));
        });
      } else {
        setProfile(null);
        setRoleRecord(null);
        setLoading(false);
      }
    });
    void refreshAuth();
    const appStateListener = Capacitor.isNativePlatform()
      ? CapacitorApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) void refreshAuth();
        })
      : null;
    // Complete the Android system-browser OAuth round trip inside the app.
    // The hosted callback forwards the one-time PKCE code using shiftmatch://.
    const urlListener = Capacitor.isNativePlatform()
      ? CapacitorApp.addListener('appUrlOpen', async ({ url }) => {
          try {
            const callbackUrl = new URL(url);
            if (callbackUrl.protocol !== 'shiftmatch:' || callbackUrl.hostname !== 'auth'
                || callbackUrl.pathname !== '/callback') return;
            const code = callbackUrl.searchParams.get('code');
            if (!code || !supabase) throw new Error('The Google sign-in callback did not include an authorization code.');
            const { error } = await supabase.auth.exchangeCodeForSession(code);
            if (error) throw error;
            await refreshAuth();
            window.location.replace('/');
          } catch (error) {
            console.error('Android OAuth deep-link completion failed', error);
          }
        })
      : null;
    return () => {
      listener.subscription.unsubscribe();
      void appStateListener?.then((handle) => handle.remove());
      void urlListener?.then((handle) => handle.remove());
    };
  }, [loadUserData, refreshAuth]);

  const signInWithGoogle = async () => {
    if (!supabase) {
      throw new Error('Supabase is not configured. Please add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
    }
    const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: nativeAndroid
          ? `https://shift-match-70f.pages.dev/auth/callback?native=true`
          : `${window.location.origin}/auth/callback`,
        skipBrowserRedirect: nativeAndroid,
      },
    });
    if (error) throw error;
    if (nativeAndroid && data.url) await Browser.open({ url: data.url });
  };

  const signOut = async () => {
    if (!supabase) return;
    if (session?.user.id) await unregisterNativePush(session.user.id);
    await supabase.auth.signOut();
    clearUserCache();
    setSession(null);
    setProfile(null);
    setRoleRecord(null);
  };

  const role: AppRole = roleRecord?.role ?? 'employee';
  const permissions: RolePermissions =
    role === 'owner'
      ? {
          can_approve_registrations: true,
          can_approve_swaps: true,
          can_send_announcements: true,
          can_view_audit_logs: true,
          can_manage_config: true,
        }
      : { ...DEFAULT_PERMS, ...(roleRecord?.permissions || {}) };

  const isOwner = role === 'owner' && profile?.status === 'approved';
  const isManagement = (role === 'owner' || role === 'supervisor') && profile?.status === 'approved';
  const hasPermission = (key: keyof RolePermissions) =>
    profile?.status === 'approved' && (role === 'owner' || Boolean(permissions[key]));

  return (
    <AuthContext.Provider
      value={{
        configured: isSupabaseConfigured,
        loading,
        session,
        user: session?.user ?? null,
        profile,
        roleRecord,
        role,
        permissions,
        settings,
        signInWithGoogle,
        signOut,
        refreshAuth,
        isOwner,
        isManagement,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
