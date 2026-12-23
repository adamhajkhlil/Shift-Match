import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { updateOwnProfile } from '../services/scheduleService';
import { friendlyErrorMessage } from '../utils/errors';

export function WeeklyContractControl() {
  const { user, profile, refreshAuth } = useAuth();
  const [hours, setHours] = useState<28 | 40>(profile?.weekly_hours === 28 ? 28 : 40);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setHours(profile?.weekly_hours === 28 ? 28 : 40); }, [profile?.weekly_hours]);
  if (!user || !profile) return null;
  const save = async (value: 28 | 40) => {
    setHours(value); setSaving(true); setError('');
    try {
      await updateOwnProfile(user.id, { weekly_hours: value });
      await refreshAuth();
    } catch (e) { setError(friendlyErrorMessage(e)); }
    finally { setSaving(false); }
  };
  return <section className="mb-4 rounded-xl border border-slate-200 bg-white p-3 text-slate-900 shadow-sm space-y-3 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-sm font-bold">My weekly contract</div><p className="text-xs text-slate-600 dark:text-slate-300">Your schedule and matches update immediately when you change contract.</p></div><span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{hours} hours/week</span></div>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" aria-pressed={hours === 40} disabled={saving} onClick={() => void save(40)} className={'flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-60 ' + (hours === 40 ? 'border-brand-600 bg-brand-600 text-white ring-2 ring-brand-500/30 shadow-sm dark:border-brand-400 dark:bg-brand-500 dark:text-white' : 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700')}>{hours === 40 && <span aria-hidden="true">✓</span>}40 hours/week</button>
      <button type="button" aria-pressed={hours === 28} disabled={saving} onClick={() => void save(28)} className={'flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-60 ' + (hours === 28 ? 'border-brand-600 bg-brand-600 text-white ring-2 ring-brand-500/30 shadow-sm dark:border-brand-400 dark:bg-brand-500 dark:text-white' : 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700')}>{hours === 28 && <span aria-hidden="true">✓</span>}28 hours/week</button>
    </div>
    {saving && <p role="status" className="text-xs text-slate-600 dark:text-slate-300">Saving…</p>}
    {error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error}</p>}
  </section>;
}
