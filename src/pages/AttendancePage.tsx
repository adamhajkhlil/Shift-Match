import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import { friendlyErrorMessage } from '../utils/errors';

type AttendanceRow = {
  id: string;
  user_id: string;
  shift_date: string;
  status: 'present' | 'late' | 'absent' | 'leave';
  clock_in: string | null;
  clock_out: string | null;
  note: string | null;
  created_at: string;
  profile?: { first_name: string; last_name: string; avatar_url?: string | null } | null;
};

function localDateValue() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function localDateTime(value: string | null) {
  if (!value) return '';
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function AttendancePage() {
  const { user, profile, isManagement } = useAuth();
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [date, setDate] = useState(localDateValue());
  const [status, setStatus] = useState<AttendanceRow['status']>('present');
  const [clockIn, setClockIn] = useState('');
  const [clockOut, setClockOut] = useState('');
  const [note, setNote] = useState('');
  const [targetId, setTargetId] = useState('');
  const [employees, setEmployees] = useState<Array<{id:string;first_name:string;last_name:string}>>([]);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    const sb = requireSupabase();
    const start = new Date(); start.setDate(start.getDate() - 45);
    const { data, error: loadError } = await sb.from('attendance_records')
      .select('*, profile:user_id(first_name,last_name,avatar_url)')
      .gte('shift_date', start.toISOString().slice(0,10))
      .order('shift_date', { ascending: false }).limit(500);
    if (loadError) throw loadError;
    setRows((data || []) as AttendanceRow[]);
  };

  useEffect(() => {
    if (!user) return;
    let active = true;
    void load().catch((e) => active && setError(friendlyErrorMessage(e)));
    if (isManagement) {
      void requireSupabase().from('profiles').select('id,first_name,last_name').eq('status','approved').order('first_name')
        .then(({data,error:err}) => { if (active && !err) setEmployees(data || []); });
    }
    const channel = requireSupabase().channel('attendance-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'attendance_records'},() => { if (active) void load().catch(() => undefined); })
      .subscribe();
    return () => { active = false; void requireSupabase().removeChannel(channel); };
  }, [user?.id, isManagement]);

  const visible = useMemo(() => rows.filter((r) => filter === 'all' || r.status === filter), [rows, filter]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const employeeId = isManagement ? (targetId || user.id) : user.id;
    setBusy(true); setError(null); setMessage(null);
    try {
      const payload = {
        user_id: employeeId,
        shift_date: date,
        status,
        clock_in: clockIn ? new Date(clockIn).toISOString() : null,
        clock_out: clockOut ? new Date(clockOut).toISOString() : null,
        note: note.trim() || null,
        recorded_by: user.id,
      };
      const { error: saveError } = await requireSupabase().from('attendance_records')
        .upsert(payload, { onConflict: 'user_id,shift_date' });
      if (saveError) throw saveError;
      setMessage('Attendance record saved.');
      setNote(''); setClockIn(''); setClockOut('');
      await load();
    } catch (e) { setError(friendlyErrorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Attendance & History</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Record daily attendance and review the last 45 days. Managers can record attendance for approved employees.</p>
      </div>
      <form onSubmit={save} className="card p-5 space-y-3">
        <h2 className="font-bold">Record attendance</h2>
        {isManagement && <div><label className="label-text">Employee</label><select className="input-field" value={targetId} onChange={(e)=>setTargetId(e.target.value)}><option value="">Myself ({profile?.first_name || 'me'})</option>{employees.filter(x=>x.id!==user?.id).map(x=><option key={x.id} value={x.id}>{x.first_name} {x.last_name}</option>)}</select></div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label className="label-text">Shift date</label><input className="input-field" type="date" value={date} onChange={(e)=>setDate(e.target.value)} required /></div>
          <div><label className="label-text">Status</label><select className="input-field" value={status} onChange={(e)=>setStatus(e.target.value as AttendanceRow['status'])}><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="leave">Leave</option></select></div>
          <div><label className="label-text">Clock in (optional)</label><input className="input-field" type="datetime-local" value={clockIn} onChange={(e)=>setClockIn(e.target.value)} /></div>
          <div><label className="label-text">Clock out (optional)</label><input className="input-field" type="datetime-local" value={clockOut} onChange={(e)=>setClockOut(e.target.value)} /></div>
        </div>
        <div><label className="label-text">Note (optional)</label><input className="input-field" value={note} onChange={(e)=>setNote(e.target.value)} maxLength={1000} placeholder="Optional attendance note" /></div>
        {message && <p className="text-sm text-emerald-600">{message}</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save attendance'}</button>
      </form>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Recent attendance</h2>
          <select className="input-field w-auto py-2" value={filter} onChange={(e)=>setFilter(e.target.value)}><option value="all">All statuses</option><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="leave">Leave</option></select>
        </div>
        {visible.length === 0 ? <div className="card p-5 text-sm text-slate-500">No attendance records found for this period.</div> : visible.map((r)=>(
          <article key={r.id} className="card p-4 flex flex-wrap items-center justify-between gap-3">
            <div><div className="font-semibold">{r.profile ? r.profile.first_name+' '+r.profile.last_name : 'My attendance'}</div><div className="text-xs text-slate-500">{r.shift_date}{r.note ? ' · '+r.note : ''}</div><div className="text-xs text-slate-500">{r.clock_in ? 'In '+new Date(r.clock_in).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : 'No clock-in'}{r.clock_out ? ' · Out '+new Date(r.clock_out).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : ''}</div></div>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${r.status==='present'?'bg-emerald-100 text-emerald-700':r.status==='late'?'bg-amber-100 text-amber-700':r.status==='absent'?'bg-red-100 text-red-700':'bg-blue-100 text-blue-700'}`}>{r.status}</span>
          </article>
        ))}
      </section>
    </div>
  );
}
