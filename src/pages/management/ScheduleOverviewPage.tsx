import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchAllOffersForManagement } from '../../services/managementService';
import { WeekSelector } from '../../components/WeekSelector';
import { OfferStatusBadge } from '../../components/StatusBadge';
import { formatShortDay, formatTimeHHMM, getMondayISO } from '../../utils/schedule';

export function ScheduleOverviewPage() {
  const [weekStart, setWeekStart] = useState(getMondayISO());
  const [search, setSearch] = useState('');
  const [offers, setOffers] = useState<Awaited<ReturnType<typeof fetchAllOffersForManagement>>>([]);

  useEffect(() => {
    fetchAllOffersForManagement(weekStart).then(setOffers).catch(() => {});
  }, [weekStart]);

  const filtered = offers.filter((o) =>
    `${o.profile?.first_name || ''} ${o.profile?.last_name || ''} ${o.start_time}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">Schedule Overview</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">All employee schedule offers for the selected week.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <WeekSelector value={weekStart} onChange={setWeekStart} />
        <div>
          <label className="label-text">Filter by employee or hour</label>
          <input className="input-field" placeholder="Search name or time…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="space-y-2">
        {filtered.map((o) => (
          <div key={o.id} className="card p-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <div>
              <div className="font-bold">{o.profile?.first_name} {o.profile?.last_name}</div>
              <div className="text-xs text-slate-500">
                {formatTimeHHMM(o.start_time)}–{formatTimeHHMM(o.end_time)} {o.is_overnight ? '(Overnight)' : ''} · Off: {[o.day_off_1, o.day_off_2, o.day_off_3].filter((day): day is string => Boolean(day)).map(formatShortDay).join(', ')} · {o.profile?.weekly_hours ?? 40}h contract
              </div>
            </div>
            <OfferStatusBadge status={o.status} />
          </div>
        ))}
        {filtered.length === 0 && <div className="card p-6 text-sm text-slate-500 text-center">No offers published for this week.</div>}
      </div>
    </div>
  );
}
