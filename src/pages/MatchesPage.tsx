import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { WeekSelector } from '../components/WeekSelector';
import { EmptyState } from '../components/EmptyState';
import { fetchMyMatches, createSwapRequest, fetchMatchSwipes, saveMatchSwipe, resetMatchSwipes } from '../services/matchService';
import { getOrCreatePrivateConversation } from '../services/messageService';
import type { EnrichedMatch } from '../types/database';
import { addDaysISO, formatBreakWindow, formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';

export function MatchesPage({ embedded = false, selectedWeek }: { embedded?: boolean; selectedWeek?: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [weekStart, setWeekStart] = useState(params.get('week') || localStorage.getItem('shiftmatch-selected-week') || addDaysISO(getMondayISO(), 7));
  const activeWeekStart = selectedWeek ?? weekStart;
  const [matches, setMatches] = useState<EnrichedMatch[]>([]);
  const [swipes, setSwipes] = useState<Record<string, 'liked' | 'passed'>>({});
  const [contractFilter, setContractFilter] = useState<'all' | '28' | '40'>('all');
  const [catFilter, setCatFilter] = useState<'all' | 'great' | 'good'>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (selectedWeek !== undefined) return;
    localStorage.setItem('shiftmatch-selected-week', weekStart);
    setParams((current) => { const next = new URLSearchParams(current); next.set('week', weekStart); return next; }, { replace: true });
  }, [weekStart, selectedWeek, setParams]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const run = async () => {
      try {
        const latest = await fetchMyMatches(user.id, activeWeekStart);
        const current = latest.filter((m) => !m.is_completed);
        const decisions = await fetchMatchSwipes(user.id, current.map((m) => m.id));
        if (active) { setMatches(latest); setSwipes(decisions); setError(null); }
      } catch (err) {
        if (active) setError(friendlyErrorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    setLoading(true);
    void run();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void run(); }, 20000);
    const refresh = () => { if (document.visibilityState === 'visible') void run(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user, activeWeekStart]);

  const completed = matches.filter((m) => m.is_completed);
  const available = useMemo(
    () => matches.filter((m) => !m.is_completed && (catFilter === 'all' || m.category === catFilter) && (contractFilter === 'all' || String(m.colleague.weekly_hours ?? 40) === contractFilter)),
    [matches, catFilter, contractFilter],
  );
  const remaining = available.filter((m) => !swipes[m.id]);
  const current = remaining[0];
  const reviewed = available.length - remaining.length;

  const handleMessage = async (colleagueId: string) => {
    try {
      const convId = await getOrCreatePrivateConversation(colleagueId);
      navigate(`/messages/${convId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const swipe = async (decision: 'liked' | 'passed') => {
    if (!user || !current || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (decision === 'liked') {
        const swapId = await createSwapRequest(current.id);
        await saveMatchSwipe(user.id, current.id, 'liked');
        setSwipes((old) => ({ ...old, [current.id]: 'liked' }));
        setNotice(`Swap request sent to ${current.colleague.first_name}.`);
        navigate(`/swaps/${swapId}`);
      } else {
        await saveMatchSwipe(user.id, current.id, 'passed');
        setSwipes((old) => ({ ...old, [current.id]: 'passed' }));
        setNotice('Match skipped. You can restart the deck whenever you want.');
      }
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const restart = async () => {
    if (!user || busy) return;
    setBusy(true);
    try {
      await resetMatchSwipes(user.id, available.map((m) => m.id));
      setSwipes((old) => {
        const next = { ...old };
        available.forEach((m) => delete next[m.id]);
        return next;
      });
      setNotice('Your match deck has been refreshed. All available matches are back.');
      setError(null);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTouchEnd = (endX: number) => {
    if (touchStart === null) return;
    const distance = endX - touchStart;
    setTouchStart(null);
    if (Math.abs(distance) < 65) return;
    void swipe(distance > 0 ? 'liked' : 'passed');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        {!embedded && <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">♥</span>
            <h1 className="text-2xl font-bold">My Matches</h1>
          </div>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Swipe through reciprocal shift matches for {formatWeekRange(activeWeekStart)}.
          </p>
        </div>}
        {!embedded && <div className="w-full sm:w-72">
          <WeekSelector value={weekStart} onChange={setWeekStart} />
        </div>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-center">
          <div className="text-xl font-extrabold text-brand-600 dark:text-brand-300 tabular-nums">{remaining.length}</div>
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Available</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-center">
          <div className="text-xl font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">{available.length}</div>
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Possible matches</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-center">
          <div className="text-xl font-extrabold text-slate-800 dark:text-slate-100 tabular-nums">{reviewed}</div>
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Reviewed</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <select aria-label="Filter matches by weekly contract" className="input-field w-auto py-2" value={contractFilter} onChange={(e) => setContractFilter(e.target.value as typeof contractFilter)}><option value="all">All weekly contracts</option><option value="40">40 hours/week</option><option value="28">28 hours/week</option></select>
        <div className="flex gap-2">
          {(['all', 'great', 'good'] as const).map((tab) => (
            <button key={tab} onClick={() => setCatFilter(tab)}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold capitalize ${catFilter === tab ? 'bg-brand-600 text-white' : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'}`}>
              {tab === 'all' ? 'All' : tab === 'great' ? 'Perfect' : 'Good'}
            </button>
          ))}
        </div>
        <button onClick={() => void restart()} disabled={busy || available.length === 0}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 disabled:opacity-40">
          ↻ Refresh deck
        </button>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-3 text-sm text-emerald-800 dark:text-emerald-200">{notice}</div>}

      {loading ? (
        <div className="card p-8 text-center text-sm text-slate-500">Finding compatible colleagues…</div>
      ) : current ? (
        <div className="mx-auto max-w-lg">
          <div className="mb-2 flex items-center justify-between px-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Match {reviewed + 1} of {available.length}</span>
            <span>{current.category === 'great' ? '★ Perfect match' : 'Good match'}</span>
          </div>
          <div
            onTouchStart={(event) => setTouchStart(event.changedTouches[0]?.clientX ?? null)}
            onTouchEnd={(event) => handleTouchEnd(event.changedTouches[0]?.clientX ?? 0)}
            className="overflow-hidden rounded-[28px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl select-none"
            style={{ touchAction: 'pan-y' }}
          >
            <div className="relative bg-gradient-to-br from-brand-700 via-brand-600 to-indigo-700 px-6 pb-7 pt-8 text-white">
              <div className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1 text-[10px] font-bold uppercase tracking-wider">
                {current.match_score}/100 match
              </div>
              <button type="button" onClick={() => void handleMessage(current.colleague.id)} className="mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4 border-white/80 bg-white/20 text-3xl font-extrabold text-white shadow-lg">
                {current.colleague.avatar_url
                  ? <img src={current.colleague.avatar_url} alt="" className="h-full w-full object-cover" />
                  : <>{current.colleague.first_name[0]}{current.colleague.last_name[0]}</>}
              </button>
              <h2 className="mt-3 text-center text-2xl font-extrabold">{current.colleague.first_name} {current.colleague.last_name}</h2>
              <p className="mt-1 text-center text-sm text-white/80">{current.colleague.weekly_hours ?? 40}h/week · Week of {formatWeekRange(current.week_start)}</p>
              <div className="mt-4 flex justify-center gap-2">
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">{current.category === 'great' ? 'Perfect compatibility' : 'Good compatibility'}</span>
                <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">Preference {current.my_matched_pref}</span>
              </div>
            </div>

            <div className="space-y-3 p-5">
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800 p-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Their offered shift</div>
                <div className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">{formatTimeHHMM(current.colleague_offer.start_time)}–{formatTimeHHMM(current.colleague_offer.end_time)}</div>
                {formatBreakWindow(current.colleague_offer.break_start_time) && <div className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-200">1-hour lunch break: {formatBreakWindow(current.colleague_offer.break_start_time)}</div>}
                <div className="mt-1 text-sm text-slate-600 dark:text-slate-300">Off: {[current.colleague_offer.day_off_1, current.colleague_offer.day_off_2, current.colleague_offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}</div>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800 p-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Your preference match</div>
                <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-100">{current.my_matched_pref ? `${current.my_matched_pref === 1 ? 'First' : current.my_matched_pref === 2 ? 'Second' : 'Third'} preference matches their offer.` : 'Their shift does not match one of your preferred shift times.'}</div>
                <div className={`mt-1 text-xs font-medium ${current.my_days_off_match ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                  {current.my_days_off_match ? 'At least one of your preferred days off matches.' : 'Your preferred days off do not overlap.'}
                </div>
              </div>
              <Link to={`/matches/${current.id}`} className="block text-center text-xs font-semibold text-brand-600 dark:text-brand-300">View full match details</Link>
            </div>
          </div>

          <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">Swipe right to request this swap · Swipe left to skip</p>
          <div className="mt-4 flex items-center justify-center gap-6">
            <button onClick={() => void swipe('passed')} disabled={busy} aria-label="Skip match"
              className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 text-rose-500 text-3xl shadow-md disabled:opacity-50">×</button>
            <button onClick={() => void swipe('liked')} disabled={busy} aria-label="Request swap"
              className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-brand-600 text-white text-3xl shadow-lg shadow-brand-600/25 disabled:opacity-50">♥</button>
          </div>
        </div>
      ) : available.length > 0 ? (
        <div className="card mx-auto max-w-lg p-8 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-3xl text-emerald-600">✓</div>
          <h2 className="mt-4 text-xl font-bold">You're all caught up</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">You've reviewed all {available.length} possible matches for this week.</p>
          <button onClick={() => void restart()} disabled={busy} className="btn-primary mt-5">↻ Refresh and start over</button>
        </div>
      ) : (
        <EmptyState
          title="No possible matches for this week"
          description="Reciprocal matches appear when a colleague's offer fits your preferences and your offer fits theirs for the same week."
          action={<Link to={`/schedule/new?week=${activeWeekStart}`} className="btn-primary">Update My Schedule</Link>}
        />
      )}

      {completed.length > 0 && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">Completed matches</h2>
            <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/40 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">{completed.length} completed</span>
          </div>
          {completed.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/20 p-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700 font-bold text-slate-700 dark:text-slate-200">
                  {m.colleague.avatar_url ? <img src={m.colleague.avatar_url} alt="" className="h-full w-full object-cover" /> : <>{m.colleague.first_name[0]}{m.colleague.last_name[0]}</>}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-semibold">{m.colleague.first_name} {m.colleague.last_name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">{formatWeekRange(m.week_start)} · {formatTimeHHMM(m.colleague_offer.start_time)}–{formatTimeHHMM(m.colleague_offer.end_time)}</div>
                </div>
              </div>
              <span className="shrink-0 text-xs font-bold text-emerald-700 dark:text-emerald-300">Completed</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
