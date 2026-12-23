import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { updateApplicationSettings } from '../../services/managementService';
import { friendlyErrorMessage } from '../../utils/errors';

export function AppConfigPage() {
  const { settings, refreshAuth } = useAuth();
  const [timezone, setTimezone] = useState(settings?.default_timezone || 'Africa/Tunis');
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
        <p className="text-sm text-slate-600 dark:text-slate-400">Owner-only controls. Shift lengths and rest days are set automatically by each employee’s weekly contract.</p>
      </div>

      <div className="card p-5 space-y-4">
        <div>
          <label className="label-text">Default timezone</label>
          <input className="input-field" value={timezone} onChange={(e) => setTimezone(e.target.value)} required />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-sm">
          <p className="font-semibold">Contract scheduling rules (automatic)</p>
          <p>28h contract: 4 working days × 7 hours, no lunch break, 3 days off.</p>
          <p>40h contract: 5 working days × 8 paid hours, 1-hour break (9-hour shift span), 2 days off.</p>
          <p className="text-xs text-slate-500">Employees choose their days off separately for each weekly schedule. These rules cannot be overridden by global settings.</p>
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
