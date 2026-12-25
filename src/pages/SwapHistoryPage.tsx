import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchCompletedSwaps, fetchMySwaps } from '../services/matchService';
import type { SwapRequest } from '../types/database';
import { MatchBadge, SwapStatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { formatWeekRange } from '../utils/schedule';
import { PersonAvatar } from '../components/PersonAvatar';

export function SwapHistoryPage({ embedded = false, initialView }: { embedded?: boolean; initialView?: 'mine' | 'completed' }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [view, setView] = useState<'mine' | 'completed'>(initialView || (params.get('view') === 'completed' ? 'completed' : 'mine'));
  const weekFilter = params.get('week');
  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [completedSwaps, setCompletedSwaps] = useState<SwapRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      try {
        const [rows, completedRows] = await Promise.all([fetchMySwaps(user.id), fetchCompletedSwaps()]);
        if (active) { setSwaps(rows); setCompletedSwaps(completedRows); setError(null); }
      } catch (err) { if (active) setError(err instanceof Error ? err.message : 'Could not load swaps.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    const channel = supabase?.channel(`swap-history:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'swap_requests' }, () => { void load(); })
      .subscribe();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15000);
    return () => { active = false; window.clearInterval(poll); if (channel) void supabase?.removeChannel(channel); };
  }, [user]);

  const visibleSwaps = weekFilter ? swaps.filter((swap) => swap.week_start === weekFilter) : swaps;
  const visibleCompleted = weekFilter ? completedSwaps.filter((swap) => swap.week_start === weekFilter) : completedSwaps;
  const shownSwaps = view === 'completed' ? visibleCompleted : visibleSwaps;

  return (
    <div className="space-y-5">
      {!embedded && <>
        <div>
          <h1 className="text-2xl font-bold">Swap History</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">{view === 'completed' ? 'Company-wide record of successful employee swaps.' : 'Your requested and received swap requests.'}{weekFilter ? ` Showing week of ${formatWeekRange(weekFilter)}.` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setView('mine')} className={view === 'mine' ? 'btn-primary' : 'btn-secondary'}>My Swap Requests</button>
          <button type="button" onClick={() => setView('completed')} className={view === 'completed' ? 'btn-primary' : 'btn-secondary'}>Successful Swaps</button>
        </div>
      </>}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading swaps…</p>
      ) : shownSwaps.length === 0 ? (
        <EmptyState
          title={view === 'completed' ? "No successful swaps yet" : "No swap requests yet"}
          description={view === 'completed' ? "Completed swaps between employees will appear here with both employees’ names and photos." : "When you find a compatible colleague match, send a swap request to start the approval workflow."}
          action={view === 'completed' ? undefined : <Link to="/offers?tab=matches" className="btn-primary">Find Matches</Link>}
        />
      ) : (
        <div className="space-y-3">
          {shownSwaps.map((s) => {
            const content = (
              <>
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
              </>
            );
            return view === 'completed' ? (
              <div key={s.id} className="card p-4 flex flex-wrap items-center justify-between gap-3">
                {content}
              </div>
            ) : (
              <Link key={s.id} to={`/swaps/${s.id}`} className="card p-4 flex flex-wrap items-center justify-between gap-3 hover:border-brand-400 transition-colors">
                {content}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
