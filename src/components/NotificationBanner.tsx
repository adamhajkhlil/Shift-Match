import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../hooks/useAuth';

type BannerNotice = { id: string; title: string; body: string; action_url?: string };

export function NotificationBanner() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<BannerNotice | null>(null);

  useEffect(() => {
    const show = (next: BannerNotice) => setNotice(next);
    const onTest = (event: Event) => {
      const detail = (event as CustomEvent<BannerNotice>).detail;
      if (detail) show(detail);
    };
    window.addEventListener('shiftmatch:test-banner', onTest);
    return () => window.removeEventListener('shiftmatch:test-banner', onTest);
  }, []);

  useEffect(() => {
    if (!user || !supabase) return;
    const mode = profile?.notification_preferences?.delivery_mode || (profile?.notification_preferences?.push_enabled ? 'both' : 'banner');
    if (mode !== 'banner' && mode !== 'both') return;

    const channel = supabase
      .channel(`in-app-banners:${user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` },
        (payload) => {
          const row = payload.new as {
            id?: string; title?: string; body?: string; action_url?: string;
          };
          if (!row.id || !row.title) return;
          const type = (payload.new as { type?: string }).type || '';
          const preferences = profile?.notification_preferences;
          const category = ['great_match', 'good_match'].includes(type) ? 'match_alerts'
            : type.startsWith('swap_') ? 'swap_alerts'
            : type === 'announcement' ? 'announcement_alerts'
            : type === 'feed_post' ? 'feed_alerts'
            : ['reaction', 'feed_reaction'].includes(type) ? 'reaction_alerts'
            : ['private_message', 'group_message'].includes(type) ? 'message_alerts'
            : null;
          if (category && preferences?.[category as keyof typeof preferences] === false) return;
          setNotice({
            id: row.id,
            title: row.title,
            body: row.body || 'You have a new update.',
            action_url: row.action_url || '/notifications',
          });
        }
      )
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [user, profile?.notification_preferences]);

  if (!notice) return null;

  return (
    <div role="status" aria-live="polite" className="fixed top-16 inset-x-3 z-[60] mx-auto max-w-lg rounded-xl border border-brand-300 bg-white p-4 shadow-xl dark:border-brand-700 dark:bg-slate-900">
      <div className="flex items-start gap-3">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          onClick={() => {
            const url = notice.action_url || '/notifications';
            setNotice(null);
            navigate(url);
          }}
        >
          <p className="text-sm font-bold text-slate-900 dark:text-white">{notice.title}</p>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{notice.body}</p>
          <span className="mt-2 inline-block text-xs font-semibold text-brand-600 dark:text-brand-400">Open alert</span>
        </button>
        <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notification banner" className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">✕</button>
      </div>
    </div>
  );
}
