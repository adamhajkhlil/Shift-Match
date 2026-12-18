import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import { fetchNotifications, markAllNotificationsRead, markNotificationRead } from '../services/messageService';
import type { NotificationItem } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { EmptyState } from '../components/EmptyState';

interface GroupedNotification {
  key: string;
  items: NotificationItem[];
  latest: NotificationItem;
  unreadCount: number;
}

export function NotificationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      setItems(await fetchNotifications(user.id));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    if (!user || !supabase) return;
    const ch = supabase
      .channel(`notif:${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        () => load()
      )
      .subscribe();
    return () => {
      supabase?.removeChannel(ch);
    };
  }, [user]);

  const grouped = useMemo<GroupedNotification[]>(() => {
    const map = new Map<string, NotificationItem[]>();
    for (const n of items) {
      const isMsg = n.type === 'private_message' || n.type === 'group_message';
      const key = isMsg ? `msg:${n.action_url}:${n.title}` : `single:${n.id}`;
      const list = map.get(key) || [];
      list.push(n);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .map(([key, list]) => {
        const sorted = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at));
        return {
          key,
          items: sorted,
          latest: sorted[0],
          unreadCount: sorted.filter((x) => !x.is_read).length,
        };
      })
      .sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
  }, [items]);

  const handleOpen = async (group: GroupedNotification) => {
    const unread = group.items.filter((x) => !x.is_read);
    if (unread.length > 0) {
      await Promise.all(unread.map((x) => markNotificationRead(x.id)));
      const unreadIds = new Set(unread.map((x) => x.id));
      setItems((prev) => prev.map((x) => (unreadIds.has(x.id) ? { ...x, is_read: true } : x)));
      window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
    }
    navigate(group.latest.action_url || '/');
  };

  const handleMarkAll = async () => {
    if (!user) return;
    await markAllNotificationsRead(user.id);
    setItems((prev) => prev.map((x) => ({ ...x, is_read: true })));
    window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Notifications</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Matches, messages, swaps, and join requests.</p>
        </div>
        {items.some((n) => !n.is_read) && (
          <button onClick={handleMarkAll} className="btn-secondary text-xs">Mark all read</button>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading alerts…</p>
      ) : grouped.length === 0 ? (
        <EmptyState title="All caught up" description="You have no notifications yet." />
      ) : (
        <div className="space-y-2">
          {grouped.map((g) => (
            <button
              key={g.key}
              onClick={() => handleOpen(g)}
              className={`w-full text-left card p-4 transition-colors ${
                g.unreadCount === 0
                  ? 'opacity-70'
                  : 'border-brand-300 dark:border-brand-700 bg-brand-50/40 dark:bg-brand-950/20'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold text-sm">{g.latest.title}</span>
                <span className="text-[11px] text-slate-400 shrink-0">{formatTimestampLocal(g.latest.created_at)}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{g.latest.body}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
