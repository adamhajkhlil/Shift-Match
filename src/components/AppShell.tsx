import { useCallback, useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { supabase } from '../lib/supabase';
import { OfflineBanner } from './OfflineBanner';
import { NotificationBanner } from './NotificationBanner';
import { notifyNativeAlert } from '../services/nativeNotificationSync';
import { BellIcon, CalendarIcon, ChatIcon, FeedIcon, HomeIcon, MoonIcon, ShieldIcon, SunIcon, UserIcon } from './Icons';
import { WeeklyContractControl } from './WeeklyContractControl';

export function AppShell({ children }: { children: ReactNode }) {
  const { user, isManagement, profile } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const tabTouchStart = useRef<{ x: number; y: number } | null>(null);
  const previousTabIndex = useRef<number>(-1);
  const [tabSwipeDirection, setTabSwipeDirection] = useState<'left' | 'right'>('left');
  const [swUpdate, setSwUpdate] = useState<ServiceWorkerRegistration | null>(null);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [language, setLanguage] = useState<'en' | 'fr' | 'ar'>(() => {
    const saved = localStorage.getItem('shiftmatch-language');
    return saved === 'fr' || saved === 'ar' ? saved : 'en';
  });

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [language]);

  useEffect(() => {
    const updateLanguage = () => {
      const saved = localStorage.getItem('shiftmatch-language');
      setLanguage(saved === 'fr' || saved === 'ar' ? saved : 'en');
    };
    window.addEventListener('shiftmatch:language-change', updateLanguage);
    return () => window.removeEventListener('shiftmatch:language-change', updateLanguage);
  }, []);

  const loadBadges = useCallback(async () => {
    if (!user || !supabase) return;
    try {
      const [alertsRes, memRes] = await Promise.all([
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)
          .eq('is_read', false)
          .not('type', 'in', '(private_message,group_message)'),
        supabase
          .from('conversation_members')
          .select('conversation_id, last_read_at')
          .eq('user_id', user.id),
      ]);

      setUnreadAlerts(alertsRes.count || 0);

      const memberships = memRes.data || [];
      if (memberships.length === 0) {
        setUnreadMessages(0);
      } else {
        const counts = await Promise.all(
          memberships.map(async (m) => {
            const lastRead = m.last_read_at || '1970-01-01T00:00:00Z';
            const { count } = await supabase!
              .from('messages')
              .select('id', { count: 'exact', head: true })
              .eq('conversation_id', m.conversation_id)
              .neq('sender_id', user.id)
              .gt('created_at', lastRead);
            return count || 0;
          })
        );
        setUnreadMessages(counts.reduce((sum, n) => sum + n, 0));
      }
    } catch {
      // ignore transient network errors
    }
  }, [user]);

  useEffect(() => {
    void loadBadges();
  }, [loadBadges, location.pathname]);

  useEffect(() => {
    const onRefresh = () => {
      void loadBadges();
    };
    window.addEventListener('shiftmatch:badges-refresh', onRefresh);
    return () => window.removeEventListener('shiftmatch:badges-refresh', onRefresh);
  }, [loadBadges]);

  useEffect(() => {
    if (!user || !supabase) return;
    const refresh = () => { if (document.visibilityState === 'visible') void loadBadges(); };
    const ch = supabase
      .channel(`badges:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, refresh)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members', filter: `user_id=eq.${user.id}` }, refresh)
      .subscribe();
    // Realtime is best-effort on mobile browsers. Poll as a fallback and refresh
    // whenever the app returns to the foreground (especially after iOS suspends it).
    const poll = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      supabase?.removeChannel(ch);
    };
  }, [user, loadBadges]);

  // Surface new alerts as system notifications while open. Unread alerts missed
  // while closed are replayed once on auth/session restore.
  useEffect(() => {
    if (!user || !supabase) return;
    const mode = profile?.notification_preferences?.delivery_mode || (profile?.notification_preferences?.push_enabled ? 'both' : 'banner');
    if (mode !== 'push' && mode !== 'both') return;
    const channel = supabase
      .channel(`native-alerts:${user.id}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}`,
      }, (payload) => {
        const row = payload.new as { id?: string; type?: string; title?: string; body?: string; action_url?: string };
        if (!row.id || !row.title) return;
        const type = row.type || '';
        const preferences = profile?.notification_preferences;
        const category = ['great_match', 'good_match'].includes(type) ? 'match_alerts'
          : ['private_message', 'group_message'].includes(type) ? 'message_alerts'
          : type.startsWith('swap_') ? 'swap_alerts'
          : type === 'announcement' ? 'announcement_alerts'
          : type === 'feed_post' ? 'feed_alerts'
          : type === 'feed_reaction' || type === 'reaction' ? 'reaction_alerts'
          : type === 'incoming_call' ? 'call_alerts'
          : null;
        if (category && preferences?.[category as keyof typeof preferences] === false) return;
        void notifyNativeAlert({ id: row.id, title: row.title, body: row.body || 'You have a new update.', actionUrl: row.action_url });
      })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [user, profile?.notification_preferences]);

  useEffect(() => {
    const handler = (e: Event) => {
      setSwUpdate((e as CustomEvent<ServiceWorkerRegistration>).detail);
    };
    window.addEventListener('shiftmatch:sw-update', handler);
    return () => window.removeEventListener('shiftmatch:sw-update', handler);
  }, []);

  const applyUpdate = () => {
    if (swUpdate?.waiting) {
      swUpdate.waiting.postMessage({ type: 'SKIP_WAITING' });
      window.location.reload();
    }
  };

  const labels = language === 'fr'
    ? { home: 'Accueil', feed: 'Fil', schedule: 'Mon planning', offers: 'Échange', messages: 'Messages', alerts: 'Alertes', profile: 'Profil', management: 'Gestion' }
    : language === 'ar'
    ? { home: 'الرئيسية', feed: 'المنشورات', schedule: 'جدولي', offers: 'التبديل', messages: 'الرسائل', alerts: 'التنبيهات', profile: 'الملف الشخصي', management: 'الإدارة' }
    : { home: 'Home', feed: 'Feed', schedule: 'My Schedule', offers: 'Swap', messages: 'Messages', alerts: 'Alerts', profile: 'Profile', management: 'Management' };

  const navItems = [
    { to: '/', label: labels.home, icon: HomeIcon, badge: 0 },
    { to: '/feed', label: labels.feed, icon: FeedIcon, badge: 0 },
    { to: '/schedule', label: labels.schedule, icon: CalendarIcon, badge: 0 },
    { to: '/offers', label: labels.offers, icon: CalendarIcon, badge: 0 },
    { to: '/messages', label: labels.messages, icon: ChatIcon, badge: unreadMessages },
    { to: '/notifications', label: labels.alerts, icon: BellIcon, badge: unreadAlerts },
    { to: '/profile', label: labels.profile, icon: UserIcon, badge: 0 },
  ];
  const swipeTabs = navItems.map((item) => item.to);
  const currentTabIndex = swipeTabs.findIndex((path) => path === '/' ? location.pathname === '/' : location.pathname === path || location.pathname.startsWith(`${path}/`));
  useEffect(() => {
    if (currentTabIndex >= 0 && previousTabIndex.current >= 0 && currentTabIndex !== previousTabIndex.current) {
      setTabSwipeDirection(currentTabIndex > previousTabIndex.current ? 'left' : 'right');
    }
    previousTabIndex.current = currentTabIndex;
  }, [currentTabIndex, location.pathname]);

  const handleTabSwipeStart = (event: TouchEvent<HTMLElement>) => {
    const touch = event.changedTouches[0];
    if (touch) tabTouchStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const handleTabSwipeEnd = (event: TouchEvent<HTMLElement>) => {
    const start = tabTouchStart.current;
    tabTouchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch || currentTabIndex < 0) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 85 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
    const nextIndex = currentTabIndex + (dx < 0 ? 1 : -1);
    if (nextIndex >= 0 && nextIndex < swipeTabs.length) {
      event.preventDefault();
      setTabSwipeDirection(dx < 0 ? 'left' : 'right');
      navigate(swipeTabs[nextIndex]);
    }
  };

  const renderBadge = (count: number) =>
    count > 0 ? (
      <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold leading-4 text-center shadow">
        {count > 99 ? '99+' : count}
      </span>
    ) : null;

  return (
    <div onTouchStart={handleTabSwipeStart} onTouchEnd={handleTabSwipeEnd} onTouchCancel={() => { tabTouchStart.current = null; }} className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950 touch-pan-y">
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 dark:border-slate-800">
          <Link to="/" className="flex items-center gap-2.5">
            <img src="/icons/icon-192.png?v=2" alt="ShiftMatch" className="w-8 h-8 rounded-lg" />
            <span className="font-bold text-lg tracking-tight text-slate-900 dark:text-white">ShiftMatch</span>
          </Link>
          <button
            onClick={toggleTheme}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Toggle dark mode"
          >
            {theme === 'dark' ? <SunIcon className="w-4 h-4" /> : <MoonIcon className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map(({ to, label, icon: Icon, badge }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`
              }
            >
              <span className="flex items-center gap-3">
                <Icon className="w-5 h-5" />
                {label}
              </span>
              {badge > 0 && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold leading-5 text-center">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </NavLink>
          ))}

          {isManagement && (
            <NavLink
              to="/management"
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors mt-3 border-t border-slate-200 dark:border-slate-800 pt-3 ${
                  isActive
                    ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`
              }
            >
              <ShieldIcon className="w-5 h-5" />
              {labels.management}
            </NavLink>
          )}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          Signed in as <span className="font-semibold text-slate-700 dark:text-slate-300">{profile?.first_name}</span>
        </div>
      </aside>

      <div className="flex-1 md:pl-64 flex flex-col min-h-screen">
        <header className="md:hidden sticky top-0 z-30 flex items-center justify-between h-14 px-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
          <Link to="/" className="flex items-center gap-2">
            <img src="/icons/icon-192.png?v=2" alt="ShiftMatch" className="w-7 h-7 rounded-lg" />
            <span className="font-bold text-base tracking-tight">ShiftMatch</span>
          </Link>
          <div className="flex items-center gap-1">
            <Link to="/install" className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-900/30">Install</Link>
            {isManagement && (
              <Link
                to="/management"
                className="p-2 rounded-lg text-brand-600 dark:text-brand-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Management Dashboard"
              >
                <ShieldIcon className="w-5 h-5" />
              </Link>
            )}
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle dark mode"
            >
              {theme === 'dark' ? <SunIcon className="w-5 h-5" /> : <MoonIcon className="w-5 h-5" />}
            </button>
          </div>
        </header>

        <OfflineBanner />
        <NotificationBanner />

        {swUpdate && (
          <div className="bg-brand-600 text-white px-4 py-2 text-xs flex items-center justify-between">
            <span>A new version of ShiftMatch is ready.</span>
            <button onClick={applyUpdate} className="font-bold underline">
              Update now
            </button>
          </div>
        )}

        <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-5 pb-24 md:pb-8">
          {(location.pathname === '/schedule' || location.pathname.startsWith('/schedule/')) && <WeeklyContractControl />}
          <div key={location.pathname} className={`tab-page-transition tab-page-${tabSwipeDirection}`}>
            {children}
          </div>
        </main>

        <nav
          aria-label="Main navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-0.5 pb-[env(safe-area-inset-bottom)]"
        >
          {/* Seven destinations: Home, Feed, Schedule, Swap, Messages, Alerts, Profile. */}
          <div className="grid grid-cols-7 h-[68px] w-full">
            {navItems.map(({ to, label, icon: Icon, badge }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `min-w-0 flex flex-col items-center justify-center gap-1 px-0.5 text-center text-[9px] leading-tight font-medium whitespace-normal break-words ${
                    isActive
                      ? 'text-brand-600 dark:text-brand-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                <span className="relative inline-flex shrink-0">
                  <Icon className="w-5 h-5" />
                  {renderBadge(badge)}
                </span>
                <span className="block w-full min-w-0">{label === 'My Schedule' ? 'Schedule' : label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
