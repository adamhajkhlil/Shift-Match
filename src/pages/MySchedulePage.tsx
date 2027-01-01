import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { fetchMyOffersAndPrefs, withdrawOffer } from '../services/scheduleService';
import type { SchedulePreferences, WeeklyOffer } from '../types/database';
import { OfferStatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { formatBreakWindow, formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';
import { fetchPermanentSchedulePreferences, savePermanentSchedulePreferences, type PermanentSchedulePreferences } from '../services/scheduleService';

export function MySchedulePage() {
  const { user, profile } = useAuth();
  const [offers, setOffers] = useState<WeeklyOffer[]>([]);
  const [prefs, setPrefs] = useState<SchedulePreferences[]>([]);
  const [filter, setFilter] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permanentDraft, setPermanentDraft] = useState({ pref1_start_time: '00:00', pref1_end_time: '09:00', pref2_start_time: '13:00', pref2_end_time: '22:00', pref3_start_time: '', pref3_end_time: '' });
  const [savingPermanent, setSavingPermanent] = useState(false);
  const [showPermanent, setShowPermanent] = useState(false);
  const [permanentMessage, setPermanentMessage] = useState<string | null>(null);

  const currentMonday = getMondayISO();

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await fetchMyOffersAndPrefs(user.id);
      setOffers(data.offers);
      setPrefs(data.preferences);
      const savedPermanent = await fetchPermanentSchedulePreferences(user.id);
      if (savedPermanent) setPermanentDraft({ pref1_start_time: savedPermanent.pref1_start_time.slice(0,5), pref1_end_time: savedPermanent.pref1_end_time.slice(0,5), pref2_start_time: savedPermanent.pref2_start_time?.slice(0,5) || '', pref2_end_time: savedPermanent.pref2_end_time?.slice(0,5) || '', pref3_start_time: savedPermanent.pref3_start_time?.slice(0,5) || '', pref3_end_time: savedPermanent.pref3_end_time?.slice(0,5) || '' });
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [user]);

  const savePermanent = async () => {
    if (!user) return;
    if (!permanentDraft.pref1_start_time || !permanentDraft.pref1_end_time) { setError('Add your first permanent preferred shift time.'); return; }
    if (Boolean(permanentDraft.pref2_start_time) !== Boolean(permanentDraft.pref2_end_time) || Boolean(permanentDraft.pref3_start_time) !== Boolean(permanentDraft.pref3_end_time)) { setError('Complete both start and end times for each optional preference.'); return; }
    setSavingPermanent(true); setError(null); setPermanentMessage(null);
    try {
      const payload: PermanentSchedulePreferences = { user_id: user.id, ...permanentDraft, pref2_start_time: permanentDraft.pref2_start_time || null, pref2_end_time: permanentDraft.pref2_end_time || null, pref3_start_time: permanentDraft.pref3_start_time || null, pref3_end_time: permanentDraft.pref3_end_time || null };
      await savePermanentSchedulePreferences(payload); setPermanentMessage('Permanent preferences saved. You will be alerted only when a colleague on your weekly contract publishes one of these exact shifts.');
    } catch (err) { setError(friendlyErrorMessage(err)); } finally { setSavingPermanent(false); }
  };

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
            Manage your weekly offers, preferred shifts, and all swap requests in one place.
          </p>
        </div>
        <Link to="/schedule/new" className="btn-primary">+ Add Weekly Offer</Link>
      </div>

      <section className="card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div><h2 className="font-bold text-base">Permanent preferred shift times</h2><p className="text-sm text-slate-500">Save your ongoing preferences and get notified only about exact shift matches on your weekly contract.</p></div>
          <button type="button" className="btn-secondary" aria-expanded={showPermanent} onClick={() => setShowPermanent((v) => !v)}>{showPermanent ? 'Hide Preferences' : 'Manage Permanent Preferences'}</button>
        </div>
        {showPermanent && <div className="space-y-4 pt-2">
        <div><h2 className="font-bold text-base">Permanent preferred shift times</h2><p className="text-sm text-slate-500 mt-1">Set the exact shift schedules you always prefer. They stay saved across weeks. You will only be alerted when a colleague on the same weekly contract publishes that exact start and end time.</p></div>
        {[1,2,3].map((n) => {
          const startKey = `pref${n}_start_time` as keyof typeof permanentDraft;
          const endKey = `pref${n}_end_time` as keyof typeof permanentDraft;
          return <div key={n} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm"><span className="label-text">Preference {n} · Start</span><input type="time" className="input-field" value={permanentDraft[startKey]} onChange={(e) => setPermanentDraft((v) => ({ ...v, [startKey]: e.target.value }))} required={n === 1} /></label>
            <label className="text-sm"><span className="label-text">Preference {n} · End</span><input type="time" className="input-field" value={permanentDraft[endKey]} onChange={(e) => setPermanentDraft((v) => ({ ...v, [endKey]: e.target.value }))} required={n === 1} /></label>
          </div>;
        })}
        {permanentMessage && <p className="text-sm text-emerald-600">{permanentMessage}</p>}
        <button type="button" onClick={() => void savePermanent()} disabled={savingPermanent} className="btn-primary">{savingPermanent ? 'Saving…' : 'Save Permanent Preferences'}</button>
        </div>}
      </section>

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
          description="Publish your current shift and up to three preferred schedules to let ShiftMatch find reciprocal matches automatically."
          action={<Link to="/schedule/new" className="btn-primary">Create Weekly Offer</Link>}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((offer) => {
            const pref = prefs.find((p) => p.offer_id === offer.id);
            const canEdit = true; // Owners can edit their own offer even after it is marked Completed.
            return (
              <div key={offer.id} className="card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-base">{formatWeekRange(offer.week_start)}</h2>
                    <p className="text-xs font-semibold text-brand-600 dark:text-brand-300">{profile?.weekly_hours ?? 40} hours/week contract</p>
                    <p className="text-xs text-slate-500">Monday {offer.week_start} – Sunday {offer.week_end}</p>
                  </div>
                  <OfferStatusBadge status={offer.status} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
                    <div className="text-xs font-semibold uppercase text-slate-500 mb-1">Offering</div>
                    <div className="font-bold">
                      {formatTimeHHMM(offer.start_time)}–{formatTimeHHMM(offer.end_time)}
                      {offer.is_overnight && <span className="ml-2 text-xs text-indigo-600 dark:text-indigo-300">Overnight</span>}
                    </div>
                    {formatBreakWindow(offer.break_start_time) && <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Lunch break: {formatBreakWindow(offer.break_start_time)}</div>}
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      Off: {[offer.day_off_1, offer.day_off_2, offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
                    </div>
                  </div>

                  {pref && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800 p-3 text-slate-900 dark:text-white">
                      <div className="text-xs font-semibold uppercase tracking-wide text-brand-800 dark:text-brand-100 mb-1">Wanting</div>
                      <div className="text-sm text-slate-900 dark:text-white">Pref 1: <span className="font-semibold">{formatTimeHHMM(pref.pref1_start_time)}–{formatTimeHHMM(pref.pref1_end_time)}</span></div>
                      {pref.pref2_start_time && pref.pref2_end_time && (
                        <div className="text-sm text-slate-700 dark:text-slate-100">Pref 2: <span className="font-semibold">{formatTimeHHMM(pref.pref2_start_time)}–{formatTimeHHMM(pref.pref2_end_time)}</span></div>
                      )}
                      {pref.pref3_start_time && pref.pref3_end_time && (
                        <div className="text-sm text-slate-700 dark:text-slate-100">Pref 3: <span className="font-semibold">{formatTimeHHMM(pref.pref3_start_time)}–{formatTimeHHMM(pref.pref3_end_time)}</span></div>
                      )}
                      <div className="text-xs text-slate-600 dark:text-slate-200 mt-0.5">
                        Off: {[pref.pref_day_off_1, pref.pref_day_off_2, pref.pref_day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}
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
                  {offer.status !== 'withdrawn' && (
                    <button onClick={() => handleWithdraw(offer)} className="text-xs font-semibold text-red-600 hover:underline px-3 py-2">
                      Cancel Offer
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
