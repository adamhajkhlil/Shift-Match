import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { WeekSelector } from '../components/WeekSelector';
import { EmptyState } from '../components/EmptyState';
import { createSwapRequestFromOffer, fetchPublishedOffers, type MarketplaceOffer } from '../services/matchService';
import { getOrCreatePrivateConversation } from '../services/messageService';
import { addDaysISO, formatBreakWindow, formatShortDay, formatTimeHHMM, formatWeekRange, getMondayISO } from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';
import { PersonAvatar } from '../components/PersonAvatar';
import { fetchPermanentSchedulePreferences } from '../services/scheduleService';

export function OfferMarketplacePage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [weekStart, setWeekStart] = useState(params.get('week') || localStorage.getItem('shiftmatch-selected-week') || addDaysISO(getMondayISO(), 7));
  const [offers, setOffers] = useState<MarketplaceOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyOffer, setBusyOffer] = useState<string | null>(null);
  const [contactingOffer, setContactingOffer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preferredRanges, setPreferredRanges] = useState<Array<[string, string]>>([]);
  const [contractFilter, setContractFilter] = useState<'all' | '28' | '40'>('all');
  const [timeFilter, setTimeFilter] = useState<'all' | 'morning' | 'afternoon' | 'evening' | 'overnight' | 'preferred'>('all');

  useEffect(() => {
    localStorage.setItem('shiftmatch-selected-week', weekStart);
    setParams({ week: weekStart }, { replace: true });
  }, [weekStart, setParams]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void fetchPermanentSchedulePreferences(user.id).then((p) => { if (active && p) setPreferredRanges([[p.pref1_start_time,p.pref1_end_time],[p.pref2_start_time || '',p.pref2_end_time || ''],[p.pref3_start_time || '',p.pref3_end_time || '']].filter(([a,b]) => Boolean(a && b)) as Array<[string,string]>); }).catch(() => undefined);
    const load = async () => {
      try {
        const rows = await fetchPublishedOffers(weekStart, user.id, profile?.weekly_hours ?? 40);
        if (active) { setOffers(rows); setError(null); }
      } catch (err) {
        if (active) setError(friendlyErrorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    };
    setLoading(true);
    void load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 20000);
    return () => { active = false; window.clearInterval(poll); };
  }, [user, weekStart, profile?.weekly_hours]);

  const contactPublisher = async (offer: MarketplaceOffer) => {
    if (!offer.profile?.id) return;
    setContactingOffer(offer.id);
    setError(null);
    try {
      const conversationId = await getOrCreatePrivateConversation(offer.profile.id);
      navigate(`/messages/${conversationId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setContactingOffer(null);
    }
  };

  const requestSwap = async (offer: MarketplaceOffer) => {
    if (!offer.can_request_same_contract) return;
    setBusyOffer(offer.id);
    setError(null);
    try {
      const swapId = await createSwapRequestFromOffer(offer.id);
      navigate(`/swaps/${swapId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusyOffer(null);
    }
  };

  const filteredOffers = offers.filter((offer) => {
    if (contractFilter !== 'all' && String(offer.profile?.weekly_hours ?? 40) !== contractFilter) return false;
    if (timeFilter === 'all') return true;
    if (timeFilter === 'preferred') return preferredRanges.some(([from,to]) => from <= offer.start_time && to > offer.start_time);
    if (timeFilter === 'overnight') return offer.is_overnight;
    const hour = Number(offer.start_time.slice(0, 2));
    if (timeFilter === 'morning') return hour >= 5 && hour < 12 && !offer.is_overnight;
    if (timeFilter === 'afternoon') return hour >= 12 && hour < 18 && !offer.is_overnight;
    return (hour >= 18 || hour < 5) && !offer.is_overnight;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Published Swap Offers</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Browse available employee offers for {formatWeekRange(weekStart)}. Select an offer to send its owner a swap request.</p>
        </div>
        <div className="w-full sm:w-72"><WeekSelector value={weekStart} onChange={setWeekStart} /></div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
        <Link to="/matches" className="btn-secondary">Matches</Link>
        <Link to="/swaps" className="btn-secondary">My Swap Requests</Link>
        <Link to="/swaps?view=completed" className="btn-secondary">Successful Swaps</Link>
        </div>
        <select aria-label="Filter offers by weekly contract" className="input-field w-auto py-2" value={contractFilter} onChange={(e) => setContractFilter(e.target.value as typeof contractFilter)}><option value="all">All weekly contracts</option><option value="40">40 hours/week</option><option value="28">28 hours/week</option></select>
        <select aria-label="Filter offers by shift time" className="input-field w-auto py-2" value={timeFilter} onChange={(e) => setTimeFilter(e.target.value as typeof timeFilter)}><option value="all">All shift times</option><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option><option value="overnight">Overnight</option><option value="preferred" disabled={preferredRanges.length === 0}>My preferred times</option></select>
      </div>
      {error && <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
      {loading ? <p className="text-sm text-slate-500">Loading published offers…</p> : filteredOffers.length === 0 ? (
        <EmptyState title={offers.length === 0 ? "No published offers for this week" : "No offers match this shift-time filter"} description={offers.length === 0 ? "Try another week, or publish your own schedule so colleagues can request a swap." : "Choose All shift times or a different filter to see more offers."} action={offers.length === 0 ? <Link to="/schedule/new" className="btn-primary">Publish My Schedule</Link> : undefined} />
      ) : (
        <div className="space-y-3">
          {filteredOffers.map((offer) => (
            <article key={offer.id} className="card p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2"><PersonAvatar name={(offer.profile?.first_name || "") + " " + (offer.profile?.last_name || "")} avatarUrl={offer.profile?.avatar_url} size="lg" onClick={offer.is_own_offer ? undefined : () => void contactPublisher(offer)} />{offer.is_own_offer ? <span className="font-bold">{offer.profile?.first_name} {offer.profile?.last_name}</span> : <button type="button" onClick={() => void contactPublisher(offer)} className="font-bold text-left hover:text-brand-600">{offer.profile?.first_name} {offer.profile?.last_name}</button>}</div>
                  <div className="text-xs text-slate-500">{offer.is_own_offer ? 'Your published offer' : 'Published offer'} · {offer.profile?.weekly_hours ?? 40}h/week · Week of {formatWeekRange(offer.week_start)}</div>
                </div>
                  <span className="rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 px-2.5 py-1 text-xs font-semibold">Available</span>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                <div className="text-lg font-bold">{formatTimeHHMM(offer.start_time)}–{formatTimeHHMM(offer.end_time)}</div>
                {formatBreakWindow(offer.break_start_time) && <div className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-200">1-hour lunch break: {formatBreakWindow(offer.break_start_time)}</div>}
                <div className="text-xs text-slate-600 dark:text-slate-400">Days off: {[offer.day_off_1, offer.day_off_2, offer.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')}</div>
              </div>
              {offer.publisher_prefers_this_time && <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">Publisher marked this as a permanent preferred shift time</p>}
              {offer.notes && <p className="text-sm text-slate-600 dark:text-slate-300">{offer.notes}</p>}
              {offer.is_own_offer ? (
                <p className="text-sm font-medium text-brand-700 dark:text-brand-300">This offer is published and visible to your colleagues.</p>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <button type="button" className="btn-secondary" disabled={contactingOffer !== null} onClick={() => void contactPublisher(offer)}>
                    {contactingOffer === offer.id ? 'Opening chat…' : 'Message Publisher'}
                  </button>
                  <button type="button" className="btn-primary" disabled={busyOffer !== null || !offer.can_request_same_contract} onClick={() => void requestSwap(offer)}>
                    {busyOffer === offer.id ? 'Sending request…' : offer.can_request_same_contract ? 'Select Offer & Request Swap' : 'Different contract — cannot select'}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
