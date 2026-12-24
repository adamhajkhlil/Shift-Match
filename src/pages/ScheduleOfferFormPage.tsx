import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { WeekSelector } from '../components/WeekSelector';
import { fetchMyOffersAndPrefs, upsertOfferAndPreferences } from '../services/scheduleService';
import {
  formatTimeHHMM,
  getMondayISO,
  getWeekDays,
  validateShiftSpan,
  validateSelectedDaysOff,
  timeToMinutes,
} from '../utils/schedule';
import { friendlyErrorMessage } from '../utils/errors';

function addMinutesToClock(time: string, minutes: number): string {
  const total = (timeToMinutes(time) + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function ScheduleOfferFormPage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const weeklyHours = profile?.weekly_hours === 28 ? 28 : 40;
  const expectedSpan = weeklyHours === 28 ? 420 : 540;
  const breakMins = weeklyHours === 28 ? 0 : 60;
  const requiredDaysOff = weeklyHours === 28 ? 3 : 2;

  const [weekStart, setWeekStart] = useState(params.get('week') || getMondayISO());
  const [offerId, setOfferId] = useState<string | undefined>(undefined);
  const [startTime, setStartTime] = useState('13:00');
  const [endTime, setEndTime] = useState(profile?.weekly_hours === 28 ? '20:00' : '22:00');
  const [breakStartTime, setBreakStartTime] = useState('17:00');
  const [dayOff1, setDayOff1] = useState('');
  const [dayOff2, setDayOff2] = useState('');
  const [dayOff3, setDayOff3] = useState('');
  const [notes, setNotes] = useState('');

  const [pref1Start, setPref1Start] = useState('09:00');
  const [pref1End, setPref1End] = useState(profile?.weekly_hours === 28 ? '16:00' : '18:00');
  const [enablePref2, setEnablePref2] = useState(false);
  const [pref2Start, setPref2Start] = useState('06:00');
  const [pref2End, setPref2End] = useState(profile?.weekly_hours === 28 ? '13:00' : '15:00');
  const [enablePref3, setEnablePref3] = useState(false);
  const [pref3Start, setPref3Start] = useState('14:00');
  const [pref3End, setPref3End] = useState(profile?.weekly_hours === 28 ? '21:00' : '23:00');
  const [prefDayOff1, setPrefDayOff1] = useState('');
  const [prefDayOff2, setPrefDayOff2] = useState('');
  const [prefDayOff3, setPrefDayOff3] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weekDays = getWeekDays(weekStart);

  useEffect(() => {
    if (!user) return;
    fetchMyOffersAndPrefs(user.id).then(({ offers, preferences }) => {
      const existing = offers.find((o) => o.week_start === weekStart);
      if (existing) {
        setOfferId(existing.id);
        setStartTime(formatTimeHHMM(existing.start_time));
        setEndTime(formatTimeHHMM(existing.end_time));
        setBreakStartTime(existing.break_start_time ? formatTimeHHMM(existing.break_start_time) : addMinutesToClock(formatTimeHHMM(existing.start_time), 240));
        setDayOff1(existing.day_off_1);
        setDayOff2(existing.day_off_2);
        setDayOff3(existing.day_off_3 || '');
        setNotes(existing.notes || '');
        const p = preferences.find((pr) => pr.offer_id === existing.id);
        if (p) {
          setPref1Start(formatTimeHHMM(p.pref1_start_time));
          setPref1End(formatTimeHHMM(p.pref1_end_time));
          setEnablePref2(Boolean(p.pref2_start_time && p.pref2_end_time));
          if (p.pref2_start_time) setPref2Start(formatTimeHHMM(p.pref2_start_time));
          if (p.pref2_end_time) setPref2End(formatTimeHHMM(p.pref2_end_time));
          setEnablePref3(Boolean(p.pref3_start_time && p.pref3_end_time));
          if (p.pref3_start_time) setPref3Start(formatTimeHHMM(p.pref3_start_time));
          if (p.pref3_end_time) setPref3End(formatTimeHHMM(p.pref3_end_time));
          setPrefDayOff1(p.pref_day_off_1);
          setPrefDayOff2(p.pref_day_off_2);
          setPrefDayOff3(p.pref_day_off_3 || '');
        }
      } else {
        setOfferId(undefined);
        setStartTime('13:00');
        setEndTime(weeklyHours === 28 ? '20:00' : '22:00');
        setBreakStartTime('17:00');
        setPref1Start('09:00'); setPref1End(weeklyHours === 28 ? '16:00' : '18:00');
        setPref2Start('06:00'); setPref2End(weeklyHours === 28 ? '13:00' : '15:00');
        setPref3Start('14:00'); setPref3End(weeklyHours === 28 ? '21:00' : '23:00');
        const days = getWeekDays(weekStart);
        setDayOff1(days[5].iso); // Saturday default
        setDayOff2(days[6].iso); // Sunday default
        setDayOff3(weeklyHours === 28 ? days[4].iso : '');
        setPrefDayOff1(days[5].iso);
        setPrefDayOff2(days[6].iso);
        setPrefDayOff3(weeklyHours === 28 ? days[4].iso : '');
      }
    });
  }, [user, weekStart, weeklyHours]);

  const offerValidation = validateShiftSpan(startTime, endTime, expectedSpan, breakMins);
  const breakOffsetMinutes = (timeToMinutes(breakStartTime) - timeToMinutes(startTime) + 1440) % 1440;
  const breakTimeValid = weeklyHours === 28 || (breakOffsetMinutes >= 60 && breakOffsetMinutes <= 480);
  const breakEndTime = addMinutesToClock(breakStartTime, 60);
  const pref1Validation = validateShiftSpan(pref1Start, pref1End, expectedSpan, breakMins);
  const pref2Validation = enablePref2
    ? validateShiftSpan(pref2Start, pref2End, expectedSpan, breakMins)
    : { valid: true, durationMinutes: expectedSpan, paidMinutes: expectedSpan - breakMins, isOvernight: false };
  const pref3Validation = enablePref3
    ? validateShiftSpan(pref3Start, pref3End, expectedSpan, breakMins)
    : { valid: true, durationMinutes: expectedSpan, paidMinutes: expectedSpan - breakMins, isOvernight: false };

  const handleSave = async (status: 'draft' | 'published', e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setError(null);

    if (!offerValidation.valid) return setError(`Current offer: ${offerValidation.error}`);
    if (!breakTimeValid) return setError('Choose a 1-hour lunch break that starts at least 1 hour after your shift begins and finishes before your shift ends.');
    const selectedOffDays = [dayOff1, dayOff2, ...(requiredDaysOff === 3 ? [dayOff3] : [])];
    const offDaysCheck = validateSelectedDaysOff(weekStart, selectedOffDays, requiredDaysOff);
    if (!offDaysCheck.valid) return setError(offDaysCheck.error || 'Invalid days off.');

    if (!pref1Validation.valid) return setError(`Preference 1: ${pref1Validation.error}`);
    if (enablePref2 && !pref2Validation.valid) return setError(`Preference 2: ${pref2Validation.error}`);
    if (enablePref3 && !pref3Validation.valid) return setError(`Preference 3: ${pref3Validation.error}`);

    const selectedPrefOffDays = [prefDayOff1, prefDayOff2, ...(requiredDaysOff === 3 ? [prefDayOff3] : [])];
    const prefDaysCheck = validateSelectedDaysOff(weekStart, selectedPrefOffDays, requiredDaysOff);
    if (!prefDaysCheck.valid) return setError(prefDaysCheck.error || 'Invalid preferred days off.');

    setSaving(true);
    try {
      await upsertOfferAndPreferences({
        userId: user.id,
        offerId,
        weekStart,
        startTime,
        endTime,
        breakStartTime: weeklyHours === 40 ? breakStartTime : null,
        dayOff1,
        dayOff2,
        dayOff3: requiredDaysOff === 3 ? dayOff3 : null,
        status,
        notes,
        pref1StartTime: pref1Start,
        pref1EndTime: pref1End,
        pref2StartTime: enablePref2 ? pref2Start : null,
        pref2EndTime: enablePref2 ? pref2End : null,
        pref3StartTime: enablePref3 ? pref3Start : null,
        pref3EndTime: enablePref3 ? pref3End : null,
        prefDayOff1,
        prefDayOff2,
        prefDayOff3: requiredDaysOff === 3 ? prefDayOff3 : null,
      });
      navigate(status === 'published' ? `/matches?week=${weekStart}` : '/schedule');
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="space-y-5 max-w-2xl" onSubmit={(e) => handleSave('published', e)}>
      <div>
        <h1 className="text-2xl font-bold">{offerId ? 'Edit Weekly Schedule Offer' : 'Create Weekly Schedule Offer'}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {weeklyHours === 28 ? '28h contract: four 7-hour shifts, no lunch break, and three days off.' : `40h contract: five 8-hour paid shifts, with a 1-hour break (9-hour shift span) and two days off.`} Choose your days off separately for each week. Overnight shifts are supported.
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="card p-5 space-y-4">
        <WeekSelector value={weekStart} onChange={setWeekStart} pastWeeks={0} futureWeeks={12} />
      </div>

      {/* SECTION A: CURRENT OFFER */}
      <div className="card p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold">A. Current Schedule (My Offer)</h2>
          <p className="text-xs text-slate-500">The schedule you currently have and are willing to trade for this entire week. The same shift time applies on every working day.</p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="label-text" htmlFor="offerStart">Start time</label>
            <input id="offerStart" type="time" className="input-field" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
          </div>
          <div>
            <label className="label-text" htmlFor="offerEnd">End time</label>
            <input id="offerEnd" type="time" className="input-field" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
          </div>
        </div>
        <p className={`text-xs font-medium ${offerValidation.valid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
          {offerValidation.valid
            ? `Valid ${(offerValidation.durationMinutes / 60).toFixed(0)}h shift (${(offerValidation.paidMinutes / 60).toFixed(0)}h paid${breakMins ? ` + ${breakMins}m break` : ' · no lunch break'})${offerValidation.isOvernight ? ' · Overnight shift across midnight' : ''}`
            : offerValidation.error}
        </p>

        {weeklyHours === 40 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-2">
            <label className="label-text" htmlFor="breakStartTime">1-hour lunch break starts at</label>
            <input id="breakStartTime" type="time" className="input-field" value={breakStartTime} onChange={(e) => setBreakStartTime(e.target.value)} required />
            <p className={`text-xs font-medium ${breakTimeValid ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
              {breakTimeValid ? `Lunch break: ${formatTimeHHMM(breakStartTime)}–${formatTimeHHMM(breakEndTime)} (60 minutes)` : 'The lunch break must fit completely inside your 9-hour shift.'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">Colleagues will see this exact break time when viewing your offer or a potential match.</p>
          </div>
        )}
        {weeklyHours === 28 && <p className="text-xs text-slate-600 dark:text-slate-300">28-hour contracts do not include a lunch break.</p>}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label-text" htmlFor="dayOff1">Day off 1</label>
            <select id="dayOff1" className="input-field" value={dayOff1} onChange={(e) => setDayOff1(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>
          <div>
            <label className="label-text" htmlFor="dayOff2">Day off 2</label>
            <select id="dayOff2" className="input-field" value={dayOff2} onChange={(e) => setDayOff2(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>
          {requiredDaysOff === 3 && <div>
            <label className="label-text" htmlFor="dayOff3">Day off 3</label>
            <select id="dayOff3" className="input-field" value={dayOff3} onChange={(e) => setDayOff3(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>}
        </div>

        <div>
          <label className="label-text" htmlFor="notes">Optional note</label>
          <input id="notes" className="input-field" placeholder="e.g., Prefer morning swaps if possible" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      {/* SECTION B: PREFERRED SCHEDULES */}
      <div className="card p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold">B. Preferred Schedule (What I Want)</h2>
          <p className="text-xs text-slate-500">Choose up to three preferred shift schedules, ranked in order. Preference 1 has the highest priority.</p>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-brand-700 dark:text-brand-300">Preference 1 (Primary)</div>
          <div className="grid grid-cols-2 gap-4">
            <input type="time" className="input-field" value={pref1Start} onChange={(e) => setPref1Start(e.target.value)} required aria-label="Preference 1 start time" />
            <input type="time" className="input-field" value={pref1End} onChange={(e) => setPref1End(e.target.value)} required aria-label="Preference 1 end time" />
          </div>
          {!pref1Validation.valid && <p className="text-xs text-red-600">{pref1Validation.error}</p>}
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input type="checkbox" checked={enablePref2} onChange={(e) => setEnablePref2(e.target.checked)} className="rounded" />
            Add Preference 2 (Alternative working hours)
          </label>
          {enablePref2 && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <input type="time" className="input-field" value={pref2Start} onChange={(e) => setPref2Start(e.target.value)} required aria-label="Preference 2 start time" />
                <input type="time" className="input-field" value={pref2End} onChange={(e) => setPref2End(e.target.value)} required aria-label="Preference 2 end time" />
              </div>
              {!pref2Validation.valid && <p className="text-xs text-red-600">{pref2Validation.error}</p>}
            </>
          )}
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
            <input type="checkbox" checked={enablePref3} onChange={(e) => setEnablePref3(e.target.checked)} className="rounded" />
            Add Preference 3 (Third choice)
          </label>
          {enablePref3 && (
            <>
              <div className="grid grid-cols-2 gap-4">
                <input type="time" className="input-field" value={pref3Start} onChange={(e) => setPref3Start(e.target.value)} required aria-label="Preference 3 start time" />
                <input type="time" className="input-field" value={pref3End} onChange={(e) => setPref3End(e.target.value)} required aria-label="Preference 3 end time" />
              </div>
              {!pref3Validation.valid && <p className="text-xs text-red-600">{pref3Validation.error}</p>}
            </>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div>
            <label className="label-text" htmlFor="prefDayOff1">Preferred day off 1</label>
            <select id="prefDayOff1" className="input-field" value={prefDayOff1} onChange={(e) => setPrefDayOff1(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>
          <div>
            <label className="label-text" htmlFor="prefDayOff2">Preferred day off 2</label>
            <select id="prefDayOff2" className="input-field" value={prefDayOff2} onChange={(e) => setPrefDayOff2(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>
          {requiredDaysOff === 3 && <div>
            <label className="label-text" htmlFor="prefDayOff3">Preferred day off 3</label>
            <select id="prefDayOff3" className="input-field" value={prefDayOff3} onChange={(e) => setPrefDayOff3(e.target.value)} required>
              {weekDays.map((d) => <option key={d.iso} value={d.iso}>{d.dayName} ({d.iso})</option>)}
            </select>
          </div>}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <button type="submit" disabled={saving} className="btn-primary flex-1 py-3">
          {saving ? 'Publishing…' : 'Publish & Find Matches'}
        </button>
        <button type="button" disabled={saving} onClick={(e) => handleSave('draft', e)} className="btn-secondary">
          Save as Draft
        </button>
      </div>
    </form>
  );
}
