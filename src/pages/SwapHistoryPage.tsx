import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchMySwaps } from '../services/matchService';
import type { SwapRequest } from '../types/database';
import { MatchBadge, SwapStatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { formatWeekRange } from '../utils/schedule';

export function SwapHistoryPage() {
  const { user } = useAuth();
  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    fetchMySwaps(user.id)
      .then(setSwaps)
      .finally(() => setLoading(false));
  }, [user]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Swap History</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Complete record of your requested, received, and completed swaps.</p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading swaps…</p>
      ) : swaps.length === 0 ? (
        <EmptyState
          title="No swap requests yet"
          description="When you find a compatible colleague match, send a swap request to start the approval workflow."
          action={<Link to="/matches" className="btn-primary">Find Matches</Link>}
        />
      ) : (
        <div className="space-y-3">
          {swaps.map((s) => (
            <Link key={s.id} to={`/swaps/${s.id}`} className="card p-4 flex flex-wrap items-center justify-between gap-3 hover:border-brand-400 transition-colors">
              <div>
                <div className="font-semibold text-sm">
                  {s.requester?.first_name} {s.requester?.last_name} ⇄ {s.target?.first_name} {s.target?.last_name}
                </div>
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
