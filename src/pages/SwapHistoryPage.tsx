import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchMySwaps } from '../services/matchService';
import type { SwapRequest } from '../types/database';
import { MatchBadge, SwapStatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { formatWeekRange } from '../utils/schedule';
import { PersonAvatar } from '../components/PersonAvatar';

export function SwapHistoryPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const weekFilter = params.get('week');
  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      try { const rows = await fetchMySwaps(user.id); if (active) setSwaps(rows); }
      finally { if (active) setLoading(false); }
    };
    void load();
    const channel = supabase?.channel(`swap-history:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'swap_requests', filter: `requester_id=eq.${user.id}` }, () => { void load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'swap_requests', filter: `target_id=eq.${user.id}` }, () => { void load(); })
      .subscribe();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15000);
    return () => { active = false; window.clearInterval(poll); if (channel) void supabase?.removeChannel(channel); };
  }, [user]);

  const visibleSwaps = weekFilter ? swaps.filter((swap) => swap.week_start === weekFilter) : swaps;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Swap History</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Complete record of your requested, received, and completed swaps.{weekFilter ? ` Showing week of ${formatWeekRange(weekFilter)}.` : ''}</p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading swaps…</p>
      ) : visibleSwaps.length === 0 ? (
        <EmptyState
          title="No swap requests yet"
          description="When you find a compatible colleague match, send a swap request to start the approval workflow."
          action={<Link to="/matches" className="btn-primary">Find Matches</Link>}
        />
      ) : (
        <div className="space-y-3">
          {visibleSwaps.map((s) => (
            <Link key={s.id} to={`/swaps/${s.id}`} className="card p-4 flex flex-wrap items-center justify-between gap-3 hover:border-brand-400 transition-colors">
              <div>
                <div className="flex items-center gap-2 font-semibold text-sm"><PersonAvatar name={(s.requester?.first_name || "") + " " + (s.requester?.last_name || "")} avatarUrl={s.requester?.avatar_url} /><span>{s.requester?.first_name} {s.requester?.last_name}</span><span className="text-slate-400">⇄</span><PersonAvatar name={(s.target?.first_name || "") + " " + (s.target?.last_name || "")} avatarUrl={s.target?.avatar_url} /><span>{s.target?.first_name} {s.target?.last_name}</span></div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Week of {formatWeekRange(s.week_start)} · {s.snapshot.requester_hours} ⇄ {s.snapshot.target_hours}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <MatchBadge category={s.match_category} />
                <SwapStatusBadge status={s.status} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
