import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';

type DayStatus = 'Présent' | 'Absent' | 'Congé payé' | 'Congé maladie' | 'Repos';
type DayEntry = { date: string; status: DayStatus; shiftStart: string; shiftEnd: string; worked: string; delay: string; night?: string; overtime125?: string; overtime200?: string };
type Settings = {
  hourlyRate: number; baseMonthlyHours: number; presence: number; transport: number; attendance: number;
  flexibility: number; interpretationCap: number; cnss: number; css: number; sundayRate: number;
  ticketValue: number; ticketMode: 'manual' | 'auto'; manualTickets: number; minutesKpi: number;
  qualityKpi: number; interpretationPercent: number; plannedLlsHours: number; plannedExtraHours: number; llsHoursAuto: boolean;
  exceptionalBonus: number; otherDeductions: number; paidLeaveHours: number; sickLeaveHours: number;
  irppMode: 'estimate' | 'manual'; manualIrpp: number; familyDeduction: number;
};
type SavedState = { days: DayEntry[]; settings: Settings; period: string };
const KEY = 'shiftmatch-pay-simulator-v1';
const defaults: Settings = {
  hourlyRate: 4.902, baseMonthlyHours: 173.333, presence: 2.08, transport: 10, attendance: 25,
  flexibility: 45, interpretationCap: 1000, cnss: 9.68, css: 0.45, sundayRate: 1,
  ticketValue: 7.5, ticketMode: 'manual', manualTickets: 22, minutesKpi: 93, qualityKpi: 100,
  interpretationPercent: 100, plannedLlsHours: 160, plannedExtraHours: 0, llsHoursAuto: true, exceptionalBonus: 0,
  otherDeductions: 0, paidLeaveHours: 0, sickLeaveHours: 0, irppMode: 'estimate', manualIrpp: 0, familyDeduction: 0,
};
const money = (n: number) => new Intl.NumberFormat('fr-TN', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(Number.isFinite(n) ? n : 0);
const parseTimeParts = (value: string) => {
  const parts = String(value || '0:0').split(':');
  const h = Number.parseInt(parts[0] || '0', 10);
  const m = Number.parseInt(parts[1] || '0', 10);
  return { h: Number.isFinite(h) ? Math.max(0, h) : 0, m: Number.isFinite(m) ? Math.max(0, Math.min(59, m)) : 0 };
};
const hours = (v: string) => { const { h, m } = parseTimeParts(v); return h + m / 60; };
const mins = (v: string) => { const { h, m } = parseTimeParts(v); return h * 60 + m; };
const scheduledNetMinutes = (d: DayEntry) => {
  if (d.status === 'Repos') return 0;
  const start = mins(d.shiftStart || '08:00');
  const end = mins(d.shiftEnd || '17:00');
  const span = (end - start + 1440) % 1440;
  return Math.max(0, span - (span > 7 * 60 ? 60 : 0)); // 40h shifts include a 1h break; 28h shifts do not
};
const timeFromMins = (n: number) => { const x = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
const iso = (d: Date) => d.toISOString().slice(0, 10);
function makeDays(period = '2026-12'): DayEntry[] {
  const result: DayEntry[] = [];
  const [year, month] = period.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 2, 1));
  const end = new Date(Date.UTC(year, month, 0));
  for (let d = start; d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = iso(d); const dow = d.getUTCDay(); const sunday = dow === 0; const saturday = dow === 6;
    result.push({ date, status: sunday || saturday ? 'Repos' : 'Présent', shiftStart: '08:00', shiftEnd: '17:00', worked: sunday || saturday ? '00:00' : '08:00', delay: '00:00' });
  }
  return result;
}
const defaultState: SavedState = { days: makeDays(), settings: defaults, period: '2026-12' };
function completeDays(days: DayEntry[], period: string): DayEntry[] {
  const byDate = new Map(days.map(day => [day.date, day]));
  for (const day of makeDays(period)) if (!byDate.has(day.date)) byDate.set(day.date, day);
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}
// Actual taxable salary / IRPP pairs transcribed from the available payslips:
 // April–September 2026 and December 2026. October and November payslips were not available.
const historicalIrppPoints = [
  { taxable: 1747.746, irpp: 247.479 },
  { taxable: 1835.601, irpp: 228.725 },
  { taxable: 1857.608, irpp: 272.104 },
  { taxable: 1915.122, irpp: 284.979 },
  { taxable: 2019.753, irpp: 308.646 },
  { taxable: 2081.850, irpp: 322.479 },
  { taxable: 2266.891, irpp: 364.188 },
].sort((a,b)=>a.taxable-b.taxable);
function historicalIrpp(taxable: number) {
  const points = historicalIrppPoints;
  if (taxable <= points[0].taxable) return Math.max(0, points[0].irpp);
  if (taxable >= points[points.length-1].taxable) {
    const a=points[points.length-2], b=points[points.length-1];
    return Math.max(0, b.irpp + (taxable-b.taxable)*(b.irpp-a.irpp)/(b.taxable-a.taxable));
  }
  const upper=points.findIndex(p=>p.taxable>=taxable), a=points[upper-1], b=points[upper];
  return Math.max(0, a.irpp+(taxable-a.taxable)*(b.irpp-a.irpp)/(b.taxable-a.taxable));
}
function normalizeTimeSegment(value: string, max: number) {
  const digits = value.replace(/\\D/g, '').slice(0, 2);
  if (!digits) return '';
  return String(Math.min(max, Number(digits))).padStart(2, '0');
}
function TimeField({ label, value, onChange, maxHour = 99, className = '' }: {
  label: string; value: string; onChange: (value: string) => void; maxHour?: number; className?: string;
}) {
  const activeSegment = useRef<'hour' | 'minute' | null>(null);
  const [hour, setHour] = useState(() => String(parseTimeParts(value).h).padStart(2, '0'));
  const [minute, setMinute] = useState(() => String(parseTimeParts(value).m).padStart(2, '0'));
  useEffect(() => {
    const parts = parseTimeParts(value);
    if (activeSegment.current !== 'hour') setHour(String(parts.h).padStart(2, '0'));
    if (activeSegment.current !== 'minute') setMinute(String(parts.m).padStart(2, '0'));
  }, [value]);
  const publish = (h: string, m: string) => onChange((h || '0') + ':' + (m || '0'));
  return <label className={'block min-w-0 '+className}>
    <span className="text-[10px] uppercase text-amber-300">{label}</span>
    <div className="mt-1 flex items-center gap-1.5">
      <input aria-label={label+' hours'} title="Hours" className="input-field py-2 text-center tabular-nums" style={{width:'3.5rem'}} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={2} value={hour} onFocus={e=>{activeSegment.current='hour';e.currentTarget.select();}} onChange={e=>{const next=e.target.value.replace(/\\D/g,'').slice(0,2);setHour(next);publish(next,minute);}} onBlur={()=>{const next=normalizeTimeSegment(hour,maxHour);setHour(next);publish(next,minute);activeSegment.current=null;}}/>
      <span className="font-bold text-slate-300">:</span>
      <input aria-label={label+' minutes'} title="Minutes" className="input-field py-2 text-center tabular-nums" style={{width:'3.5rem'}} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={2} value={minute} onFocus={e=>{activeSegment.current='minute';e.currentTarget.select();}} onChange={e=>{const next=e.target.value.replace(/\\D/g,'').slice(0,2);setMinute(next);publish(hour,next);}} onBlur={()=>{const next=normalizeTimeSegment(minute,59);setMinute(next);publish(hour,next);activeSegment.current=null;}}/>
    </div>
  </label>;
}
function firstAvailableDayOfWeek(days: DayEntry[], date: string) {
  const key = weekKey(date);
  return days.filter(d => weekKey(d.date) === key).sort((a, b) => a.date.localeCompare(b.date))[0]?.date;
}
function weekKey(date: string) { const d=new Date(date+'T12:00:00Z'); const day=(d.getUTCDay()+6)%7; d.setUTCDate(d.getUTCDate()-day); return iso(d); }
function isNationalHoliday(date: string) { return ['2026-03-20','2026-03-21','2026-05-27','2026-05-28','2026-05-01','2026-07-25','2026-08-25','2026-12-17'].includes(date); }
function scheduledWorkMinutes(day: DayEntry) { const {h:sh,m:sm}=parseTimeParts(day.shiftStart||'08:00'); const {h:eh,m:em}=parseTimeParts(day.shiftEnd||'17:00'); let span=eh*60+em-(sh*60+sm); if(span<0) span+=1440; return Math.max(0,span-(span>7*60?60:0)); }
function automaticOvertime(day: DayEntry) { return day.status==='Présent' ? Math.max(0,mins(day.worked)-scheduledWorkMinutes(day))/60 : 0; }
function automaticNightHours(day: DayEntry) {
 if(day.status!=='Présent'||mins(day.worked)<=0)return 0;
 const {h:sh,m:sm}=parseTimeParts(day.shiftStart||'08:00'); const {h:eh,m:em}=parseTimeParts(day.shiftEnd||'17:00');
 const scheduledStart=sh*60+sm; let end=eh*60+em; if(end<=scheduledStart)end+=1440;
 const hasMealBreak=end-scheduledStart>7*60;
 const start=scheduledStart+mins(day.delay);
 const breakStart=scheduledStart+240, breakEnd=breakStart+60;
 const actualEnd=Math.min(end,start+mins(day.worked)+(hasMealBreak?60:0)); let total=0;
 for(let t=start;t<actualEnd;t++){const m=((t%1440)+1440)%1440;if((m>=1320||m<360)&&(!hasMealBreak||t<breakStart||t>=breakEnd))total++;}
 return total/60;
}
function dateLabel(date: string) { return new Intl.DateTimeFormat('fr-TN', { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(date + 'T12:00:00Z')); }
function Field({ label, value, onChange, suffix, step = '0.01', min = '0' }: { label: string; value: number; onChange: (v:number)=>void; suffix?:string; step?:string; min?:string }) {
  return <label className="block min-w-0"><span className="label-text">{label}</span><div className="flex items-center gap-2"><input className="input-field" type="number" min={min} step={step} value={value} onChange={e=>onChange(Number(e.target.value))}/>{suffix && <span className="text-xs text-slate-500 whitespace-nowrap">{suffix}</span>}</div></label>;
}
function Stat({ label, value, accent = 'text-slate-900 dark:text-white', hint }: {label:string;value:string;accent?:string;hint?:string}) {
  return <div className="card p-4"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className={'mt-2 text-xl sm:text-2xl font-bold tabular-nums '+accent}>{value}</div>{hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}</div>;
}
export function PaySimulatorPage() {
  const { user, profile } = useAuth();
  const [tab, setTab] = useState<'dashboard'|'pointage'|'settings'>('dashboard');
  const [state, setState] = useState<SavedState>(defaultState);
  const [monthlyRecords, setMonthlyRecords] = useState<SavedState[]>([]);
  const [yearStatsYear, setYearStatsYear] = useState('2026');
  const [annualInsightsOpen, setAnnualInsightsOpen] = useState(false);
  const [filter, setFilter] = useState<'all'|'tp'|'lls'|'late'|'sunday'>('all');
  const [saved, setSaved] = useState(true);
  const [manualSaving, setManualSaving] = useState(false);
  const [recoveringCloud, setRecoveringCloud] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [, setHistory] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setCloudReady(false);
    setSaved(false);
    if (!user?.id || !supabase) { setCloudError('Sign in to sync your pay simulator online.'); setCloudReady(true); return () => { active = false; }; }
    (async () => {
      const { data, error } = await supabase.from('pay_simulator_months').select('period_key,payload').eq('user_id', user.id).order('period_key', { ascending: false });
      if (!active) return;
      if (error) {
        let backup: SavedState | null = null;
        try { const raw = localStorage.getItem(KEY + ':' + user.id); if (raw) backup = JSON.parse(raw) as SavedState; } catch { /* ignore invalid backup */ }
        if (backup) setState({ ...defaultState, ...backup, settings: { ...defaults, ...(backup.settings || {}) } });
        setCloudError('Cloud load failed: ' + error.message + (backup ? ' · Local backup restored; use Save now when online.' : ''));
        setSaved(false); setCloudReady(true); return;
      }
      const rows = data || [];
      setHistory(rows.map((row: any) => String(row.period_key)));
      const loadedRecords = rows.filter((row: any) => row.payload).map((row: any) => { const payload = row.payload as SavedState; const period = String(row.period_key); return { ...payload, period, days: completeDays(payload.days || [], period) }; });
      setMonthlyRecords(loadedRecords);
      const current = rows.find((row: any) => row.period_key === defaultState.period);
      if (current?.payload) {
        const payload = current.payload as SavedState;
        setState({ ...defaultState, ...payload, days: completeDays(payload.days || [], defaultState.period), settings: { ...defaults, ...(payload.settings || {}) } });
        setCloudError('');
      } else {
        let legacy: SavedState | null = null;
        for (const key of [KEY + ':' + user.id, KEY + ':device']) {
          try { const raw = localStorage.getItem(key); if (raw) { legacy = JSON.parse(raw) as SavedState; break; } } catch { /* ignore malformed legacy cache */ }
        }
        if (legacy) setState({ ...defaultState, ...legacy, days: completeDays(legacy.days || [], legacy.period || defaultState.period), settings: { ...defaults, ...(legacy.settings || {}) } });
        else setState(defaultState);
        setCloudError('');
      }
      setCloudReady(true);
    })();
    return () => { active = false; };
  }, [user?.id]);
  useEffect(() => {
    if (!cloudReady || !user?.id || !supabase) return;
    const client = supabase;
    const accountId = user.id;
    setSaved(false);
    try { localStorage.setItem(KEY + ':' + accountId, JSON.stringify(state)); } catch { /* cloud remains the primary store */ }
    const timer = window.setTimeout(async () => {
      const periodStart = state.period + '-01';
      const lastDay = new Date(Number(state.period.slice(0,4)), Number(state.period.slice(5,7)), 0).getDate();
      const periodEnd = state.period + '-' + String(lastDay).padStart(2, '0');
      const { error } = await client.from('pay_simulator_months').upsert({
        user_id: accountId, period_key: state.period, period_start: periodStart,
        period_end: periodEnd, payload: state, updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,period_key' });
      if (error) { setCloudError('Cloud save failed: ' + error.message); setSaved(false); }
      else { setCloudError(''); setHistory(items => Array.from(new Set([state.period, ...items])).sort().reverse()); setMonthlyRecords(items => [...items.filter(item => item.period !== state.period), state]); setSaved(true); }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [state, user?.id, cloudReady]);
  const saveAndRefresh = async () => {
    if (!user?.id || !supabase) { setSaved(false); setCloudError('Sign in to save online.'); return; }
    setManualSaving(true); setSaved(false);
    try {
      const periodStart = state.period + '-01';
      const lastDay = new Date(Number(state.period.slice(0,4)), Number(state.period.slice(5,7)), 0).getDate();
      const periodEnd = state.period + '-' + String(lastDay).padStart(2, '0');
      const { error } = await supabase.from('pay_simulator_months').upsert({ user_id:user.id, period_key:state.period, period_start:periodStart, period_end:periodEnd, payload:state, updated_at:new Date().toISOString() }, { onConflict:'user_id,period_key' });
      if (error) throw error;
      try { localStorage.setItem(KEY + ':' + user.id, JSON.stringify(state)); } catch { /* cloud save succeeded */ }
      setCloudError(''); setHistory(items => Array.from(new Set([state.period, ...items])).sort().reverse()); setMonthlyRecords(items => [...items.filter(item => item.period !== state.period), state]); setSaved(true);
    } catch (error) {
      setCloudError('Manual cloud save failed: ' + (error instanceof Error ? error.message : String(error)));
      setSaved(false);
      try { localStorage.setItem(KEY + ':' + user.id, JSON.stringify(state)); } catch { /* storage unavailable */ }
    } finally { setManualSaving(false); }
  };
  const recoverFromCloud = async () => {
    if (!user?.id || !supabase) { setCloudError('Sign in to recover your saved cloud data.'); return; }
    if (!window.confirm('Recover the saved pointage and settings from your account? Any unsaved changes on this screen will be replaced.')) return;
    setRecoveringCloud(true); setSaved(false);
    try {
      const { data, error } = await supabase.from('pay_simulator_months').select('payload').eq('user_id', user.id).eq('period_key', state.period).maybeSingle();
      if (error) throw error;
      if (!data?.payload) throw new Error('No saved cloud record exists for ' + state.period + '.');
      const payload = data.payload as SavedState;
      setState({ ...defaultState, ...payload, period: state.period, settings: { ...defaults, ...(payload.settings || {}) } });
      setCloudError(''); setSaved(true);
    } catch (error) {
      setCloudError('Cloud recovery failed: ' + (error instanceof Error ? error.message : String(error))); setSaved(false);
    } finally { setRecoveringCloud(false); }
  };
  const selectPayrollMonth = (period: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || period === state.period) return;
    const existing = monthlyRecords.find(record => record.period === period);
    setState(existing ? { ...defaultState, ...existing, period, days: completeDays(existing.days || [], period), settings: { ...defaults, ...(existing.settings || {}) } } : { ...defaultState, period, days: makeDays(period), settings: { ...state.settings } });
    setCloudError(''); setSaved(false);
  };
  const updateSettings = (patch: Partial<Settings>) => setState(s => ({ ...s, settings: { ...s.settings, ...patch } }));
  const updateDay = (date: string, patch: Partial<DayEntry>) => setState(s => ({ ...s, days: s.days.map(d => d.date === date ? { ...d, ...patch } : d) }));
  const setScheduledTime = (date: string, field: 'shiftStart' | 'shiftEnd', time: string) => {
    setState(s => {
      const key = weekKey(date);
      const isWeekTemplate = firstAvailableDayOfWeek(s.days, date) === date;
      return { ...s, days: s.days.map(d => {
        if (d.date !== date && (!isWeekTemplate || weekKey(d.date) !== key)) return d;
        return { ...d, [field]: time };
      }) };
    });
  };
  const updateDuration = (date: string, field: 'worked' | 'delay', value: string) => updateDay(date, { [field]: value });
  const totals = useMemo(() => {
    const s = state.settings;
    const [periodYear, periodMonth] = state.period.split('-').map(Number);
    const tpStart = iso(new Date(Date.UTC(periodYear, periodMonth - 2, 23)));
    const tpEnd = iso(new Date(Date.UTC(periodYear, periodMonth - 1, 22)));
    const llsStart = iso(new Date(Date.UTC(periodYear, periodMonth - 2, 1)));
    const llsEnd = iso(new Date(Date.UTC(periodYear, periodMonth - 1, 0)));
    const tpDays = state.days.filter(d => d.date >= tpStart && d.date <= tpEnd);
    const llsDays = state.days.filter(d => d.date >= llsStart && d.date <= llsEnd);
    const sum = (arr: DayEntry[], key: keyof DayEntry) => arr.reduce((a,d) => a + (key === 'worked' && d.status !== 'Présent' ? 0 : hours(String(d[key] || '00:00'))), 0);
    const worked = sum(tpDays, 'worked');
    const night = tpDays.reduce((total,d) => total + automaticNightHours(d), 0);
    const overtimeRows = tpDays.map(d => ({ day:d, overtime: d.status === 'Présent' ? automaticOvertime(d) : 0 }));
    const hs125 = overtimeRows.filter(x => !isNationalHoliday(x.day.date)).reduce((a,x)=>a+x.overtime,0);
    // National-holiday work is paid at 200% total: the normal 100% base is already included,
    // so add one further hourly-rate for every hour actually worked on the holiday.
    const holidayWorkedHours = tpDays.filter(d => isNationalHoliday(d.date) && d.status === 'Présent').reduce((a,d) => a + hours(d.worked), 0);
    const hs200 = 0;
    const delayMins = tpDays.reduce((a,d)=>a+mins(d.delay),0);
    const absenceRows = tpDays.map(day => {
      const scheduledMinutes = scheduledNetMinutes(day);
      const workedMinutes = day.status === 'Présent' ? mins(day.worked) : 0;
      const missingMinutes = day.status === 'Absent' ? scheduledMinutes
        : day.status === 'Présent' ? Math.max(0, scheduledMinutes - workedMinutes) : 0;
      return { date: day.date, status: day.status, scheduledMinutes, workedMinutes, missingMinutes };
    }).filter(day => day.missingMinutes > 0);
    const absences = tpDays.filter(d=>d.status==='Absent').length;
    const partialAbsenceDays = absenceRows.filter(day => day.status === 'Présent').length;
    const absenceMinutes = absenceRows.reduce((total, day) => total + day.missingMinutes, 0);
    const llsWorked = sum(llsDays, 'worked');
    // LLS target is the sum of scheduled net hours in the calendar month,
    // including scheduled time on absence days, and excluding Rest days.
    const llsPlannedHours = llsDays.reduce((total, day) => total + scheduledNetMinutes(day) / 60, 0);
    const llsPlannedDays = llsDays.filter(day => scheduledNetMinutes(day) > 0).length;
    const contractRatio = profile?.weekly_hours === 28 ? 0.7 : 1;
    const contractInterpretationCap = s.interpretationCap * contractRatio;
    const llsCompletion = llsPlannedHours > 0 ? Math.min(1, llsWorked / llsPlannedHours) : 0;
    const base = worked * s.hourlyRate;
    const flexWeekRows = Array.from({length:4},(_,i)=>tpDays.filter(d=>{const dt=new Date(d.date+'T12:00:00Z'); const week=Math.floor((dt.getTime()-new Date(tpStart+'T12:00:00Z').getTime())/(7*86400000)); return week===i;}));
    const flexWeekEligibility = flexWeekRows.map(week => {
      const weekDelay = week.reduce((total, day) => total + mins(day.delay), 0);
      const hasAbsence = week.some(day => day.status === 'Absent');
      const hasWorkShortfallOver30 = week.some(day => day.status === 'Présent' && scheduledNetMinutes(day) > 0 && scheduledNetMinutes(day) - mins(day.worked) > 30);
      return { eligible: weekDelay <= 5 && !hasAbsence && !hasWorkShortfallOver30, weekDelay, hasAbsence, hasWorkShortfallOver30 };
    });
    const flexWeeks = flexWeekEligibility.filter(week => week.eligible).length;
    const flex = flexWeeks * s.flexibility;
    // The 25 DT attendance premium is forfeited if flexibility is affected, monthly delay exceeds 30 minutes, or any worked day has more than 30 minutes of unaccounted shortfall.
    const hasDailyShortfallOver30 = tpDays.some(d => d.status === 'Présent' && scheduledNetMinutes(d) - (mins(d.worked) + mins(d.delay)) > 30);
    const attendanceEligible = flexWeeks === 4 && delayMins <= 30 && !hasDailyShortfallOver30;
    const presencePremium = s.presence * contractRatio;
    const transport = tpDays.some(d=>d.status==='Présent') ? s.transport * contractRatio : 0;
    const attendance = attendanceEligible ? s.attendance : 0;
    // The objectives premium combines two equal KPI components and scales with contract hours.
    const objectiveTarget = 103.248 * contractRatio;
    const minutesBonus = s.minutesKpi > 91 ? objectiveTarget : 0;
    const qualityBonus = objectiveTarget * Math.max(0,Math.min(100,s.qualityKpi)) / 100;
    const objectivesBonus = minutesBonus + qualityBonus;
    // Interpretation premium is prorated both by attended LLS hours and the editable interpretation KPI.
    const interpretation = contractInterpretationCap * llsCompletion * Math.max(0,Math.min(100,s.interpretationPercent))/100;
    const nightBonus = night * s.hourlyRate * .5;
    const overtime = hs125 * s.hourlyRate * .25 + holidayWorkedHours * s.hourlyRate;
    const paidLeave = s.paidLeaveHours * s.hourlyRate; const sickLeave = s.sickLeaveHours * s.hourlyRate;
    const sunday = tpDays.filter(d=>new Date(d.date+'T12:00:00Z').getUTCDay()===0 && hours(d.worked)>0).length * 20;
    const plannedExtraPay = Math.max(0,s.plannedExtraHours) * s.hourlyRate;
    const gross = base + plannedExtraPay + presencePremium + transport + attendance + flex + objectivesBonus + interpretation + nightBonus + overtime + paidLeave + sickLeave + sunday + s.exceptionalBonus;
    const cnss = gross * s.cnss / 100;
    const tickets = (s.ticketMode === 'auto' ? tpDays.filter(d=>d.status==='Présent' && hours(d.worked)>0).length : Math.max(0,Math.floor(s.manualTickets))) * s.ticketValue;
    const taxable = Math.max(0, gross - cnss + tickets);
    const irpp = s.irppMode === 'manual' ? Math.max(0,s.manualIrpp) : historicalIrpp(taxable);
    const css = taxable * s.css / 100;
    const net = gross - cnss - irpp - css - s.otherDeductions;
    return { worked,night,hs125,hs200,holidayWorkedHours,delayMins,absences,partialAbsenceDays,absenceMinutes,absenceRows,flexWeeks,flexWeekEligibility,flex,base,plannedExtraPay,presence:presencePremium,attendanceEligible,hasDailyShortfallOver30,transport,attendance,minutesBonus,qualityBonus,objectivesBonus,interpretation,interpretationCap:contractInterpretationCap,llsPlannedDays,llsPlannedHours,llsCompletion,nightBonus,overtime,paidLeave,sickLeave,sunday,gross,cnss,tickets,taxable,irpp,css,net,totalCompensation:net+tickets,llsWorked,llsDays:llsDays.length,tpDays:tpDays.length };
  }, [state]);
  const yearlyStats = useMemo(() => {
    const records = [state, ...monthlyRecords.filter(record => record.period !== state.period)];
    const byDate = new Map<string, DayEntry>();
    records.forEach(record => record.days.forEach(day => { if (day.date.startsWith(yearStatsYear + '-') && !byDate.has(day.date)) byDate.set(day.date, day); }));
    const days = Array.from(byDate.values());
    const monthHours = Array.from({length:12},(_,index)=>({month:index, hours:days.filter(day=>Number(day.date.slice(5,7))===index+1 && day.status==='Présent').reduce((sum,day)=>sum+hours(day.worked),0)}));
    return { days:days.length, workedHours:days.filter(day=>day.status==='Présent').reduce((sum,day)=>sum+hours(day.worked),0), workedDays:days.filter(day=>day.status==='Présent'&&hours(day.worked)>0).length, nightHours:days.reduce((sum,day)=>sum+automaticNightHours(day),0), absences:days.filter(day=>day.status==='Absent').length, delayMinutes:days.reduce((sum,day)=>sum+mins(day.delay),0), monthHours };
  }, [monthlyRecords, state, yearStatsYear]);
  const filteredDays = state.days.filter(d => {
    const [py, pm] = state.period.split('-').map(Number);
    const tpStart = iso(new Date(Date.UTC(py, pm - 2, 23)));
    const tpEnd = iso(new Date(Date.UTC(py, pm - 1, 22)));
    const llsStart = iso(new Date(Date.UTC(py, pm - 2, 1)));
    const llsEnd = iso(new Date(Date.UTC(py, pm - 1, 0)));
    if (filter==='tp') return d.date>=tpStart && d.date<=tpEnd;
    if (filter==='lls') return d.date>=llsStart && d.date<=llsEnd;
    if (filter==='late') return mins(d.delay)>0;
    if (filter==='sunday') return new Date(d.date+'T12:00:00Z').getUTCDay()===0;
    return true;
  });
  const setTabButton = (key: typeof tab, label: string) => <button type="button" onClick={()=>setTab(key)} className={'rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors '+(tab===key?'bg-amber-400 text-slate-950 shadow':'bg-slate-800 text-slate-300 hover:bg-slate-700')}>{label}</button>;
  const restore = () => { if (window.confirm('Restore all simulator settings and pointage to defaults?')) setState(defaultState); };
  const resetPointage = () => { if (window.prompt('This permanently replaces all daily pointage entries in this period. Type RESET to continue:') === 'RESET') setState(s=>({...s,days:makeDays(s.period)})); };
  const fmt = (n:number) => money(n)+' DT';
  return <div className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div className="space-y-3"><div><Link to="/" className="text-xs text-amber-300 hover:underline">← Back to ShiftMatch</Link><p className="mt-2 text-xs uppercase tracking-[.22em] text-amber-400">ShiftMatch · Personal finance tool</p><h1 className="text-2xl sm:text-3xl font-bold text-white">Pay Simulator</h1></div><section className="rounded-2xl border-2 border-amber-400 bg-gradient-to-r from-amber-950/90 to-slate-900 p-4 sm:p-5 shadow-lg shadow-amber-950/20"><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-xs font-black uppercase tracking-[.16em] text-amber-300">Important · Start here</p><h2 className="mt-1 text-lg sm:text-xl font-extrabold text-white">Import your CCMS time records</h2><p className="mt-1 text-sm leading-relaxed text-slate-200">Take photos of your CCMS records and ShiftMatch will automatically read and add your working times to daily pointage. Your salary, bonuses and work statistics will then be calculated from those imported hours. This avoids entering every day by hand and helps keep your payroll data complete.</p></div><Link to="/pay-simulator/ccms-import" className="inline-flex shrink-0 items-center justify-center rounded-xl bg-amber-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow">Import CCMS photos →</Link></div></section><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><button type="button" onClick={saveAndRefresh} disabled={!cloudReady||manualSaving||!user?.id} className="rounded-xl border border-amber-500/50 bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">{manualSaving?"Saving…":"Save & refresh"}</button><button type="button" onClick={recoverFromCloud} disabled={!cloudReady||recoveringCloud||manualSaving||!user?.id} className="rounded-xl border border-sky-700/60 bg-sky-950/60 px-4 py-2 text-xs font-semibold text-sky-200 disabled:opacity-50">{recoveringCloud?"Recovering…":"Recover from cloud"}</button></div>{(!saved||manualSaving||cloudError)&&<div role="status" className={"rounded-full border px-3 py-1.5 text-xs "+(cloudError?"border-red-700/60 bg-red-950/50 text-red-300":"border-slate-700 bg-slate-900 text-slate-300")}>{!user?.id?"Sign in required":!cloudReady?"Loading cloud data…":manualSaving?"Saving to your account…":cloudError||"Saving…"}</div>}</div></div>
     <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Pay summary</div><div className="mt-1 font-semibold text-white">TP · {new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(Number(state.period.slice(0,4)), Number(state.period.slice(5,7))-2, 23, 12)))} – {new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(state.period+'-22T12:00:00Z'))} <span className="text-slate-500">|</span> LLS · {new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(Number(state.period.slice(0,4)), Number(state.period.slice(5,7))-2, 1, 12)))}</div></div><div className="text-left sm:text-right"><div className="text-xs text-slate-400">Estimated bank transfer</div><div className="text-2xl font-bold text-amber-300 tabular-nums">{fmt(totals.net)}</div><button type="button" onClick={()=>setAnnualInsightsOpen(open=>!open)} aria-expanded={annualInsightsOpen} className="mt-2 rounded-lg border border-amber-500/50 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-200">{annualInsightsOpen?'Hide annual insights':'View annual insights'}</button></div></div></div>
    <div className="flex flex-col items-center gap-3"><div className="w-full text-center"><div className="text-[11px] font-semibold uppercase tracking-[.2em] text-slate-500">Payroll month</div><div className="mt-2 flex items-center justify-center gap-2"><button type="button" aria-label="Previous payroll month" onClick={()=>{const [y,m]=state.period.split('-').map(Number);selectPayrollMonth(iso(new Date(Date.UTC(y,m-2,1))).slice(0,7));}} className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200">‹</button><input aria-label="Payroll month" type="month" value={state.period} onChange={e=>selectPayrollMonth(e.target.value)} className="input-field max-w-[190px] text-center text-base font-bold"/><button type="button" aria-label="Next payroll month" onClick={()=>{const [y,m]=state.period.split('-').map(Number);selectPayrollMonth(iso(new Date(Date.UTC(y,m,1))).slice(0,7));}} className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200">›</button></div></div><div className="flex flex-wrap items-center justify-center gap-2">{setTabButton('dashboard','▦ Dashboard')}{setTabButton('pointage','◷ Pointage')}{setTabButton('settings','⚙ KPI & Paramètres')}</div></div>
     {annualInsightsOpen&&<section className="rounded-2xl border border-amber-500/20 bg-slate-900 p-4 space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-[11px] font-semibold uppercase tracking-[.2em] text-amber-400">Annual insights</div><h2 className="mt-1 text-lg font-bold text-white">Your work year at a glance</h2><p className="text-xs text-slate-400">Based on saved daily pointage. Missing months are not estimated.</p></div><select aria-label="Statistics year" value={yearStatsYear} onChange={e=>setYearStatsYear(e.target.value)} className="input-field w-28"><option>2025</option><option>2026</option><option>2027</option><option>2028</option></select></div><div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><div className="rounded-xl bg-slate-950/70 p-3"><div className="text-[10px] uppercase text-slate-500">Worked hours</div><div className="mt-1 text-xl font-bold text-amber-300">{yearlyStats.workedHours.toFixed(1)} h</div></div><div className="rounded-xl bg-slate-950/70 p-3"><div className="text-[10px] uppercase text-slate-500">Days worked</div><div className="mt-1 text-xl font-bold text-white">{yearlyStats.workedDays}</div></div><div className="rounded-xl bg-slate-950/70 p-3"><div className="text-[10px] uppercase text-slate-500">Night hours</div><div className="mt-1 text-xl font-bold text-violet-300">{yearlyStats.nightHours.toFixed(1)} h</div></div><div className="rounded-xl bg-slate-950/70 p-3"><div className="text-[10px] uppercase text-slate-500">Absences</div><div className="mt-1 text-xl font-bold text-white">{yearlyStats.absences}</div></div></div><div><div className="mb-2 flex items-center justify-between text-xs"><span className="font-semibold text-slate-300">Hours by calendar month</span><span className="text-slate-500">{yearlyStats.days} unique dated entries</span></div><div className="grid grid-cols-12 items-end gap-1.5 h-24">{yearlyStats.monthHours.map(item=><div key={item.month} className="flex h-full flex-col items-center justify-end gap-1"><div title={item.hours.toFixed(1)+' hours'} className="w-full rounded-t bg-amber-400/80 min-h-0.5" style={{height:(Math.max(0,item.hours)/(Math.max(1,...yearlyStats.monthHours.map(x=>x.hours)))*100)+'%'}}/><span className="text-[9px] text-slate-500">{'JFMAMJJASOND'[item.month]}</span></div>)}</div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500"><span>Accumulated delay: <b className="text-slate-300">{timeFromMins(yearlyStats.delayMinutes)}</b></span><span>Saved month records: <b className="text-slate-300">{monthlyRecords.length}</b></span></div></div></section>}
    {tab==='dashboard' && <div className="space-y-5">
      <div className="grid grid-cols-2 xl:grid-cols-3 gap-3"><Stat label="Net à payer · virement" value={fmt(totals.net)} accent="text-amber-300" hint="After estimated deductions"/><Stat label="Rémunération totale" value={fmt(totals.totalCompensation)} accent="text-emerald-300" hint="Net + restaurant tickets"/><Stat label="Total brut" value={fmt(totals.gross)} /><Stat label="Prime LLS · interprétariat" value={fmt(totals.interpretation)} accent="text-violet-300"/><Stat label="Flexibilité TP" value={fmt(totals.flex)} accent="text-sky-300" hint={totals.flexWeeks+'/4 qualifying weeks'}/><Stat label="Tickets restaurant" value={fmt(totals.tickets)} accent="text-emerald-300" hint={Math.floor(totals.tickets/state.settings.ticketValue)+' tickets'}/></div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-3"><h2 className="font-bold text-white">Bulletin de paie simulé</h2><p className="text-xs text-slate-500">Gains calculés à partir du pointage et des paramètres.</p>
          {[['Salaire de base TP',totals.base],['Heures planifiées supplémentaires · 100%',totals.plannedExtraPay],['Prime de présence',totals.presence],['Prime de transport',totals.transport],["Prime d’assiduité",totals.attendance],['Prime de flexibilité TP',totals.flex],['Prime objectifs LLS · qualité + minutes',totals.objectivesBonus],['Prime interprétariat LLS · proratisée',totals.interpretation],['Majoration de nuit (150% total)',totals.nightBonus],['Majoration heures supplémentaires · 125%',totals.hs125 * state.settings.hourlyRate * .25],['Majoration jours fériés · +100% (200% total)',totals.holidayWorkedHours * state.settings.hourlyRate],['Congés payés',totals.paidLeave],['Congés maladie payés',totals.sickLeave],['Prime dimanche',totals.sunday],['Autres primes',state.settings.exceptionalBonus]].map(([label,value])=><div key={String(label)} className="flex justify-between gap-3 border-b border-slate-800 pb-2 text-sm"><span className="text-slate-400">{label}</span><b className="tabular-nums text-slate-100">{fmt(Number(value))}</b></div>)}
          <div className="flex justify-between pt-1 font-bold"><span>TOTAL BRUT</span><span className="text-amber-300">{fmt(totals.gross)}</span></div>
        </section>
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-3"><h2 className="font-bold text-white">Retenues & net</h2>
          {[['Retenue C.N.S.S.',-totals.cnss],['Tickets restaurant · avantage',totals.tickets],['Salaire imposable estimé',totals.taxable],['IRPP mensuel estimé',-totals.irpp],['CSS / contribution',-totals.css],['Autres retenues',-state.settings.otherDeductions]].map(([label,value])=><div key={String(label)} className="flex justify-between gap-3 border-b border-slate-800 pb-2 text-sm"><span className="text-slate-400">{label}</span><b className="tabular-nums">{fmt(Number(value))}</b></div>)}
          <div className="flex justify-between pt-2 font-bold"><span>NET À PAYER (VIREMENT)</span><span className="text-amber-300">{fmt(totals.net)}</span></div><div className="rounded-xl bg-amber-400/10 p-3 text-xs text-amber-100">Rémunération globale avec tickets restaurant : <b>{fmt(totals.totalCompensation)}</b></div>
          <p className="text-xs leading-relaxed text-slate-500">IRPP estimate is interpolated from available actual taxable-salary / IRPP payslip pairs (April–September and December 2026). October and November payslips are not yet available. It is an empirical estimate, not the official tax formula; use Manual IRPP to correct a month when you have the payslip.</p>
        </section>
      </div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><h2 className="font-bold text-white">Pointage overview</h2><div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm"><div><div className="text-slate-400">TP worked</div><b className="text-white">{timeFromMins(Math.round(totals.worked*60))}</b></div><div><div className="text-slate-400">Night hours</div><b className="text-white">{timeFromMins(Math.round(totals.night*60))}</b></div><div><div className="text-slate-400">Cumulative delay</div><b className={totals.delayMins>30?'text-red-400':'text-emerald-300'}>{timeFromMins(totals.delayMins)}</b></div><div><div className="text-slate-400">Full absence days</div><b className={totals.absences>0?'text-red-300':'text-white'}>{totals.absences}</b></div></div><div className="mt-3 rounded-xl border border-red-900/50 bg-red-950/20 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm text-red-200">Missing scheduled work</b><b className="text-lg tabular-nums text-red-200">{timeFromMins(totals.absenceMinutes)}</b></div><p className="mt-1 text-xs text-slate-300">{totals.absences} full absence day(s) · {totals.partialAbsenceDays} partially missed day(s)</p>{totals.absenceRows.length ? <div className="mt-2 space-y-1">{totals.absenceRows.map(day=><div key={day.date} className="flex flex-wrap justify-between gap-2 border-t border-red-900/40 pt-1 text-xs"><span className="text-slate-200">{dateLabel(day.date)} · {day.status==='Absent'?'Absent':'Worked '+timeFromMins(day.workedMinutes)+' / '+timeFromMins(day.scheduledMinutes)}</span><b className="tabular-nums text-red-200">-{timeFromMins(day.missingMinutes)}</b></div>)}</div>:<p className="mt-2 text-xs text-emerald-300">No absent or partially missed scheduled time recorded.</p>}</div><button className="mt-4 btn-secondary border-slate-700 bg-slate-800 text-slate-200" onClick={()=>setTab('pointage')}>Edit pointage</button></div>
    </div>}
    {tab==='pointage' && <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h2 className="font-bold">Daily pointage · TP payroll cycle</h2><Link to="/pay-simulator/ccms-import" className="rounded-xl border border-amber-500/50 bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950">Import from CCMS photos</Link></div><p className="text-xs text-slate-500 mt-1">Import actual working times from CCMS into your daily pointage. These imported hours automatically power your TP salary, bonuses and work statistics. No need to enter each day manually.</p></div><details className="group"><summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700"><span>More actions</span><span className="text-slate-500 transition-transform group-open:rotate-180">⌄</span></summary><div className="mt-2 rounded-xl border border-red-900/50 bg-red-950/20 p-3"><p className="mb-2 text-xs text-slate-400">Destructive action · requires typing RESET.</p><button type="button" className="rounded-lg border border-red-900 bg-red-950/50 px-3 py-2 text-xs font-semibold text-red-300" onClick={resetPointage}>Reset all pointage…</button></div></details></div>
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-700 bg-slate-950/70 p-3">
        {(() => { const [py,pm]=state.period.split('-').map(Number); const start=iso(new Date(Date.UTC(py,pm-2,23))); const end=iso(new Date(Date.UTC(py,pm-1,22))); const tp=state.days.filter(d=>d.date>=start&&d.date<=end); const scheduled=tp.reduce((a,d)=>a+scheduledNetMinutes(d),0); const actual=tp.reduce((a,d)=>a+mins(d.worked),0); const credited=tp.reduce((a,d)=>a+mins(d.worked)+mins(d.delay),0); const delta=credited-scheduled; return <><div><div className="text-[11px] text-slate-400">TP scheduled</div><b className="text-lg text-white tabular-nums">{timeFromMins(scheduled)}</b></div><div><div className="text-[11px] text-slate-400">TP actually worked</div><b className="text-lg text-white tabular-nums">{timeFromMins(actual)}</b></div><div><div className="text-[11px] text-slate-400">Difference · worked + late − planned</div><b className={'text-lg tabular-nums '+(delta<0?'text-red-400':delta>0?'text-emerald-300':'text-white')}>{delta>0?'+':delta<0?'-':''}{timeFromMins(Math.abs(delta))}</b></div><div><div className="text-[11px] text-slate-400">Days in TP cycle</div><b className="text-lg text-white tabular-nums">{tp.length}</b></div></>; })()}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">{([['all','All (52d)'],['tp','TP'],['lls','LLS'],['late','Delays'],['sunday','Sundays']] as const).map(([key,label])=><button key={key} onClick={()=>setFilter(key)} className={'rounded-full px-3 py-1.5 text-xs font-semibold '+(filter===key?'bg-amber-400 text-slate-950':'bg-slate-800 text-slate-300')}>{label}</button>)}</div></div>
      <div className="space-y-2">{filteredDays.map(d=>{const dow=new Date(d.date+'T12:00:00Z').getUTCDay();const isSunday=dow===0;const [py,pm]=state.period.split('-').map(Number);const start=iso(new Date(Date.UTC(py,pm-2,23)));const end=iso(new Date(Date.UTC(py,pm-1,22)));const llsStart=iso(new Date(Date.UTC(py,pm-2,1)));const llsEnd=iso(new Date(Date.UTC(py,pm-1,0)));const inTp=d.date>=start&&d.date<=end;const inLls=d.date>=llsStart&&d.date<=llsEnd;const tag=inTp?'TP':inLls?'LLS':'';return <div key={d.date} className={'rounded-xl border p-3 '+(isSunday?'border-amber-500/40 bg-amber-950/20':'border-slate-800 bg-slate-900')}><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 min-w-[135px]"><b className="text-sm">{dateLabel(d.date)}</b><span className="rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">{inTp&&inLls?'LLS+TP':tag||'—'}</span>{isSunday&&<span className="rounded-md bg-amber-400/20 px-2 py-1 text-[10px] text-amber-300">DIM</span>}</div><select className="input-field max-w-[155px] py-2" value={d.status} onChange={e=>updateDay(d.date,{status:e.target.value as DayStatus,...(e.target.value!=='Présent'?{worked:'00:00'}:{})})}>{(['Présent','Absent','Congé payé','Congé maladie','Repos'] as DayStatus[]).map(v=><option key={v}>{v}</option>)}</select></div><div className="mt-3 grid grid-cols-2 gap-2">
<TimeField label={'Scheduled start'+(firstAvailableDayOfWeek(state.days,d.date)===d.date?' · sets week default':' · editable')} value={d.shiftStart || '08:00'} maxHour={23} onChange={value=>setScheduledTime(d.date,'shiftStart',value)}/>
<TimeField label={'Scheduled end'+(firstAvailableDayOfWeek(state.days,d.date)===d.date?' · sets week default':' · editable')} value={d.shiftEnd || '17:00'} maxHour={23} onChange={value=>setScheduledTime(d.date,'shiftEnd',value)}/>
<TimeField label="Actual worked · HH:MM" value={d.worked || '00:00'} onChange={value=>updateDuration(d.date,'worked',value)}/>
<TimeField label="Late · HH:MM" value={d.delay || '00:00'} className={mins(d.delay)>0?'[&_input]:text-red-400':''} onChange={value=>updateDuration(d.date,'delay',value)}/>
</div><div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-950/70 px-3 py-2 text-xs"><span className="text-slate-400">Scheduled net: <b className="text-slate-100 tabular-nums">{timeFromMins(scheduledNetMinutes(d))}</b></span><span className="text-slate-400">Actually worked: <b className="text-slate-100 tabular-nums">{timeFromMins(mins(d.worked))}</b></span><span className="text-slate-400">Difference: <b className={'tabular-nums '+(mins(d.worked)+mins(d.delay)-scheduledNetMinutes(d)<0?'text-red-400':mins(d.worked)+mins(d.delay)-scheduledNetMinutes(d)>0?'text-emerald-300':'text-slate-100')}>{mins(d.worked)+mins(d.delay)-scheduledNetMinutes(d)>0?'+':mins(d.worked)+mins(d.delay)-scheduledNetMinutes(d)<0?'-':''}{timeFromMins(Math.abs(mins(d.worked)+mins(d.delay)-scheduledNetMinutes(d)))}</b></span></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400"><span>Night 150%: <b className="text-slate-200">{timeFromMins(automaticNightHours(d)*60)}</b></span><span>HS 125%: <b className="text-slate-200">{isNationalHoliday(d.date)?'00:00':timeFromMins(automaticOvertime(d)*60)}</b></span><span>Holiday paid at 200%: <b className="text-slate-200">{isNationalHoliday(d.date)&&d.status==='Présent'?timeFromMins(mins(d.worked)):'00:00'}</b></span></div></div>})}</div>
    </div>}
    {tab==='settings' && <div className="space-y-4">
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><div><h2 className="font-bold">Flexibility tracker · 4 TP weeks</h2><p className="text-xs text-slate-500 mt-1">A week is lost if cumulative late time exceeds 00:05 or at least one absence is recorded.</p></div><div className="flex items-center justify-between"><b className="text-amber-300">{totals.flexWeeks}/4 qualifying weeks</b><b>{fmt(totals.flex)} / {fmt(state.settings.flexibility*4)}</b></div><div className="h-2 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-amber-400" style={{width:(totals.flexWeeks/4*100)+'%'}}/></div><p className="text-xs text-slate-500">Prime d’assiduité (25 DT): {totals.attendanceEligible?'Maintained':'Lost'} · lost if any flexibility week is affected, total monthly delay exceeds 00:30, or one scheduled day is short by more than 00:30. {totals.absences} absence(s).</p></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">LLS KPIs · {new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(Number(state.period.slice(0,4)), Number(state.period.slice(5,7))-2, 1, 12)))}</h2><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><label><span className="label-text">Interpretation minutes KPI · {state.settings.minutesKpi}%</span><input type="range" min="0" max="100" value={state.settings.minutesKpi} onChange={e=>updateSettings({minutesKpi:Number(e.target.value)})} className="w-full accent-amber-400"/><input className="input-field mt-2" type="number" min="0" max="100" value={state.settings.minutesKpi} onChange={e=>updateSettings({minutesKpi:Number(e.target.value)})}/><p className="text-xs text-slate-500">Above 91% earns the minutes half of the objectives premium: {fmt(totals.minutesBonus)}.</p></label><div><span className="label-text">Quality score</span><div className="grid grid-cols-4 gap-2">{[100,50,25,0].map(v=><button key={v} onClick={()=>updateSettings({qualityKpi:v})} className={'rounded-xl py-2 text-sm font-bold '+(state.settings.qualityKpi===v?'bg-amber-400 text-slate-950':'bg-slate-800 text-slate-300')}>{v}%</button>)}</div><p className="mt-2 text-xs text-slate-500">Quality component: {fmt(totals.qualityBonus)} · combined objectives premium: {fmt(totals.objectivesBonus)}.</p></div></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div className="rounded-xl bg-slate-800/70 p-3"><div className="text-xs text-slate-400">Planned LLS hours · sum of scheduled net hours</div><div className="mt-1 text-lg font-bold text-white">{totals.llsPlannedHours.toFixed(2)} h <span className="text-xs font-normal text-slate-400">({totals.llsPlannedDays} working days)</span></div></div><Field label="Planned extra hours · paid at 100%" value={state.settings.plannedExtraHours} onChange={v=>updateSettings({plannedExtraHours:v})} suffix="hours"/><Field label="Interpretation cap" value={totals.interpretationCap} onChange={v=>updateSettings({interpretationCap:v/(profile?.weekly_hours===28?0.7:1)})} suffix="DT"/><Field label="Interpretation completion" value={state.settings.interpretationPercent} onChange={v=>updateSettings({interpretationPercent:v})} suffix="%"/></div><p className="text-xs text-slate-500">LLS hours: {totals.llsWorked.toFixed(2)} h / {totals.llsPlannedHours.toFixed(2)} h planned · { (totals.llsCompletion * 100).toFixed(2) }% completion · interpretation premium: {fmt(totals.interpretation)}.</p></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">Restaurant tickets & adjustments</h2><div className="flex flex-wrap gap-2"><button onClick={()=>updateSettings({ticketMode:'auto'})} className={'rounded-xl px-4 py-2 text-sm font-semibold '+(state.settings.ticketMode==='auto'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Auto · 1 per worked day</button><button onClick={()=>updateSettings({ticketMode:'manual'})} className={'rounded-xl px-4 py-2 text-sm font-semibold '+(state.settings.ticketMode==='manual'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Manual</button></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><Field label="Ticket value" value={state.settings.ticketValue} onChange={v=>updateSettings({ticketValue:v})} suffix="DT"/>{state.settings.ticketMode==='manual'&&<Field label="Manual ticket count" value={state.settings.manualTickets} onChange={v=>updateSettings({manualTickets:v})} suffix="tickets"/>}<Field label="Exceptional bonuses" value={state.settings.exceptionalBonus} onChange={v=>updateSettings({exceptionalBonus:v})} suffix="DT"/><Field label="Other net deductions" value={state.settings.otherDeductions} onChange={v=>updateSettings({otherDeductions:v})} suffix="DT"/><Field label="Paid leave hours" value={state.settings.paidLeaveHours} onChange={v=>updateSettings({paidLeaveHours:v})} suffix="hours"/><Field label="Paid sick leave hours" value={state.settings.sickLeaveHours} onChange={v=>updateSettings({sickLeaveHours:v})} suffix="hours"/></div></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">Contractual constants · editable</h2><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"><Field label="Hourly rate" value={state.settings.hourlyRate} onChange={v=>updateSettings({hourlyRate:v})} suffix="DT/h"/><Field label="Monthly hours reference" value={state.settings.baseMonthlyHours} onChange={v=>updateSettings({baseMonthlyHours:v})} suffix="hours"/><Field label="Presence premium" value={state.settings.presence} onChange={v=>updateSettings({presence:v})} suffix="DT"/><Field label="Transport bonus" value={state.settings.transport} onChange={v=>updateSettings({transport:v})} suffix="DT"/><Field label="Attendance premium · 25 DT" value={state.settings.attendance} onChange={v=>updateSettings({attendance:v})} suffix="DT"/><Field label="Flexibility per week" value={state.settings.flexibility} onChange={v=>updateSettings({flexibility:v})} suffix="DT"/><Field label="CNSS rate" value={state.settings.cnss} onChange={v=>updateSettings({cnss:v})} suffix="%"/><Field label="CSS rate" value={state.settings.css} onChange={v=>updateSettings({css:v})} suffix="%"/><Field label="Sunday premium (flat 20 DT)" value={state.settings.sundayRate} onChange={v=>updateSettings({sundayRate:v})} suffix="DT/h"/><Field label="Family deduction" value={state.settings.familyDeduction} onChange={v=>updateSettings({familyDeduction:v})} suffix="DT/year"/></div><div className="flex flex-wrap items-center gap-3"><button onClick={()=>updateSettings({irppMode:'estimate'})} className={'rounded-xl px-3 py-2 text-xs font-semibold '+(state.settings.irppMode==='estimate'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Estimated IRPP</button><button onClick={()=>updateSettings({irppMode:'manual'})} className={'rounded-xl px-3 py-2 text-xs font-semibold '+(state.settings.irppMode==='manual'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Manual IRPP</button>{state.settings.irppMode==='manual'&&<div className="w-48"><Field label="Monthly IRPP" value={state.settings.manualIrpp} onChange={v=>updateSettings({manualIrpp:v})} suffix="DT"/></div>}</div><p className="text-xs text-slate-500">Starting values are taken from your previous payslip workbook. Historical IRPP estimation uses actual taxable-salary/IRPP pairs from April–September and December 2026. Change any value to match your payslip or contract.</p><button onClick={restore} className="btn-secondary border-amber-700/60 bg-amber-950/30 text-amber-200">Restore default values</button></section>
      <p className="text-xs leading-relaxed text-slate-500">This is an estimate, not an official payslip. Payroll rules, exemptions, tax base and collective-agreement premiums can differ. CSS is prefilled at 0.45% from the shared reference and is editable; confirm the applicable 2026 rate with your payslip/payroll department.</p>
    </div>}
    <div className="border-t border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span>{user?.id?'Monthly records sync to your ShiftMatch account.':'Sign in to sync monthly records across devices.'} {cloudError}</span><Link to="/" className="text-amber-300 hover:underline">Return to ShiftMatch</Link></div>
  </div>;
}
