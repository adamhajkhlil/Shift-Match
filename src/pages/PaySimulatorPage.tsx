import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import { CcmsBrowser, openCcmsLogin, parseCcmsSnapshot, type CcmsImportRow } from '../services/ccms';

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
  return Math.max(0, span - 60); // one-hour unpaid break
};
const timeFromMins = (n: number) => { const x = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
const iso = (d: Date) => d.toISOString().slice(0, 10);
function makeDays(): DayEntry[] {
  const result: DayEntry[] = [];
  for (let d = new Date(Date.UTC(2026, 10, 1)); d <= new Date(Date.UTC(2026, 11, 22)); d.setUTCDate(d.getUTCDate() + 1)) {
    const date = iso(d); const dow = d.getUTCDay(); const sunday = dow === 0; const saturday = dow === 6;
    result.push({ date, status: sunday || saturday ? 'Repos' : 'Présent', shiftStart: '08:00', shiftEnd: '17:00', worked: sunday || saturday ? '00:00' : '08:00', delay: '00:00' });
  }
  return result;
}
const defaultState: SavedState = { days: makeDays(), settings: defaults, period: '2026-12' };
const historicalIrppPoints = [
  { gross: 1932.139, irpp: 272.104 },
  { gross: 1962.602, irpp: 284.979 },
  { gross: 2032.331, irpp: 228.725 },
  { gross: 2147.199, irpp: 322.479 },
  { gross: 2194.700, irpp: 308.646 },
  { gross: 2343.768, irpp: 364.188 },
].sort((a,b)=>a.gross-b.gross);
function historicalIrpp(gross: number) {
  const points = historicalIrppPoints;
  if (gross <= points[0].gross) return Math.max(0, points[0].irpp);
  if (gross >= points[points.length-1].gross) {
    const a=points[points.length-2], b=points[points.length-1];
    return Math.max(0, b.irpp + (gross-b.gross)*(b.irpp-a.irpp)/(b.gross-a.gross));
  }
  const upper=points.findIndex(p=>p.gross>=gross), a=points[upper-1], b=points[upper];
  return Math.max(0, a.irpp+(gross-a.gross)*(b.irpp-a.irpp)/(b.gross-a.gross));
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
function scheduledWorkMinutes(day: DayEntry) { const {h:sh,m:sm}=parseTimeParts(day.shiftStart||'08:00'); const {h:eh,m:em}=parseTimeParts(day.shiftEnd||'17:00'); let span=eh*60+em-(sh*60+sm); if(span<0) span+=1440; return Math.max(0,span-60); }
function automaticOvertime(day: DayEntry) { return day.status==='Présent' ? Math.max(0,mins(day.worked)-scheduledWorkMinutes(day))/60 : 0; }
function automaticNightHours(day: DayEntry) {
 if(day.status!=='Présent'||mins(day.worked)<=0)return 0;
 const {h:sh,m:sm}=parseTimeParts(day.shiftStart||'08:00'); const {h:eh,m:em}=parseTimeParts(day.shiftEnd||'17:00');
 const start=sh*60+sm+mins(day.delay); let end=eh*60+em; if(end<=sh*60+sm)end+=1440;
 const breakStart=sh*60+sm+240, breakEnd=breakStart+60;
 const actualEnd=Math.min(end,start+mins(day.worked)+60); let total=0;
 for(let t=start;t<actualEnd;t++){const m=((t%1440)+1440)%1440;if((m>=1320||m<360)&&!(t>=breakStart&&t<breakEnd))total++;}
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
  const [state, setState] = useState<SavedState>(() => {
    try { const raw = localStorage.getItem(KEY + ':' + (user?.id || 'device')); return raw ? { ...defaultState, ...JSON.parse(raw) } : defaultState; } catch { return defaultState; }
  });
  const [filter, setFilter] = useState<'all'|'tp'|'lls'|'late'|'sunday'>('all');
  const [saved, setSaved] = useState(true);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [ccmsRows, setCcmsRows] = useState<CcmsImportRow[]>([]);
  const [ccmsStatus, setCcmsStatus] = useState('Not connected');
  const [ccmsIgnored, setCcmsIgnored] = useState(0);
  const [ccmsSource, setCcmsSource] = useState('');
  useEffect(() => {
    let active = true;
    let subscription: { remove: () => Promise<void> } | undefined;
    CcmsBrowser.addListener('ccmsSnapshot', event => {
      if (!active) return;
      try { const snapshot = JSON.parse(event.snapshot); const parsed = parseCcmsSnapshot(snapshot); setCcmsRows(parsed.rows); setCcmsIgnored(parsed.ignoredRows); setCcmsSource(snapshot.title || snapshot.url || 'Teleperformance CCMS'); setCcmsStatus(parsed.rows.length ? 'Records captured. Review before importing.' : 'Connected, but no recognizable date/time rows were found.'); }
      catch { setCcmsStatus('The CCMS page data could not be read. Open the time-records page and try again.'); }
    }).then(value => { subscription = value; }).catch(() => undefined);
    return () => { active = false; subscription?.remove(); };
  }, []);
  const connectCcms = async () => { setCcmsStatus('Opening secure Teleperformance sign-in…'); try { await openCcmsLogin(); setCcmsStatus('Sign in with your company credentials and token. On the time-records page, tap “Send records to ShiftMatch”.'); } catch (error) { setCcmsStatus('Could not open CCMS: ' + (error instanceof Error ? error.message : String(error))); } };
  const importCcmsRows = () => {
    if (!ccmsRows.length) return;
    setState(current => { const byDate = new Map(current.days.map(day => [day.date, day])); for (const row of ccmsRows) { const existing = byDate.get(row.date) || { date: row.date, status: 'Repos' as DayStatus, shiftStart: '08:00', shiftEnd: '17:00', worked: '00:00', delay: '00:00' }; byDate.set(row.date, { ...existing, ...(row.shiftStart ? { shiftStart: row.shiftStart } : {}), ...(row.shiftEnd ? { shiftEnd: row.shiftEnd } : {}), ...(row.worked ? { worked: row.worked } : {}), ...(row.delay ? { delay: row.delay } : {}), ...(row.status ? { status: row.status } : {}) }); } return { ...current, days: Array.from(byDate.values()).sort((a,b) => a.date.localeCompare(b.date)) }; });
    setCcmsStatus(ccmsRows.length + ' CCMS day(s) imported into Pointage.'); setCcmsRows([]);
  };
  useEffect(() => {
    let active = true;
    setCloudReady(false);
    if (!user?.id || !supabase) { setCloudReady(true); return; }
    (async () => {
      const { data, error } = await supabase.from('pay_simulator_months')
        .select('period_key,payload').eq('user_id', user.id).order('period_key', { ascending: false });
      if (!active) return;
      if (error) { setCloudError('Cloud sync unavailable: ' + error.message); setCloudReady(true); return; }
      const keys = (data || []).map((row: any) => String(row.period_key));
      setHistory(keys);
      const current = (data || []).find((row: any) => row.period_key === state.period);
      if (current?.payload) {
        const payload = current.payload as SavedState;
        setState({ ...defaultState, ...payload, settings: { ...defaults, ...(payload.settings || {}) } });
      }
      setCloudReady(true);
    })();
    return () => { active = false; };
  // Load once per signed-in account; period changes are handled by the selector below.
  }, [user?.id]);
  useEffect(() => {
    try { localStorage.setItem(KEY + ':' + (user?.id || 'device'), JSON.stringify(state)); setSaved(true); }
    catch { setSaved(false); }
    if (!cloudReady || !user?.id || !supabase) return;
    const periodStart = state.period + '-01';
    const lastDay = new Date(Number(state.period.slice(0,4)), Number(state.period.slice(5,7)), 0).getDate();
    const periodEnd = state.period + '-' + String(lastDay).padStart(2, '0');
    supabase.from('pay_simulator_months').upsert({
      user_id: user.id, period_key: state.period, period_start: periodStart,
      period_end: periodEnd, payload: state, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id,period_key' }).then(({ error }) => {
      if (error) { setCloudError('Cloud save failed: ' + error.message); setSaved(false); }
      else { setCloudError(''); setHistory(items => Array.from(new Set([state.period, ...items])).sort().reverse()); setSaved(true); }
    });
  }, [state, user?.id, cloudReady]);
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
    const tpDays = state.days.filter(d => d.date >= '2026-11-23' && d.date <= '2026-12-22');
    const llsDays = state.days.filter(d => d.date >= '2026-11-01' && d.date <= '2026-11-30');
    const sum = (arr: DayEntry[], key: keyof DayEntry) => arr.reduce((a,d) => a + hours(String(d[key] || '00:00')), 0);
    const worked = sum(tpDays, 'worked');
    const night = tpDays.reduce((total,d) => total + automaticNightHours(d), 0);
    const overtimeRows = tpDays.map(d => ({ day:d, overtime: d.status === 'Présent' ? automaticOvertime(d) : 0 }));
    const hs125 = overtimeRows.filter(x => !isNationalHoliday(x.day.date)).reduce((a,x)=>a+x.overtime,0);
    const hs200 = overtimeRows.filter(x => isNationalHoliday(x.day.date)).reduce((a,x)=>a+x.overtime,0);
    const delayMins = tpDays.reduce((a,d)=>a+mins(d.delay),0);
    const absences = tpDays.filter(d=>d.status==='Absent').length;
    const llsWorked = sum(llsDays, 'worked');
    // The confirmed November LLS plan is 20 scheduled workdays × 8 hours = 160 hours.
    // Keep the daily basis explicit so the target is not confused with actual attendance.
    const llsPlannedDays = s.plannedLlsHours / 8;
    const llsPlannedHours = llsPlannedDays * 8;
    const llsCompletion = llsPlannedHours > 0 ? Math.min(1, llsWorked / llsPlannedHours) : 0;
    const base = worked * s.hourlyRate;
    const flexWeeks = Array.from({length:4},(_,i)=>tpDays.filter(d=>{const dt=new Date(d.date+'T12:00:00Z'); const week=Math.floor((dt.getTime()-new Date('2026-11-23T12:00:00Z').getTime())/(7*86400000)); return week===i;})).filter(week=>week.reduce((a,d)=>a+mins(d.delay),0)<=30 && !week.some(d=>d.status==='Absent')).length;
    const flex = flexWeeks * s.flexibility;
    // Presence premium is forfeited whenever the flexibility premium is not fully achieved.
    const presence = flexWeeks === 4 && tpDays.some(d=>d.status==='Présent') ? s.presence : 0;
    const transport = tpDays.some(d=>d.status==='Présent') ? s.transport : 0;
    const attendance = absences >= 4 ? 0 : s.attendance;
    // The objectives premium combines the two equal KPI components (minutes + quality).
    const objectiveTarget = 103.248;
    const minutesBonus = s.minutesKpi > 91 ? objectiveTarget : 0;
    const qualityBonus = objectiveTarget * Math.max(0,Math.min(100,s.qualityKpi)) / 100;
    const objectivesBonus = minutesBonus + qualityBonus;
    // Interpretation premium is prorated both by attended LLS hours and the editable interpretation KPI.
    const interpretation = s.interpretationCap * llsCompletion * Math.max(0,Math.min(100,s.interpretationPercent))/100;
    const nightBonus = night * s.hourlyRate * .5;
    const overtime = hs125 * s.hourlyRate * .25 + hs200 * s.hourlyRate * 1;
    const paidLeave = s.paidLeaveHours * s.hourlyRate; const sickLeave = s.sickLeaveHours * s.hourlyRate;
    const sunday = tpDays.filter(d=>new Date(d.date+'T12:00:00Z').getUTCDay()===0 && hours(d.worked)>0).length * 20;
    const plannedExtraPay = Math.max(0,s.plannedExtraHours) * s.hourlyRate;
    const gross = base + plannedExtraPay + presence + transport + attendance + flex + objectivesBonus + interpretation + nightBonus + overtime + paidLeave + sickLeave + sunday + s.exceptionalBonus;
    const cnss = gross * s.cnss / 100;
    const tickets = (s.ticketMode === 'auto' ? tpDays.filter(d=>d.status==='Présent' && hours(d.worked)>0).length : Math.max(0,Math.floor(s.manualTickets))) * s.ticketValue;
    const taxable = Math.max(0, gross - cnss + tickets);
    const irpp = s.irppMode === 'manual' ? Math.max(0,s.manualIrpp) : historicalIrpp(gross);
    const css = taxable * s.css / 100;
    const net = gross - cnss - irpp - css - s.otherDeductions;
    return { worked,night,hs125,hs200,delayMins,absences,flexWeeks,flex,base,plannedExtraPay,presence,transport,attendance,minutesBonus,qualityBonus,objectivesBonus,interpretation,llsPlannedDays,llsPlannedHours,llsCompletion,nightBonus,overtime,paidLeave,sickLeave,sunday,gross,cnss,tickets,taxable,irpp,css,net,totalCompensation:net+tickets,llsWorked,llsDays:llsDays.length,tpDays:tpDays.length };
  }, [state]);
  const filteredDays = state.days.filter(d => {
    if (filter==='tp') return d.date>='2026-11-23';
    if (filter==='lls') return d.date<='2026-11-30';
    if (filter==='late') return mins(d.delay)>0;
    if (filter==='sunday') return new Date(d.date+'T12:00:00Z').getUTCDay()===0;
    return true;
  });
  const setTabButton = (key: typeof tab, label: string) => <button type="button" onClick={()=>setTab(key)} className={'rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors '+(tab===key?'bg-amber-400 text-slate-950 shadow':'bg-slate-800 text-slate-300 hover:bg-slate-700')}>{label}</button>;
  const restore = () => { if (window.confirm('Restore all simulator settings and pointage to defaults?')) setState(defaultState); };
  const resetPointage = () => { if (window.confirm('Reset all daily pointage entries?')) setState(s=>({...s,days:makeDays()})); };
  const fillHours = () => setState(s=>({...s,days:s.days.map(d=>d.status==='Repos'||d.status==='Absent'?{...d,worked:'00:00'}:{...d,worked:'08:00'})}));
  const fmt = (n:number) => money(n)+' DT';
  const headerName = profile ? [profile.first_name,profile.last_name].filter(Boolean).join(' ') : 'Payroll';
  return <div className="min-h-screen -m-4 sm:-m-6 bg-slate-950 text-slate-100 p-4 sm:p-6 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><Link to="/" className="text-xs text-amber-300 hover:underline">← Back to ShiftMatch</Link><p className="mt-2 text-xs uppercase tracking-[.22em] text-amber-400">ShiftMatch · Personal finance tool</p><h1 className="text-2xl sm:text-3xl font-bold text-white">Pay Simulator</h1><p className="mt-1 text-sm text-slate-400">{headerName} · Estimation in Tunisian dinars (DT)</p></div><div className="rounded-full border border-emerald-700/60 bg-emerald-950/50 px-3 py-1.5 text-xs text-emerald-300">{saved?(user?.id?'Saved to your ShiftMatch account':'Saved on this device'):'Save failed'}</div></div>
    <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-r from-slate-900 to-amber-950/30 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-xs uppercase tracking-widest text-amber-300">Payroll period</div><div className="mt-1 font-semibold text-white">TP · 23 Nov – 22 Dec 2026 <span className="text-slate-500">|</span> LLS · 1–30 Nov 2026</div><p className="mt-1 text-xs text-slate-400">52 daily entries · Africa/Tunis</p></div><div className="text-right"><div className="text-xs text-slate-400">Estimated bank transfer</div><div className="text-2xl font-bold text-amber-300 tabular-nums">{fmt(totals.net)}</div></div></div></div>
    <div className="flex flex-wrap items-center gap-2"><label className="text-xs text-slate-400">Payroll month <select className="input-field ml-2 py-2" value={state.period} onChange={e=>{const key=e.target.value;if(key===state.period)return; if(supabase&&user?.id){supabase.from('pay_simulator_months').select('payload').eq('user_id',user.id).eq('period_key',key).maybeSingle().then(({data})=>{if(data?.payload)setState({...defaultState,...data.payload,period:key});else setState({...defaultState,period:key});});}else setState({...defaultState,period:key});}}> {Array.from(new Set([state.period,...history])).sort().reverse().map(k=><option key={k} value={k}>{k}</option>)}</select></label>{setTabButton('dashboard','▦ Dashboard')}{setTabButton('pointage','◷ Pointage')}{setTabButton('settings','⚙ KPI & Paramètres')}</div>
    {tab==='dashboard' && <div className="space-y-5">
      <div className="grid grid-cols-2 xl:grid-cols-3 gap-3"><Stat label="Net à payer · virement" value={fmt(totals.net)} accent="text-amber-300" hint="After estimated deductions"/><Stat label="Rémunération totale" value={fmt(totals.totalCompensation)} accent="text-emerald-300" hint="Net + restaurant tickets"/><Stat label="Total brut" value={fmt(totals.gross)} /><Stat label="Primes LLS" value={fmt(totals.interpretation+totals.objectivesBonus)} accent="text-violet-300"/><Stat label="Flexibilité TP" value={fmt(totals.flex)} accent="text-sky-300" hint={totals.flexWeeks+'/4 qualifying weeks'}/><Stat label="Tickets restaurant" value={fmt(totals.tickets)} accent="text-emerald-300" hint={Math.floor(totals.tickets/state.settings.ticketValue)+' tickets'}/></div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-3"><h2 className="font-bold text-white">Bulletin de paie simulé</h2><p className="text-xs text-slate-500">Gains calculés à partir du pointage et des paramètres.</p>
          {[['Salaire de base TP',totals.base],['Heures planifiées supplémentaires · 100%',totals.plannedExtraPay],['Prime de présence',totals.presence],['Prime de transport',totals.transport],["Prime d’assiduité",totals.attendance],['Prime de flexibilité TP',totals.flex],['Prime objectifs LLS · qualité + minutes',totals.objectivesBonus],['Prime interprétariat LLS · proratisée',totals.interpretation],['Majoration de nuit (150% total)',totals.nightBonus],['Majoration HS (125% / 200% total)',totals.overtime],['Congés payés',totals.paidLeave],['Congés maladie payés',totals.sickLeave],['Prime dimanche',totals.sunday],['Autres primes',state.settings.exceptionalBonus]].map(([label,value])=><div key={String(label)} className="flex justify-between gap-3 border-b border-slate-800 pb-2 text-sm"><span className="text-slate-400">{label}</span><b className="tabular-nums text-slate-100">{fmt(Number(value))}</b></div>)}
          <div className="flex justify-between pt-1 font-bold"><span>TOTAL BRUT</span><span className="text-amber-300">{fmt(totals.gross)}</span></div>
        </section>
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-3"><h2 className="font-bold text-white">Retenues & net</h2>
          {[['Retenue C.N.S.S.',-totals.cnss],['Tickets restaurant · avantage',totals.tickets],['Salaire imposable estimé',totals.taxable],['IRPP mensuel estimé',-totals.irpp],['CSS / contribution',-totals.css],['Autres retenues',-state.settings.otherDeductions]].map(([label,value])=><div key={String(label)} className="flex justify-between gap-3 border-b border-slate-800 pb-2 text-sm"><span className="text-slate-400">{label}</span><b className="tabular-nums">{fmt(Number(value))}</b></div>)}
          <div className="flex justify-between pt-2 font-bold"><span>NET À PAYER (VIREMENT)</span><span className="text-amber-300">{fmt(totals.net)}</span></div><div className="rounded-xl bg-amber-400/10 p-3 text-xs text-amber-100">Rémunération globale avec tickets restaurant : <b>{fmt(totals.totalCompensation)}</b></div>
          <p className="text-xs leading-relaxed text-slate-500">IRPP estimate is interpolated from your six historical payslips (April–September 2026) using gross salary as the reference. It is an empirical estimate, not the official tax formula; use Manual IRPP to correct a month when you have the payslip.</p>
        </section>
      </div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><h2 className="font-bold">Pointage overview</h2><div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm"><div><div className="text-slate-500">TP worked</div><b>{totals.worked.toFixed(2)} h</b></div><div><div className="text-slate-500">Night hours</div><b>{totals.night.toFixed(2)} h</b></div><div><div className="text-slate-500">Cumulative delay</div><b className={totals.delayMins>30?'text-red-400':'text-emerald-300'}>{timeFromMins(totals.delayMins)}</b></div><div><div className="text-slate-500">Absences</div><b>{totals.absences}</b></div></div><button className="mt-4 btn-secondary border-slate-700 bg-slate-800 text-slate-200" onClick={()=>setTab('pointage')}>Edit pointage</button></div>
    </div>}
    {tab==='pointage' && <div className="space-y-4">
      <section className="rounded-2xl border border-cyan-700/50 bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-white">Teleperformance CCMS connection</h2><p className="mt-1 text-xs text-slate-400">Sign in inside ShiftMatch, complete your token challenge, open your time records, then send the page data back for review.</p></div><button type="button" onClick={connectCcms} className="rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-bold text-slate-950">Connect Teleperformance</button></div>
        <div className="rounded-xl bg-slate-950/70 p-3 text-xs text-slate-300">{ccmsStatus}</div>
        {ccmsSource && <p className="text-xs text-slate-500">Source: {ccmsSource}</p>}
        {ccmsRows.length > 0 && <><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-sm text-emerald-300">{ccmsRows.length} dated record(s) detected</b><span className="text-xs text-slate-500">{ccmsIgnored} row(s) ignored</span></div><div className="max-h-64 overflow-auto rounded-xl border border-slate-700"><table className="w-full text-xs"><thead className="sticky top-0 bg-slate-800 text-slate-300"><tr><th className="p-2 text-left">Date</th><th className="p-2 text-left">Scheduled</th><th className="p-2 text-left">Worked</th><th className="p-2 text-left">Delay</th><th className="p-2 text-left">Status</th></tr></thead><tbody>{ccmsRows.slice(0,100).map(row=><tr key={row.date} className="border-t border-slate-800"><td className="p-2">{row.date}</td><td className="p-2">{row.shiftStart || '—'}{row.shiftEnd ? '–'+row.shiftEnd : ''}</td><td className="p-2">{row.worked || '—'}</td><td className="p-2">{row.delay || '—'}</td><td className="p-2">{row.status || '—'}</td></tr>)}</tbody></table></div><p className="text-[11px] text-amber-200">Review the detected rows before importing. Existing dates will be updated; dates not already listed will be added.</p><div className="flex flex-wrap gap-2"><button type="button" onClick={importCcmsRows} className="rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-bold text-slate-950">Import {ccmsRows.length} days into Pointage</button><button type="button" onClick={()=>setCcmsRows([])} className="rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-200">Discard</button></div></>}
        <p className="text-[11px] text-slate-500">Your password and token are entered only on the Teleperformance page. ShiftMatch does not send them to Supabase. Extraction is limited to visible CCMS tables on the official CCMS host; pages with a different layout may need a parser adjustment.</p>
      </section>

      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">Daily pointage · TP payroll cycle</h2><p className="text-xs text-slate-500 mt-1">TP cycle: 23 Nov – 22 Dec 2026 (up to the next 23rd). Compare scheduled net hours against actual worked hours for every day. One-hour break is deducted from scheduled shifts.</p></div><div className="flex flex-wrap gap-2"><button className="btn-secondary border-slate-700 bg-slate-800 text-slate-200" onClick={fillHours}>Fill 08:00 (working days)</button><button className="btn-secondary border-red-900 bg-red-950/40 text-red-300" onClick={resetPointage}>Reset</button></div></div>
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl border border-slate-700 bg-slate-950/70 p-3">
        {(() => { const tp=state.days.filter(d=>d.date>='2026-11-23'&&d.date<='2026-12-22'); const scheduled=tp.reduce((a,d)=>a+scheduledNetMinutes(d),0); const actual=tp.reduce((a,d)=>a+mins(d.worked),0); const delta=actual-scheduled; return <><div><div className="text-[11px] text-slate-400">TP scheduled</div><b className="text-lg text-white tabular-nums">{timeFromMins(scheduled)}</b></div><div><div className="text-[11px] text-slate-400">TP actually worked</div><b className="text-lg text-white tabular-nums">{timeFromMins(actual)}</b></div><div><div className="text-[11px] text-slate-400">Difference · worked − planned</div><b className={'text-lg tabular-nums '+(delta<0?'text-red-400':delta>0?'text-emerald-300':'text-white')}>{delta>0?'+':''}{timeFromMins(Math.abs(delta))}</b></div><div><div className="text-[11px] text-slate-400">Days in TP cycle</div><b className="text-lg text-white tabular-nums">{tp.length}</b></div></>; })()}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">{([['all','All (52d)'],['tp','TP'],['lls','LLS'],['late','Delays'],['sunday','Sundays']] as const).map(([key,label])=><button key={key} onClick={()=>setFilter(key)} className={'rounded-full px-3 py-1.5 text-xs font-semibold '+(filter===key?'bg-amber-400 text-slate-950':'bg-slate-800 text-slate-300')}>{label}</button>)}</div></div>
      <div className="space-y-2">{filteredDays.map(d=>{const dow=new Date(d.date+'T12:00:00Z').getUTCDay();const isSunday=dow===0;const tag=d.date>='2026-11-23'?'TP':d.date>='2026-11-01'?'LLS':'';return <div key={d.date} className={'rounded-xl border p-3 '+(isSunday?'border-amber-500/40 bg-amber-950/20':'border-slate-800 bg-slate-900')}><div className="flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2 min-w-[135px]"><b className="text-sm">{dateLabel(d.date)}</b><span className="rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">{d.date>='2026-11-23'&&d.date<='2026-11-30'?'LLS+TP':tag||'—'}</span>{isSunday&&<span className="rounded-md bg-amber-400/20 px-2 py-1 text-[10px] text-amber-300">DIM</span>}</div><select className="input-field max-w-[155px] py-2" value={d.status} onChange={e=>updateDay(d.date,{status:e.target.value as DayStatus,...(e.target.value!=='Présent'?{worked:'00:00'}:{})})}>{(['Présent','Absent','Congé payé','Congé maladie','Repos'] as DayStatus[]).map(v=><option key={v}>{v}</option>)}</select></div><div className="mt-3 grid grid-cols-2 gap-2">
<TimeField label={'Scheduled start'+(firstAvailableDayOfWeek(state.days,d.date)===d.date?' · sets week default':' · editable')} value={d.shiftStart || '08:00'} maxHour={23} onChange={value=>setScheduledTime(d.date,'shiftStart',value)}/>
<TimeField label={'Scheduled end'+(firstAvailableDayOfWeek(state.days,d.date)===d.date?' · sets week default':' · editable')} value={d.shiftEnd || '17:00'} maxHour={23} onChange={value=>setScheduledTime(d.date,'shiftEnd',value)}/>
<TimeField label="Actual worked · HH:MM" value={d.worked || '00:00'} onChange={value=>updateDuration(d.date,'worked',value)}/>
<TimeField label="Late · HH:MM" value={d.delay || '00:00'} className={mins(d.delay)>0?'[&_input]:text-red-400':''} onChange={value=>updateDuration(d.date,'delay',value)}/>
</div><div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-slate-950/70 px-3 py-2 text-xs"><span className="text-slate-400">Scheduled net: <b className="text-slate-100 tabular-nums">{timeFromMins(scheduledNetMinutes(d))}</b></span><span className="text-slate-400">Actually worked: <b className="text-slate-100 tabular-nums">{timeFromMins(mins(d.worked))}</b></span><span className="text-slate-400">Difference: <b className={'tabular-nums '+(mins(d.worked)-scheduledNetMinutes(d)<0?'text-red-400':mins(d.worked)-scheduledNetMinutes(d)>0?'text-emerald-300':'text-slate-100')}>{mins(d.worked)-scheduledNetMinutes(d)>0?'+':''}{timeFromMins(Math.abs(mins(d.worked)-scheduledNetMinutes(d)))}</b></span></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400"><span>Night 150%: <b className="text-slate-200">{timeFromMins(automaticNightHours(d)*60)}</b></span><span>HS 125%: <b className="text-slate-200">{isNationalHoliday(d.date)?'00:00':timeFromMins(automaticOvertime(d)*60)}</b></span><span>HS 200% (public holiday): <b className="text-slate-200">{isNationalHoliday(d.date)?timeFromMins(automaticOvertime(d)*60):'00:00'}</b></span></div></div>})}</div>
    </div>}
    {tab==='settings' && <div className="space-y-4">
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><div><h2 className="font-bold">Flexibility tracker · 4 TP weeks</h2><p className="text-xs text-slate-500 mt-1">A week is lost if cumulative delay exceeds 00:30 or at least one absence is recorded.</p></div><div className="flex items-center justify-between"><b className="text-amber-300">{totals.flexWeeks}/4 qualifying weeks</b><b>{fmt(totals.flex)} / {fmt(state.settings.flexibility*4)}</b></div><div className="h-2 rounded-full bg-slate-800 overflow-hidden"><div className="h-full bg-amber-400" style={{width:(totals.flexWeeks/4*100)+'%'}}/></div><p className="text-xs text-slate-500">Assiduité bonus: {totals.absences>=4?'Lost (4+ absences)':'Eligible'} · {totals.absences} absence(s)</p></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">LLS KPIs · November</h2><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><label><span className="label-text">Interpretation minutes KPI · {state.settings.minutesKpi}%</span><input type="range" min="0" max="100" value={state.settings.minutesKpi} onChange={e=>updateSettings({minutesKpi:Number(e.target.value)})} className="w-full accent-amber-400"/><input className="input-field mt-2" type="number" min="0" max="100" value={state.settings.minutesKpi} onChange={e=>updateSettings({minutesKpi:Number(e.target.value)})}/><p className="text-xs text-slate-500">Above 91% earns the minutes half of the objectives premium: {fmt(totals.minutesBonus)}.</p></label><div><span className="label-text">Quality score</span><div className="grid grid-cols-4 gap-2">{[100,50,25,0].map(v=><button key={v} onClick={()=>updateSettings({qualityKpi:v})} className={'rounded-xl py-2 text-sm font-bold '+(state.settings.qualityKpi===v?'bg-amber-400 text-slate-950':'bg-slate-800 text-slate-300')}>{v}%</button>)}</div><p className="mt-2 text-xs text-slate-500">Quality component: {fmt(totals.qualityBonus)} · combined objectives premium: {fmt(totals.objectivesBonus)}.</p></div></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div className="rounded-xl bg-slate-800/70 p-3"><div className="text-xs text-slate-400">Planned LLS hours · 8 h × 20 planned days</div><div className="mt-1 text-lg font-bold text-white">{totals.llsPlannedHours.toFixed(2)} h <span className="text-xs font-normal text-slate-400">({totals.llsPlannedDays} working days)</span></div></div><Field label="Planned extra hours · paid at 100%" value={state.settings.plannedExtraHours} onChange={v=>updateSettings({plannedExtraHours:v})} suffix="hours"/><Field label="Interpretation cap" value={state.settings.interpretationCap} onChange={v=>updateSettings({interpretationCap:v})} suffix="DT"/><Field label="Interpretation completion" value={state.settings.interpretationPercent} onChange={v=>updateSettings({interpretationPercent:v})} suffix="%"/></div><p className="text-xs text-slate-500">LLS hours: {totals.llsWorked.toFixed(2)} h / {totals.llsPlannedHours.toFixed(2)} h planned · { (totals.llsCompletion * 100).toFixed(2) }% completion · interpretation premium: {fmt(totals.interpretation)}.</p></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">Restaurant tickets & adjustments</h2><div className="flex flex-wrap gap-2"><button onClick={()=>updateSettings({ticketMode:'auto'})} className={'rounded-xl px-4 py-2 text-sm font-semibold '+(state.settings.ticketMode==='auto'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Auto · 1 per worked day</button><button onClick={()=>updateSettings({ticketMode:'manual'})} className={'rounded-xl px-4 py-2 text-sm font-semibold '+(state.settings.ticketMode==='manual'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Manual</button></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><Field label="Ticket value" value={state.settings.ticketValue} onChange={v=>updateSettings({ticketValue:v})} suffix="DT"/>{state.settings.ticketMode==='manual'&&<Field label="Manual ticket count" value={state.settings.manualTickets} onChange={v=>updateSettings({manualTickets:v})} suffix="tickets"/>}<Field label="Exceptional bonuses" value={state.settings.exceptionalBonus} onChange={v=>updateSettings({exceptionalBonus:v})} suffix="DT"/><Field label="Other net deductions" value={state.settings.otherDeductions} onChange={v=>updateSettings({otherDeductions:v})} suffix="DT"/><Field label="Paid leave hours" value={state.settings.paidLeaveHours} onChange={v=>updateSettings({paidLeaveHours:v})} suffix="hours"/><Field label="Paid sick leave hours" value={state.settings.sickLeaveHours} onChange={v=>updateSettings({sickLeaveHours:v})} suffix="hours"/></div></section>
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-4 space-y-4"><h2 className="font-bold">Contractual constants · editable</h2><div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"><Field label="Hourly rate" value={state.settings.hourlyRate} onChange={v=>updateSettings({hourlyRate:v})} suffix="DT/h"/><Field label="Monthly hours reference" value={state.settings.baseMonthlyHours} onChange={v=>updateSettings({baseMonthlyHours:v})} suffix="hours"/><Field label="Presence bonus" value={state.settings.presence} onChange={v=>updateSettings({presence:v})} suffix="DT"/><Field label="Transport bonus" value={state.settings.transport} onChange={v=>updateSettings({transport:v})} suffix="DT"/><Field label="Attendance bonus" value={state.settings.attendance} onChange={v=>updateSettings({attendance:v})} suffix="DT"/><Field label="Flexibility per week" value={state.settings.flexibility} onChange={v=>updateSettings({flexibility:v})} suffix="DT"/><Field label="CNSS rate" value={state.settings.cnss} onChange={v=>updateSettings({cnss:v})} suffix="%"/><Field label="CSS rate" value={state.settings.css} onChange={v=>updateSettings({css:v})} suffix="%"/><Field label="Sunday premium (flat 20 DT)" value={state.settings.sundayRate} onChange={v=>updateSettings({sundayRate:v})} suffix="DT/h"/><Field label="Family deduction" value={state.settings.familyDeduction} onChange={v=>updateSettings({familyDeduction:v})} suffix="DT/year"/></div><div className="flex flex-wrap items-center gap-3"><button onClick={()=>updateSettings({irppMode:'estimate'})} className={'rounded-xl px-3 py-2 text-xs font-semibold '+(state.settings.irppMode==='estimate'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Estimated IRPP</button><button onClick={()=>updateSettings({irppMode:'manual'})} className={'rounded-xl px-3 py-2 text-xs font-semibold '+(state.settings.irppMode==='manual'?'bg-amber-400 text-slate-950':'bg-slate-800')}>Manual IRPP</button>{state.settings.irppMode==='manual'&&<div className="w-48"><Field label="Monthly IRPP" value={state.settings.manualIrpp} onChange={v=>updateSettings({manualIrpp:v})} suffix="DT"/></div>}</div><p className="text-xs text-slate-500">Starting values are taken from your previous payslip workbook. Historical IRPP estimation uses April–September 2026 actual gross/IRPP pairs. Change any value to match your payslip or contract.</p><button onClick={restore} className="btn-secondary border-amber-700/60 bg-amber-950/30 text-amber-200">Restore default values</button></section>
      <p className="text-xs leading-relaxed text-slate-500">This is an estimate, not an official payslip. Payroll rules, exemptions, tax base and collective-agreement premiums can differ. CSS is prefilled at 0.45% from the shared reference and is editable; confirm the applicable 2026 rate with your payslip/payroll department.</p>
    </div>}
    <div className="border-t border-slate-800 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><span>{user?.id?'Monthly records sync to your ShiftMatch account.':'Sign in to sync monthly records across devices.'} {cloudError}</span><Link to="/" className="text-amber-300 hover:underline">Return to ShiftMatch</Link></div>
  </div>;
}
