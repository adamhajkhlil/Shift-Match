import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchAllSwapsForManagement, reviewSwapAsManagement } from '../../services/managementService';
import type { SwapRequest } from '../../types/database';
import { MatchBadge, SwapStatusBadge } from '../../components/StatusBadge';
import { formatWeekRange } from '../../utils/schedule';
import { friendlyErrorMessage } from '../../utils/errors';
import { PersonAvatar } from '../../components/PersonAvatar';

export function SwapApprovalPage() {
  const [swaps, setSwaps] = useState<SwapRequest[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setSwaps(await fetchAllSwapsForManagement());
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const decide = async (swapId: string, decision: 'approve' | 'reject') => {
    setError(null);
    try {
      await reviewSwapAsManagement(swapId, decision);
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">Swap Approvals</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Review accepted swap requests awaiting management approval and inspect history.</p>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      <div className="space-y-3">
        {swaps.map((s) => (
          <div key={s.id} className="card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2"><PersonAvatar name={(s.requester?.first_name || "") + " " + (s.requester?.last_name || "")} avatarUrl={s.requester?.avatar_url} /><PersonAvatar name={(s.target?.first_name || "") + " " + (s.target?.last_name || "")} avatarUrl={s.target?.avatar_url} /><Link to={`/swaps/${s.id}`} className="font-bold text-sm hover:text-brand-600">{s.requester?.first_name} {s.requester?.last_name} ⇄ {s.target?.first_name} {s.target?.last_name}</Link></div>
                <div className="text-xs text-slate-500">
                  Week of {formatWeekRange(s.week_start)} · {s.snapshot.requester_hours} ⇄ {s.snapshot.target_hours}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <MatchBadge category={s.match_category} />
                <SwapStatusBadge status={s.status} />
              </div>
            </div>
            {['awaiting_management', 'accepted_by_colleague'].includes(s.status) && (
              <div className="flex gap-2">
                <button onClick={() => decide(s.id, 'approve')} className="btn-primary text-xs py-1.5">Approve</button>
                <button onClick={() => decide(s.id, 'reject')} className="btn-danger text-xs py-1.5">Reject</button>
              </div>
            )}
          </div>
        ))}
        {swaps.length === 0 && <div className="card p-6 text-sm text-slate-500 text-center">No swap requests recorded yet.</div>}
      </div>
    </div>
  );
}
