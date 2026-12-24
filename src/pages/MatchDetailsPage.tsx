import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchMyMatches, createSwapRequest } from '../services/matchService';
import { getOrCreatePrivateConversation } from '../services/messageService';
import type { EnrichedMatch } from '../types/database';
import { MatchBadge } from '../components/StatusBadge';
import { formatBreakWindow, formatShortDay, formatTimeHHMM, formatWeekRange } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';

export function MatchDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [match, setMatch] = useState<EnrichedMatch | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !id) return;
    fetchMyMatches(user.id)
      .then((list) => setMatch(list.find((m) => m.id === id) || null))
      .catch((err) => setError(friendlyErrorMessage(err)));
  }, [user, id]);

  const handleSwap = async () => {
    if (!match) return;
    setBusy(true);
    setError(null);
    try {
      const swapId = await createSwapRequest(match.id, note);
      navigate(`/swaps/${swapId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
      setBusy(false);
    }
  };

  const handleChat = async () => {
    if (!match) return;
    try {
      const convId = await getOrCreatePrivateConversation(match.colleague.id);
      navigate(`/messages/${convId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  if (!match) {
    return (
      <div className="space-y-4">
        <Link to="/matches" className="text-sm text-brand-600 font-semibold hover:underline">← Back to matches</Link>
        <div className="card p-6 text-sm text-slate-600">{error || 'Match not found or no longer active.'}</div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-2xl">
      <Link to={`/matches?week=${match.week_start}`} className="text-sm text-brand-600 font-semibold hover:underline">
        ← Back to matches
      </Link>

      <div className="card p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{match.colleague.first_name} {match.colleague.last_name}</h1>
            <p className="text-sm text-slate-500">Week of {formatWeekRange(match.week_start)}</p>
          </div>
          <MatchBadge category={match.category} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1">
            <div className="text-xs font-semibold uppercase text-slate-500">You Give</div>
            <div className="text-lg font-bold">
              {formatTimeHHMM(match.my_offer.start_time)}–{formatTimeHHMM(match.my_offer.end_time)}
            </div>
            {formatBreakWindow(match.my_offer.break_start_time) && <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Lunch break: {formatBreakWindow(match.my_offer.break_start_time)}</div>}
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Off: {[match.my_offer.day_off_1, match.my_offer.day_off_2, match.my_offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
            </div>
          </div>

          <div className="rounded-xl bg-brand-50/60 dark:bg-brand-950/30 p-4 space-y-1">
            <div className="text-xs font-semibold uppercase text-brand-700 dark:text-brand-300">You Receive</div>
            <div className="text-lg font-bold">
              {formatTimeHHMM(match.colleague_offer.start_time)}–{formatTimeHHMM(match.colleague_offer.end_time)}
            </div>
            {formatBreakWindow(match.colleague_offer.break_start_time) && <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Lunch break: {formatBreakWindow(match.colleague_offer.break_start_time)}</div>}
            <div className="text-xs text-slate-600 dark:text-slate-400">
              Off: {[match.colleague_offer.day_off_1, match.colleague_offer.day_off_2, match.colleague_offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-sm space-y-1">
          <div>
            <span className="font-semibold">Preference matched:</span>{' '}
            {match.my_matched_pref ? `Your ${match.my_matched_pref === 1 ? 'first' : match.my_matched_pref === 2 ? 'second' : 'third'} preferred shift matched.` : 'The shift times do not match your preferred shifts.'}
          </div>
          <div>
            <span className="font-semibold">Days off match:</span>{' '}
            {match.category === 'great' ? 'Perfect: all days off and both preferred shift schedules match.' : match.my_days_off_match ? 'Good: at least one preferred day off matches.' : 'The colleague’s preferred days off overlap with your schedule.'}
          </div>
        </div>

        {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

        <div>
          <label className="label-text" htmlFor="swapNote">Optional message with your swap request</label>
          <textarea
            id="swapNote"
            className="input-field min-h-[80px]"
            placeholder="Hi! Would you like to confirm this schedule swap?"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <button onClick={handleSwap} disabled={busy} className="btn-primary">
            {busy ? 'Sending request…' : 'Send Swap Request'}
          </button>
          <button onClick={handleChat} className="btn-secondary">
            Message First
          </button>
        </div>
      </div>
    </div>
  );
}
