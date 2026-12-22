import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { WeekSelector } from '../components/WeekSelector';
import { MatchBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { fetchMyMatches, createSwapRequest } from '../services/matchService';
import { getOrCreatePrivateConversation } from '../services/messageService';
import type { EnrichedMatch } from '../types/database';
import { formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';

export function MatchesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [weekStart, setWeekStart] = useState(params.get('week') || getMondayISO());
  const [matches, setMatches] = useState<EnrichedMatch[]>([]);
  const [catFilter, setCatFilter] = useState<'all' | 'great' | 'good'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setParams({ week: weekStart }, { replace: true });
  }, [weekStart, setParams]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      try {
        const latest = await fetchMyMatches(user.id, weekStart);
        if (active) { setMatches(latest); setError(null); }
      } catch (err) {
        if (active) setError(friendlyErrorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    setLoading(true);
    void load();
    // Refresh when mobile browsers resume and periodically while the screen is open.
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20000);
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user, weekStart]);

  const handleMessage = async (colleagueId: string) => {
    try {
      const convId = await getOrCreatePrivateConversation(colleagueId);
      navigate(`/messages/${convId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const handleRequestSwap = async (matchId: string) => {
    try {
      const swapId = await createSwapRequest(matchId);
      navigate(`/swaps/${swapId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const filtered = matches.filter((m) => (catFilter === 'all' ? true : m.category === catFilter));

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Find Matches</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Reciprocal matches computed by the backend for {formatWeekRange(weekStart)}.
          </p>
        </div>
        <div className="w-full sm:w-72">
          <WeekSelector value={weekStart} onChange={setWeekStart} />
        </div>
      </div>

      <div className="flex gap-2">
        {(['all', 'great', 'good'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setCatFilter(tab)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize ${
              catFilter === tab
                ? 'bg-brand-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {tab === 'all' ? `All (${matches.length})` : `${tab} Match`}
          </button>
        ))}
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Finding compatible colleagues…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No reciprocal matches yet for this week"
          description="Matches appear automatically when a colleague's offer matches one of your preferences AND your offer matches theirs for the same week."
          action={<Link to={`/schedule/new?week=${weekStart}`} className="btn-primary">Update My Schedule</Link>}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((m) => (
            <div key={m.id} className="card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button type="button" onClick={() => void handleMessage(m.colleague.id)} aria-label={`Message ${m.colleague.first_name} ${m.colleague.last_name}`} className="w-11 h-11 shrink-0 overflow-hidden rounded-full bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-brand-500">
                    {m.colleague.avatar_url ? (
                      <img src={m.colleague.avatar_url} alt={`${m.colleague.first_name} ${m.colleague.last_name}`} className="h-full w-full object-cover" />
                    ) : (
                      <>{m.colleague.first_name[0]}{m.colleague.last_name[0]}</>
                    )}
                  </button>
                  <div className="min-w-0">
                    <Link to={`/matches/${m.id}`} className="font-bold text-base hover:text-brand-600">
                      {m.colleague.first_name} {m.colleague.last_name}
                    </Link>
                    <p className="text-xs text-slate-500">Week of {formatWeekRange(m.week_start)}</p>
                  </div>
                </div>
                <MatchBadge category={m.category} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <div className="text-xs text-slate-500 font-semibold uppercase">Colleague Offers</div>
                  <div className="font-bold mt-0.5">
                    {formatTimeHHMM(m.colleague_offer.start_time)}–{formatTimeHHMM(m.colleague_offer.end_time)}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    Days off: {formatShortDay(m.colleague_offer.day_off_1)}, {formatShortDay(m.colleague_offer.day_off_2)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-1">
                  <div className="text-xs font-semibold text-brand-700 dark:text-brand-300">
                    {m.my_matched_pref === 1 ? 'Your first preference matched' : m.my_matched_pref === 2 ? 'Your second preference matched' : 'Your third preference matched'}
                  </div>
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">Compatibility score: {m.match_score}/100</div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div className="h-full rounded-full bg-brand-600" style={{ width: `${m.match_score}%` }} /></div>
                  <div className={`text-xs font-medium ${m.my_days_off_match ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                    {m.category === 'great'
                      ? 'Both employees get their preferred days off.'
                      : 'Working hours match reciprocally; days off do not fully match.'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button onClick={() => handleRequestSwap(m.id)} className="btn-primary">
                  Request Swap
                </button>
                <button onClick={() => handleMessage(m.colleague.id)} className="btn-secondary">
                  Open Conversation
                </button>
                <Link to={`/matches/${m.id}`} className="btn-secondary">
                  Details
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
