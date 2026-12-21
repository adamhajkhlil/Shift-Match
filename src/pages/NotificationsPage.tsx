import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import { fetchNotifications, markAllNotificationsRead, markNotificationRead } from '../services/messageService';
import type { NotificationItem } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { EmptyState } from '../components/EmptyState';

const isAlertItem = (n: NotificationItem) =>
  n.type !== 'private_message' && n.type !== 'group_message';

export function NotificationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const all = await fetchNotifications(user.id);
      const alerts = all.filter(isAlertItem);
      // Opening the Alerts screen means these alerts have been seen.
      if (alerts.some((item) => !item.is_read)) {
        await markAllNotificationsRead(user.id);
        setItems(alerts.map((item) => ({ ...item, is_read: true })));
        window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
      } else {
        setItems(alerts);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    if (!user || !supabase) return;
    const ch = supabase
      .channel(`notif:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => {
          void load();
          window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
        }
      )
      .subscribe();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 15000);
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      supabase?.removeChannel(ch);
    };
  }, [user]);

  const handleOpen = async (n: NotificationItem) => {
    if (!n.is_read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      await markNotificationRead(n.id);
      window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
    }
    navigate(n.action_url || '/');
  };

  const handleMarkAll = async () => {
    if (!user) return;
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
    await markAllNotificationsRead(user.id);
    window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Alerts</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Matches, swap requests, join requests, and announcements.</p>
        </div>
        {items.some((n) => !n.is_read) && (
          <button onClick={handleMarkAll} className="btn-secondary text-xs">Mark all read</button>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading alerts…</p>
      ) : items.length === 0 ? (
        <EmptyState title="All caught up" description="You have no alerts right now." />
      ) : (
        <div className="space-y-2">
          {items.map((n) => (
            <button
              key={n.id}
              onClick={() => void handleOpen(n)}
              className={`w-full text-left card p-4 transition-colors ${
                n.is_read ? 'opacity-75' : 'border-brand-300 dark:border-brand-700 bg-brand-50/40 dark:bg-brand-950/20'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold text-sm">{n.title}</div>
                <span className="text-[11px] text-slate-400 shrink-0">{formatTimestampLocal(n.created_at)}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{n.body}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
