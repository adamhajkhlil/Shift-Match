import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchSwapById, respondToSwap } from '../services/matchService';
import { reviewSwapAsManagement } from '../services/managementService';
import type { SwapRequest } from '../types/database';
import { MatchBadge, SwapStatusBadge } from '../components/StatusBadge';
import { formatTimestampLocal, formatWeekRange } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';
import { PersonAvatar } from '../components/PersonAvatar';

export function SwapDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { user, hasPermission } = useAuth();
  const [swap, setSwap] = useState<SwapRequest | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  const shareSwap = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: 'ShiftMatch swap details', text: 'View this ShiftMatch swap request', url });
      else { await navigator.clipboard.writeText(url); setShareMessage('Share link copied.'); }
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name !== 'AbortError') setShareMessage('Could not share this link from this browser.');
    }
  };

  const load = async () => {
    if (!id) return;
    try {
      setSwap(await fetchSwapById(id));
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const poll = window.setInterval(refresh, 12000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [id]);

  const actColleague = async (action: 'accept' | 'reject' | 'cancel') => {
    if (!swap) return;
    setBusy(true);
    setError(null);
    try {
      await respondToSwap(swap.id, action, note);
      setNote('');
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const actManagement = async (decision: 'approve' | 'reject') => {
    if (!swap) return;
    setBusy(true);
    setError(null);
    try {
      await reviewSwapAsManagement(swap.id, decision, note);
      setNote('');
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!swap) {
    return <div className="card p-6 text-sm text-slate-500">{error || 'Loading swap request…'}</div>;
  }

  const isTarget = user?.id === swap.target_id;
  const isParticipant = user?.id === swap.requester_id || isTarget;
  const canMgmtApprove =
    hasPermission('can_approve_swaps') &&
    !isParticipant &&
    ['awaiting_management', 'accepted_by_colleague'].includes(swap.status);

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center justify-between gap-3"><Link to="/swaps" className="text-sm font-semibold text-brand-600 hover:underline">← Back to swap history</Link><button type="button" onClick={() => void shareSwap()} className="btn-secondary text-xs">Share swap</button></div>
      {shareMessage && <p className="text-xs text-emerald-600">{shareMessage}</p>}

      <div className="card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold">Swap Request</h1>
            <p className="text-sm text-slate-500">Week of {formatWeekRange(swap.week_start)}</p>
          </div>
          <div className="flex items-center gap-2">
            <MatchBadge category={swap.match_category} />
            <SwapStatusBadge status={swap.status} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1">
            <div className="text-xs font-semibold uppercase text-slate-500">Requester</div>
            <div className="flex items-center gap-2"><PersonAvatar name={(swap.requester?.first_name || "") + " " + (swap.requester?.last_name || "")} avatarUrl={swap.requester?.avatar_url} /><div className="font-bold">{swap.requester?.first_name} {swap.requester?.last_name}</div></div>
            <div>Hours: {swap.snapshot.requester_hours}</div>
            {swap.snapshot.requester_break && <div className="text-xs font-medium text-slate-700 dark:text-slate-200">1-hour lunch break: {swap.snapshot.requester_break}</div>}
            <div className="text-xs text-slate-500">Off: {(swap.snapshot.requester_days_off || []).join(', ')}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1">
            <div className="text-xs font-semibold uppercase text-slate-500">Colleague</div>
            <div className="flex items-center gap-2"><PersonAvatar name={(swap.target?.first_name || "") + " " + (swap.target?.last_name || "")} avatarUrl={swap.target?.avatar_url} /><div className="font-bold">{swap.target?.first_name} {swap.target?.last_name}</div></div>
            <div>Hours: {swap.snapshot.target_hours}</div>
            {swap.snapshot.target_break && <div className="text-xs font-medium text-slate-700 dark:text-slate-200">1-hour lunch break: {swap.snapshot.target_break}</div>}
            <div className="text-xs text-slate-500">Off: {(swap.snapshot.target_days_off || []).join(', ')}</div>
          </div>
        </div>

        <div className="text-xs text-slate-500 space-y-1">
          <div>Requested: {formatTimestampLocal(swap.created_at)}</div>
          {swap.requester_note && <div><strong>Requester note:</strong> {swap.requester_note}</div>}
          {swap.target_response_note && <div><strong>Colleague note:</strong> {swap.target_response_note}</div>}
          {swap.management_note && <div><strong>Management note:</strong> {swap.management_note}</div>}
          <p className="italic pt-1">
            Note: ShiftMatch records agreed exchanges only. It does not automatically edit external company scheduling systems.
          </p>
        </div>

        {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

        {(isTarget && swap.status === 'pending') || canMgmtApprove || (isParticipant && ['pending', 'accepted_by_colleague', 'awaiting_management'].includes(swap.status)) ? (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <textarea
              className="input-field min-h-[70px]"
              placeholder="Optional note…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {isTarget && swap.status === 'pending' && (
                <>
                  <button disabled={busy} onClick={() => actColleague('accept')} className="btn-primary">Accept Swap</button>
                  <button disabled={busy} onClick={() => actColleague('reject')} className="btn-danger">Reject Swap</button>
                </>
              )}
              {canMgmtApprove && (
                <>
                  <button disabled={busy} onClick={() => actManagement('approve')} className="btn-primary">Approve as Management</button>
                  <button disabled={busy} onClick={() => actManagement('reject')} className="btn-danger">Reject as Management</button>
                </>
              )}
              {isParticipant && ['pending', 'accepted_by_colleague', 'awaiting_management'].includes(swap.status) && (
                <button disabled={busy} onClick={() => actColleague('cancel')} className="btn-secondary">Cancel Request</button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
