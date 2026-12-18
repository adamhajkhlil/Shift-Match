import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { fetchAllEmployeesWithRoles, sendAnnouncement } from '../../services/managementService';
import type { Profile } from '../../types/database';
import { friendlyErrorMessage } from '../../utils/errors';

export function AnnouncementComposerPage() {
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<'everyone' | 'selected_employees'>('everyone');
  const [employees, setEmployees] = useState<Profile[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchAllEmployeesWithRoles()
      .then((list) => setEmployees(list.filter((e) => e.status === 'approved')))
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (audience === 'selected_employees' && selected.length === 0) {
      setError('Select at least one recipient.');
      return;
    }
    setSending(true);
    setError(null);
    setMsg(null);
    try {
      await sendAnnouncement({
        senderId: user.id,
        title,
        body,
        audienceType: audience,
        recipientUserIds: audience === 'everyone' ? [] : selected,
      });
      setTitle('');
      setBody('');
      setSelected([]);
      setMsg('Announcement sent.');
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-2xl">
      <Link to="/management" className="text-sm font-semibold text-brand-600 hover:underline">← Back to management</Link>
      <div>
        <h1 className="text-2xl font-bold">Send Announcement</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">Broadcast official updates to everyone or selected colleagues.</p>
      </div>

      <div className="card p-5 space-y-4">
        <div>
          <label className="label-text">Title</label>
          <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g., Holiday Schedule Reminder" />
        </div>
        <div>
          <label className="label-text">Message</label>
          <textarea className="input-field min-h-[120px]" value={body} onChange={(e) => setBody(e.target.value)} required />
        </div>
        <div>
          <label className="label-text">Audience</label>
          <select className="input-field" value={audience} onChange={(e) => setAudience(e.target.value as 'everyone' | 'selected_employees')}>
            <option value="everyone">All approved employees</option>
            <option value="selected_employees">Selected employees</option>
          </select>
        </div>
        {audience === 'selected_employees' && (
          <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
            {employees.map((emp) => {
              const checked = selected.includes(emp.id);
              return (
                <label key={emp.id} className="flex items-center gap-2 text-sm p-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => setSelected((p) => (checked ? p.filter((x) => x !== emp.id) : [...p, emp.id]))}
                  />
                  {emp.first_name} {emp.last_name}
                </label>
              );
            })}
          </div>
        )}

        {msg && <p className="text-sm font-medium text-emerald-600">{msg}</p>}
        {error && <p className="text-sm font-medium text-red-600">{error}</p>}

        <button type="submit" disabled={sending} className="btn-primary">
          {sending ? 'Sending…' : 'Publish Announcement'}
        </button>
      </div>
    </form>
  );
}
