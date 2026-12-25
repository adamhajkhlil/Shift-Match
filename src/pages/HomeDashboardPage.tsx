import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { WeekSelector } from '../components/WeekSelector';
import { MatchBadge, OfferStatusBadge } from '../components/StatusBadge';
import { fetchMyOffersAndPrefs } from '../services/scheduleService';
import { fetchMyMatches, fetchMySwaps, respondToSwap } from '../services/matchService';
import { fetchAnnouncements, fetchNotifications } from '../services/messageService';
import type { Announcement, EnrichedMatch, SchedulePreferences, SwapRequest, WeeklyOffer } from '../types/database';
import { formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { saveCache, loadCache } from '../utils/offlineCache';
import { PersonAvatar } from '../components/PersonAvatar';

export function HomeDashboardPage() {
  const { profile, user } = useAuth();
  const [selectedWeek, setSelectedWeek] = useState(getMondayISO());
  const [offer, setOffer] = useState<WeeklyOffer | null>(null);
  const [pref, setPref] = useState<SchedulePreferences | null>(null);
  const [matches, setMatches] = useState<EnrichedMatch[]>([]);
  const [pendingSwaps, setPendingSwaps] = useState<SwapRequest[]>([]);
  const [unreadAlerts, setUnreadAlerts] = useState(0);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingSwapId, setCancellingSwapId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;

    const load = async () => {
      setLoading(true);
      try {
        const [{ offers, preferences }, matchList, swaps, notifs, anns] = await Promise.all([
          fetchMyOffersAndPrefs(user.id),
          fetchMyMatches(user.id, selectedWeek),
          fetchMySwaps(user.id),
          fetchNotifications(user.id),
          fetchAnnouncements(user.id),
        ]);
        if (!active) return;
        const wkOffer = offers.find((o) => o.week_start === selectedWeek) || null;
        const wkPref = preferences.find((p) => p.week_start === selectedWeek) || null;
        setOffer(wkOffer);
        setPref(wkPref);
        setMatches(matchList);
        setPendingSwaps(swaps.filter((s) => ['pending', 'awaiting_management', 'accepted_by_colleague'].includes(s.status)));
        setUnreadAlerts(notifs.filter((n) => !n.is_read && n.type !== 'private_message' && n.type !== 'group_message').length);
        setAnnouncements(anns.slice(0, 3));
        saveCache(`home_${selectedWeek}`, { wkOffer, wkPref, matchList });
      } catch {
        const cached = loadCache<{ wkOffer: WeeklyOffer | null; wkPref: SchedulePreferences | null; matchList: EnrichedMatch[] }>(`home_${selectedWeek}`);
        if (cached && active) {
          setOffer(cached.data.wkOffer);
          setPref(cached.data.wkPref);
          setMatches(cached.data.matchList);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [user, selectedWeek]);

  const greatCount = matches.filter((m) => m.category === 'great').length;
  const goodCount = matches.filter((m) => m.category === 'good').length;
  // Selected Matches are swap offers this employee personally requested from the marketplace.
  const selectedMatchesCount = pendingSwaps.filter(
    (swap) => swap.requester_id === user?.id && swap.week_start === selectedWeek
  ).length;
  const activeWeekSwaps = pendingSwaps.filter((swap) => swap.week_start === selectedWeek);

  const handleCancelMatch = async (swap: SwapRequest) => {
    const other = swap.requester_id === user?.id ? swap.target : swap.requester;
    const otherName = other ? `${other.first_name} ${other.last_name}` : 'the other employee';
    if (!window.confirm(`Cancel this match with ${otherName}? They will automatically receive a cancellation alert.`)) return;
    setCancellingSwapId(swap.id);
    setCancelError(null);
    try {
      await respondToSwap(swap.id, 'cancel');
      setPendingSwaps((current) => current.filter((item) => item.id !== swap.id));
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Could not cancel this match. Please try again.');
    } finally {
      setCancellingSwapId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="flex flex-1 min-w-0 items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-600 dark:text-brand-400">Welcome back</p>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white truncate">
              {profile?.first_name} {profile?.last_name}
            </h1>
          </div>
          <Link to="/pay-simulator" className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-amber-400/50 bg-slate-900 px-3 py-2.5 text-sm font-semibold text-amber-300 shadow-sm transition-colors hover:bg-slate-800">
            <span aria-hidden="true">▤</span><span>Pay Simulator</span>
          </Link>
        </div>
        <div className="w-full sm:w-72">
          <WeekSelector value={selectedWeek} onChange={setSelectedWeek} label="Active week" />
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
        <Link to={`/matches?week=${selectedWeek}`} className="card min-w-0 p-2 sm:p-4 hover:border-brand-400 transition-colors">
          <div className="text-[9px] leading-tight font-medium text-slate-500 sm:text-xs">Perfect</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold text-emerald-600 dark:text-emerald-400">{greatCount}</div>
        </Link>
        <Link to={`/matches?week=${selectedWeek}`} className="card min-w-0 p-2 sm:p-4 hover:border-brand-400 transition-colors">
          <div className="text-[9px] leading-tight font-medium text-slate-500 sm:text-xs">Good</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold text-brand-600 dark:text-brand-400">{goodCount}</div>
        </Link>
        <Link to="/swaps" className="card min-w-0 p-2 sm:p-4 hover:border-brand-400 transition-colors">
          <div className="text-[9px] leading-tight font-medium text-slate-500 sm:text-xs">Selected</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold text-indigo-600 dark:text-indigo-400">{selectedMatchesCount}</div>
        </Link>
        <Link to="/swaps" className="card min-w-0 p-2 sm:p-4 hover:border-brand-400 transition-colors">
          <div className="text-[9px] leading-tight font-medium text-slate-500 sm:text-xs">Pending</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold text-amber-600 dark:text-amber-400">{pendingSwaps.length}</div>
        </Link>
        <Link to="/notifications" className="card min-w-0 p-2 sm:p-4 hover:border-brand-400 transition-colors">
          <div className="text-[9px] leading-tight font-medium text-slate-500 sm:text-xs">Alerts</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">{unreadAlerts}</div>
        </Link>
      </div>

      {/* Current Week Schedule Card */}
      <div className="card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Schedule for {formatWeekRange(selectedWeek)}
            </h2>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">Monday–Sunday · Africa/Tunis timezone</p>
          </div>
          {offer && <OfferStatusBadge status={offer.status} />}
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Loading schedule…</p>
        ) : offer ? (
          <>
            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {Array.from({ length: 7 }, (_, index) => {
                const date = new Date(`${selectedWeek}T12:00:00`);
                date.setDate(date.getDate() + index);
                const dateKey = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
                const offDays = [offer.day_off_1, offer.day_off_2, offer.day_off_3].filter(Boolean);
                const isOff = offDays.includes(dateKey);
                return (
                  <div key={dateKey} className={`min-w-0 rounded-lg border p-1.5 sm:p-3 text-center ${isOff ? 'border-slate-300 bg-slate-100 dark:border-slate-600 dark:bg-slate-800' : 'border-brand-300 bg-brand-50 dark:border-brand-700 dark:bg-brand-900/50'}`}>
                    <div className="text-[9px] font-bold uppercase text-slate-700 dark:text-slate-200 sm:text-xs">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][index]}</div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 sm:text-sm">{date.getDate()}</div>
                    {isOff ? (
                      <div className="mt-2 text-[9px] font-bold text-slate-700 dark:text-slate-200 sm:text-xs">OFF</div>
                    ) : (
                      <div className="mt-2 space-y-0.5 text-[9px] font-semibold leading-tight text-slate-800 dark:text-slate-100 sm:text-xs">
                        <div>{formatTimeHHMM(offer.start_time)}</div>
                        <div className="text-slate-400">↓</div>
                        <div>{formatTimeHHMM(offer.end_time)}</div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1">
              <div className="text-xs font-semibold uppercase text-slate-500">My Current Offer</div>
              <div className="text-lg font-bold text-slate-900 dark:text-white">
                {formatTimeHHMM(offer.start_time)}–{formatTimeHHMM(offer.end_time)}
                {offer.is_overnight && <span className="ml-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">Overnight</span>}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Days off: {[offer.day_off_1, offer.day_off_2, offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                {(offer.shift_span_minutes / 60).toFixed(0)}h shift ({(offer.paid_minutes / 60).toFixed(0)}h paid{profile?.weekly_hours === 28 ? ' · no lunch break' : ' + 1h break'})
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1 dark:border-slate-700 dark:bg-slate-800">
              <div className="text-xs font-semibold uppercase tracking-wide text-brand-800 dark:text-brand-100">What I Want</div>
              {pref ? (
                <>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    1st choice: {formatTimeHHMM(pref.pref1_start_time)}–{formatTimeHHMM(pref.pref1_end_time)}
                  </div>
                  {pref.pref2_start_time && pref.pref2_end_time && (
                    <div className="text-sm text-slate-700 dark:text-slate-100">2nd choice: {formatTimeHHMM(pref.pref2_start_time)}–{formatTimeHHMM(pref.pref2_end_time)}</div>
                  )}
                  {pref.pref3_start_time && pref.pref3_end_time && (
                    <div className="text-sm text-slate-700 dark:text-slate-100">3rd choice: {formatTimeHHMM(pref.pref3_start_time)}–{formatTimeHHMM(pref.pref3_end_time)}</div>
                  )}
                  <div className="text-xs text-slate-600 dark:text-slate-200 pt-1">
                    Preferred days off: {[pref.pref_day_off_1, pref.pref_day_off_2, pref.pref_day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-200">No preferences added yet.</p>
              )}
            </div>
            </div>
          </>
        ) : (
          <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/60 p-4 dark:border-amber-800 dark:bg-amber-950/20">
            <p className="text-sm text-slate-700 dark:text-slate-200">Your working hours for this week are not saved yet. Please enter your schedule to fill in the seven-day view.</p>
            <Link to={`/schedule/new?week=${selectedWeek}`} className="btn-primary mt-3 inline-flex">Enter my schedule</Link>
          </div>
        )}

        {activeWeekSwaps.length > 0 && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/20 p-4 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Selected Matches</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">Cancel an active swap here. The other employee will be notified automatically.</p>
            </div>
            {activeWeekSwaps.map((swap) => {
              const other = swap.requester_id === user?.id ? swap.target : swap.requester;
              return (
                <div key={swap.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 dark:bg-slate-900/60 p-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {other ? `${other.first_name} ${other.last_name}` : 'Colleague'}
                    </div>
                    <div className="text-xs text-slate-500 capitalize">{swap.status.replaceAll('_', ' ')}</div>
                  </div>
                  <button
                    type="button"
                    disabled={cancellingSwapId === swap.id}
                    onClick={() => void handleCancelMatch(swap)}
                    className="btn-danger"
                  >
                    {cancellingSwapId === swap.id ? 'Cancelling…' : 'Cancel Match'}
                  </button>
                </div>
              );
            })}
            {cancelError && <p role="alert" className="text-sm text-red-600">{cancelError}</p>}
          </div>
        )}

        <div className="flex flex-wrap gap-2.5 pt-1">
          <Link to={`/schedule/new?week=${selectedWeek}`} className="btn-primary">
            {offer ? 'Edit Schedule & Preferences' : 'Add Schedule Offer'}
          </Link>
          <Link to={`/matches?week=${selectedWeek}`} className="btn-secondary">Find Matches</Link>
          <Link to="/messages" className="btn-secondary">Open Messages</Link>
          <Link to="/directory" className="btn-secondary">Employee Directory</Link>
        </div>
      </div>

      {/* Top Matches Preview */}
      {matches.length > 0 && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Available Matches</h2>
            <Link to={`/matches?week=${selectedWeek}`} className="text-xs font-semibold text-brand-600 hover:underline">
              View all ({matches.length})
            </Link>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {matches.slice(0, 3).map((m) => (
              <Link
                key={m.id}
                to={`/matches/${m.id}`}
                className="py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-xl transition-colors"
              >
                <div>
                  <div className="flex items-center gap-2"><PersonAvatar name={m.colleague.first_name + " " + m.colleague.last_name} avatarUrl={m.colleague.avatar_url} /><div className="font-semibold text-sm text-slate-900 dark:text-white">
                    {m.colleague.first_name} {m.colleague.last_name}
                  </div></div>
                  <div className="text-xs text-slate-500">
                    Offers {formatTimeHHMM(m.colleague_offer.start_time)}–{formatTimeHHMM(m.colleague_offer.end_time)} · Matches Preference {m.my_matched_pref}
                  </div>
                </div>
                <MatchBadge category={m.category} />
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Recent Announcements */}
      {announcements.length > 0 && (
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Recent Announcements</h2>
            <Link to="/announcements" className="text-xs font-semibold text-brand-600 hover:underline">
              View all
            </Link>
          </div>
          <div className="space-y-2.5">
            {announcements.map((a) => (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800">
                <div className="font-semibold text-sm text-slate-900 dark:text-white">{a.title}</div>
                <p className="text-xs text-slate-600 dark:text-slate-200 mt-0.5 line-clamp-2">{a.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
