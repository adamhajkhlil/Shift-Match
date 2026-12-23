import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { updateOwnProfile } from '../services/scheduleService';
import { friendlyErrorMessage } from '../utils/errors';

export function WeeklyContractControl() {
  const { user, profile, refreshAuth } = useAuth();
  const [hours, setHours] = useState<28 | 40>(profile?.weekly_hours === 28 ? 28 : 40);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setHours(profile?.weekly_hours === 28 ? 28 : 40); }, [profile?.weekly_hours]);
  if (!user || !profile) return null;
  const save = async (value: 28 | 40) => {
    setHours(value); setSaving(true); setMessage(''); setError('');
    try {
      await updateOwnProfile(user.id, { weekly_hours: value });
      await refreshAuth();
      setMessage('Contract updated. Matching will now use this weekly-hours group.');
    } catch (e) { setError(friendlyErrorMessage(e)); }
    finally { setSaving(false); }
  };
  return <section className="mb-4 rounded-xl border border-brand-200 dark:border-brand-900 bg-brand-50/70 dark:bg-brand-950/30 p-3 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="text-sm font-bold">My weekly contract</div><p className="text-xs text-slate-500 dark:text-slate-400">Your schedule and matches update immediately when you change contract.</p></div><span className="text-xs font-bold text-brand-700 dark:text-brand-300">{hours} hours/week</span></div>
    <div className="grid grid-cols-2 gap-2">
      <button type="button" disabled={saving} onClick={() => void save(40)} className={'rounded-lg border px-3 py-2 text-sm font-semibold ' + (hours === 40 ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900')}>40 hours/week</button>
      <button type="button" disabled={saving} onClick={() => void save(28)} className={'rounded-lg border px-3 py-2 text-sm font-semibold ' + (hours === 28 ? 'border-brand-500 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900')}>28 hours/week</button>
    </div>
    {saving && <p className="text-xs text-slate-500">Saving…</p>}
    {message && <p role="status" className="text-xs text-emerald-600">{message}</p>}
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
  </section>;
}
