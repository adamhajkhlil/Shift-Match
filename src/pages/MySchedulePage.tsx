import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchMyOffersAndPrefs, withdrawOffer } from '../services/scheduleService';
import type { SchedulePreferences, WeeklyOffer } from '../types/database';
import { OfferStatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';

export function MySchedulePage() {
  const { user } = useAuth();
  const [offers, setOffers] = useState<WeeklyOffer[]>([]);
  const [prefs, setPrefs] = useState<SchedulePreferences[]>([]);
  const [filter, setFilter] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentMonday = getMondayISO();

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await fetchMyOffersAndPrefs(user.id);
      setOffers(data.offers);
      setPrefs(data.preferences);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [user]);

  const handleWithdraw = async (offer: WeeklyOffer) => {
    if (!user || !window.confirm(`Withdraw your schedule offer for ${formatWeekRange(offer.week_start)}?`)) return;
    try {
      await withdrawOffer(offer.id, user.id);
      await load();
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const filtered = offers.filter((o) => {
    if (filter === 'upcoming') return o.week_start >= currentMonday;
    if (filter === 'past') return o.week_start < currentMonday;
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">My Schedule</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage weekly offers (Monday–Sunday) and two shift preferences per week.
          </p>
        </div>
        <Link to="/schedule/new" className="btn-primary">+ Add Weekly Offer</Link>
      </div>

      <div className="flex gap-2">
        {(['upcoming', 'past', 'all'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize ${
              filter === tab
                ? 'bg-brand-600 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading your schedules…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No schedules in this view"
          description="Publish your current shift and two preferred schedules to let ShiftMatch find reciprocal matches automatically."
          action={<Link to="/schedule/new" className="btn-primary">Create Weekly Offer</Link>}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((offer) => {
            const pref = prefs.find((p) => p.offer_id === offer.id);
            const canEdit = !['completed', 'pending_swap'].includes(offer.status);
            return (
              <div key={offer.id} className="card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-base">{formatWeekRange(offer.week_start)}</h2>
                    <p className="text-xs text-slate-500">Monday {offer.week_start} – Sunday {offer.week_end}</p>
                  </div>
                  <OfferStatusBadge status={offer.status} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
                    <div className="text-xs font-semibold uppercase text-slate-500 mb-1">Offering</div>
                    <div className="font-bold">
                      {formatTimeHHMM(offer.start_time)}–{formatTimeHHMM(offer.end_time)}
                      {offer.is_overnight && <span className="ml-2 text-xs text-indigo-600">Overnight</span>}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Off: {formatShortDay(offer.day_off_1)}, {formatShortDay(offer.day_off_2)}
                    </div>
                  </div>

                  {pref && (
                    <div className="rounded-xl bg-brand-50/60 dark:bg-brand-950/30 p-3">
                      <div className="text-xs font-semibold uppercase text-brand-700 dark:text-brand-300 mb-1">Wanting</div>
                      <div>Pref 1: <span className="font-semibold">{formatTimeHHMM(pref.pref1_start_time)}–{formatTimeHHMM(pref.pref1_end_time)}</span></div>
                      {pref.pref2_start_time && pref.pref2_end_time && (
                        <div>Pref 2: <span className="font-semibold">{formatTimeHHMM(pref.pref2_start_time)}–{formatTimeHHMM(pref.pref2_end_time)}</span></div>
                      )}
                      <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                        Off: {formatShortDay(pref.pref_day_off_1)}, {formatShortDay(pref.pref_day_off_2)}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {canEdit && (
                    <Link to={`/schedule/new?week=${offer.week_start}`} className="btn-secondary">
                      Edit Offer & Preferences
                    </Link>
                  )}
                  <Link to={`/matches?week=${offer.week_start}`} className="btn-secondary">
                    View Matches
                  </Link>
                  {['published', 'matched', 'draft'].includes(offer.status) && (
                    <button onClick={() => handleWithdraw(offer)} className="text-xs font-semibold text-red-600 hover:underline px-3 py-2">
                      Withdraw Offer
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
