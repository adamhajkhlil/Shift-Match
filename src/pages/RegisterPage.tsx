import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { registerProfile, uploadProfileAvatar } from '../services/scheduleService';
import { ProfilePhotoPicker } from '../components/ProfilePhotoPicker';
import { friendlyErrorMessage } from '../utils/errors';
import { requireSupabase } from '../lib/supabase';

export function RegisterPage() {
  const { user, profile, refreshAuth, signOut } = useAuth();
  const navigate = useNavigate();

  const meta = user?.user_metadata || {};
  const defaultFirst = (meta.given_name || (meta.full_name || '').split(' ')[0] || '').trim();
  const defaultLast = (meta.family_name || (meta.full_name || '').split(' ').slice(1).join(' ') || '').trim();

  const [firstName, setFirstName] = useState(defaultFirst);
  const [lastName, setLastName] = useState(defaultLast);
  const [phone, setPhone] = useState('');
  const [weeklyHours, setWeeklyHours] = useState<28 | 40>(40);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return <Navigate to="/login" replace />;
  if (profile) {
    return <Navigate to={profile.status === 'approved' ? '/' : '/pending'} replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) {
      setError('Please enter both your first name and last name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const avatarUrl = avatarFile
        ? await uploadProfileAvatar(user.id, avatarFile)
        : (meta.avatar_url || null);
      await registerProfile({
        userId: user.id,
        email: user.email || '',
        firstName,
        lastName,
        phone,
        avatarUrl,
        weeklyHours,
      });
      // The database trigger creates the management alert. Ask the authenticated
      // dispatcher to deliver that exact pending-registration alert to managers.
      try {
        const { error: pushError } = await requireSupabase().functions.invoke('send-push', {
          body: {
            userIds: [user.id],
            title: 'New Join Request',
            body: `${firstName.trim()} ${lastName.trim()} is waiting for approval.`,
            url: '/registration',
            tag: `join-request-${user.id}`,
            kind: 'account_pending',
          },
        });
        if (pushError) console.warn('Join request push could not be dispatched', pushError);
      } catch (pushError) {
        console.warn('Join request push could not be dispatched', pushError);
      }
      await refreshAuth();
      navigate('/pending', { replace: true });
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-10">
      <form onSubmit={handleSubmit} className="w-full max-w-md card p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Complete your registration</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Confirm your details from Google. An administrator will approve your account before you can view colleagues or schedules.
          </p>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div>
          <label className="label-text">Google Email (verified)</label>
          <input className="input-field bg-slate-100 dark:bg-slate-800" value={user.email || ''} readOnly />
        </div>

        <ProfilePhotoPicker currentUrl={meta.avatar_url || null} onChange={setAvatarFile} disabled={saving} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label-text" htmlFor="firstName">First name *</label>
            <input
              id="firstName"
              className="input-field"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label-text" htmlFor="lastName">Last name *</label>
            <input
              id="lastName"
              className="input-field"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              required
            />
          </div>
        </div>

        <div>
          <label className="label-text" htmlFor="phone">Phone number (optional)</label>
          <input
            id="phone"
            type="tel"
            className="input-field"
            placeholder="+216 XX XXX XXX"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <p className="mt-1 text-xs text-slate-500">Hidden from colleagues by default unless you opt in via Profile settings.</p>
        </div>

        <div className="space-y-2"><label className="label-text">Weekly contract</label><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setWeeklyHours(40)} className={'rounded-xl border p-3 text-sm font-semibold ' + (weeklyHours === 40 ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-slate-200 dark:border-slate-700')}>40 hours / week</button><button type="button" onClick={() => setWeeklyHours(28)} className={'rounded-xl border p-3 text-sm font-semibold ' + (weeklyHours === 28 ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-slate-200 dark:border-slate-700')}>28 hours / week</button></div><p className="text-xs text-slate-500">You can change this later from Home, Schedule, Matches, Offers, or Profile Settings.</p></div>

        <button type="submit" disabled={saving} className="btn-primary w-full py-3">
          {saving ? 'Creating account…' : 'Submit for Approval'}
        </button>

        <button type="button" onClick={signOut} className="btn-secondary w-full">
          Use a different Google account
        </button>
      </form>
    </div>
  );
}
