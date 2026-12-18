import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { OfflineBanner } from './OfflineBanner';
import { BellIcon, CalendarIcon, ChatIcon, HomeIcon, MatchIcon, MoonIcon, ShieldIcon, SunIcon, UserIcon } from './Icons';

export function AppShell({ children }: { children: ReactNode }) {
  const { isManagement, profile } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [swUpdate, setSwUpdate] = useState<ServiceWorkerRegistration | null>(null);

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

  const navItems = [
    { to: '/', label: 'Home', icon: HomeIcon },
    { to: '/schedule', label: 'My Schedule', icon: CalendarIcon },
    { to: '/matches', label: 'Matches', icon: MatchIcon },
    { to: '/messages', label: 'Messages', icon: ChatIcon },
    { to: '/notifications', label: 'Alerts', icon: BellIcon },
    { to: '/profile', label: 'Profile', icon: UserIcon },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 dark:border-slate-800">
          <Link to="/" className="flex items-center gap-2.5">
            <img src="/icons/icon-192.svg" alt="ShiftMatch" className="w-8 h-8 rounded-lg" />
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
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`
              }
            >
              <Icon className="w-5 h-5" />
              {label}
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
              Management
            </NavLink>
          )}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          Signed in as <span className="font-semibold text-slate-700 dark:text-slate-300">{profile?.first_name}</span>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col min-h-screen">
        {/* Mobile Top Bar */}
        <header className="md:hidden sticky top-0 z-30 flex items-center justify-between h-14 px-4 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
          <Link to="/" className="flex items-center gap-2">
            <img src="/icons/icon-192.svg" alt="ShiftMatch" className="w-7 h-7 rounded-lg" />
            <span className="font-bold text-base tracking-tight">ShiftMatch</span>
          </Link>
          <div className="flex items-center gap-1">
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

        {swUpdate && (
          <div className="bg-brand-600 text-white px-4 py-2 text-xs flex items-center justify-between">
            <span>A new version of ShiftMatch is ready.</span>
            <button onClick={applyUpdate} className="font-bold underline">
              Update now
            </button>
          </div>
        )}

        <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-5 pb-24 md:pb-8">
          {children}
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-1 pb-[env(safe-area-inset-bottom)]">
          <div className="grid grid-cols-6 h-16">
            {navItems.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                    isActive
                      ? 'text-brand-600 dark:text-brand-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                <Icon className="w-5 h-5" />
                <span>{label === 'My Schedule' ? 'Schedule' : label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
