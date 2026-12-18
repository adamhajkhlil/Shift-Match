import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { updateApplicationSettings } from '../../services/managementService';
import { friendlyErrorMessage } from '../../utils/errors';

export function AppConfigPage() {
  const { settings, refreshAuth } = useAuth();
  const [timezone, setTimezone] = useState(settings?.default_timezone || 'Africa/Tunis');
  const [shiftSpan, setShiftSpan] = useState(settings?.shift_span_minutes ?? 540);
  const [breakMin, setBreakMin] = useState(settings?.break_duration_minutes ?? 60);
  const [daysOff, setDaysOff] = useState(settings?.weekly_days_off_count ?? 2);
  const [requireApproval, setRequireApproval] = useState(settings?.require_management_approval ?? true);
  const [allowGroups, setAllowGroups] = useState(settings?.employees_can_create_groups ?? true);
  const [matchExpiry, setMatchExpiry] = useState(settings?.match_expiration_days ?? 14);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    try {
      await updateApplicationSettings({
        default_timezone: timezone,
        shift_span_minutes: Number(shiftSpan),
        break_duration_minutes: Number(breakMin),
        weekly_days_off_count: Number(daysOff),
        require_management_approval: requireApproval,
        employees_can_create_groups: allowGroups,
        match_expiration_days: Number(matchExpiry),
      });
      await refreshAuth();
      setMsg('Application settings saved.');
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-5 max-w-2xl">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">Application Configuration</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Owner-only rules enforced across schedules, matching, and chats.</p>
      </div>

      <div className="card p-5 space-y-4">
        <div>
          <label className="label-text">Default timezone</label>
          <input className="input-field" value={timezone} onChange={(e) => setTimezone(e.target.value)} required />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="label-text">Shift span (minutes)</label>
            <input type="number" className="input-field" value={shiftSpan} onChange={(e) => setShiftSpan(Number(e.target.value))} min={60} max={1440} />
          </div>
          <div>
            <label className="label-text">Break (minutes)</label>
            <input type="number" className="input-field" value={breakMin} onChange={(e) => setBreakMin(Number(e.target.value))} min={0} max={240} />
          </div>
          <div>
            <label className="label-text">Weekly days off</label>
            <input type="number" className="input-field" value={daysOff} onChange={(e) => setDaysOff(Number(e.target.value))} min={1} max={4} />
          </div>
        </div>
        <div>
          <label className="label-text">Match expiration (days)</label>
          <input type="number" className="input-field max-w-xs" value={matchExpiry} onChange={(e) => setMatchExpiry(Number(e.target.value))} min={1} />
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
          Require management approval for swaps
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={allowGroups} onChange={(e) => setAllowGroups(e.target.checked)} />
          Allow employees to create group conversations
        </label>

        {msg && <p className="text-sm font-medium text-emerald-600">{msg}</p>}
        {error && <p className="text-sm font-medium text-red-600">{error}</p>}

        <button type="submit" className="btn-primary">Save Configuration</button>
      </div>
    </form>
  );
}
