import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../hooks/useTheme';
import { updateOwnProfile, uploadProfileAvatar } from '../services/scheduleService';
import { ProfilePhotoPicker } from '../components/ProfilePhotoPicker';
import { RoleBadge } from '../components/StatusBadge';
import { friendlyErrorMessage } from '../utils/errors';

export function ProfileSettingsPage() {
  const { user, profile, role, signOut, refreshAuth } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [firstName, setFirstName] = useState(profile?.first_name || '');
  const [lastName, setLastName] = useState(profile?.last_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [weeklyHours, setWeeklyHours] = useState<28 | 40>(profile?.weekly_hours === 28 ? 28 : 40);
  const [contractSaving, setContractSaving] = useState(false);
  const [showPhone, setShowPhone] = useState(Boolean(profile?.show_phone_to_colleagues));
  const [note, setNote] = useState(profile?.availability_note || '');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [language, setLanguage] = useState<'en' | 'fr' | 'ar'>(() => {
    const saved = localStorage.getItem('shiftmatch-language');
    return saved === 'fr' || saved === 'ar' ? saved : 'en';
  });

  useEffect(() => { setWeeklyHours(profile?.weekly_hours === 28 ? 28 : 40); }, [profile?.weekly_hours]);

  const handleContractChange = async (value: 28 | 40) => {
    if (!user || contractSaving || value === weeklyHours) return;
    setWeeklyHours(value);
    setContractSaving(true);
    setMsg(null);
    setErr(null);
    try {
      await updateOwnProfile(user.id, { weekly_hours: value });
      await refreshAuth();
      setMsg('Weekly contract updated.');
    } catch (error) {
      setWeeklyHours(profile?.weekly_hours === 28 ? 28 : 40);
      setErr(friendlyErrorMessage(error));
    } finally {
      setContractSaving(false);
    }
  };

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('shiftmatch-language', language);
    window.dispatchEvent(new Event('shiftmatch:language-change'));
  }, [language]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const avatarUrl = avatarFile ? await uploadProfileAvatar(user.id, avatarFile) : undefined;
      await updateOwnProfile(user.id, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        phone: phone.trim() || null,
        show_phone_to_colleagues: showPhone,
        availability_note: note.trim() || null,
        ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
      });
      await refreshAuth();
      setAvatarFile(null);
      setMsg('Profile updated.');
    } catch (error) {
      setErr(friendlyErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 max-w-2xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Profile & Settings</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">{profile?.email}</p>
        </div>
        <RoleBadge role={role} />
      </div>

      <form onSubmit={handleSave} className="card p-5 space-y-4">
        <ProfilePhotoPicker currentUrl={profile?.avatar_url} onChange={setAvatarFile} disabled={saving} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label-text">First name</label>
            <input className="input-field" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
          </div>
          <div>
            <label className="label-text">Last name</label>
            <input className="input-field" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
          </div>
        </div>

        <div>
          <label className="label-text">Phone number (optional)</label>
          <input className="input-field" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+216 XX XXX XXX" />
          <label className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input type="checkbox" checked={showPhone} onChange={(e) => setShowPhone(e.target.checked)} />
            Allow approved colleagues to see my phone number in the directory
          </label>
        </div>

        <div className="space-y-2"><label className="label-text">Weekly contract</label><div className="grid grid-cols-2 gap-2"><button type="button" disabled={contractSaving || saving} aria-pressed={weeklyHours === 40} onClick={() => void handleContractChange(40)} className={'rounded-xl border p-3 text-sm font-semibold ' + (weeklyHours === 40 ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-slate-200 dark:border-slate-700')}>{contractSaving && weeklyHours === 40 ? 'Saving…' : '40 hours / week'}</button><button type="button" disabled={contractSaving || saving} aria-pressed={weeklyHours === 28} onClick={() => void handleContractChange(28)} className={'rounded-xl border p-3 text-sm font-semibold ' + (weeklyHours === 28 ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-slate-200 dark:border-slate-700')}>{contractSaving && weeklyHours === 28 ? 'Saving…' : '28 hours / week'}</button></div><p className="text-xs text-slate-500 dark:text-slate-400">Changes are saved immediately and synced with My Schedule.</p></div>

        <div>
          <label className="label-text">Availability status note</label>
          <input className="input-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g., Open to morning swaps in December" />
        </div>

        {msg && <div className="text-sm text-emerald-600 font-medium">{msg}</div>}
        {err && <div className="text-sm text-red-600 font-medium">{err}</div>}

        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </form>

      <div className="card p-5 space-y-3">
        <h2 className="font-bold text-base">Quick Links & Preferences</h2>
        <div className="space-y-2"><label className="label-text" htmlFor="app-language">Interface language</label><select id="app-language" className="input-field" value={language} onChange={(e) => setLanguage(e.target.value as 'en' | 'fr' | 'ar')}><option value="en">English</option><option value="fr">Français</option><option value="ar">العربية</option></select><p className="text-xs text-slate-500">Arabic enables right-to-left layout. Navigation labels follow your selection; some detailed screens may still display English text.</p></div>
        <div className="flex flex-wrap gap-2">
          <Link to="/settings/notifications" className="btn-secondary">Notification Settings</Link>
          <Link to="/settings/permissions" className="btn-secondary">App Permissions</Link>
          <Link to="/swaps" className="btn-secondary">Swap History</Link>
          <Link to="/attendance" className="btn-secondary">Attendance & History</Link>
          <Link to="/favorites" className="btn-secondary">Favorite Colleagues</Link>
          <Link to="/teams" className="btn-secondary">My Team</Link>
          <button type="button" onClick={toggleTheme} className="btn-secondary">
            Theme: {theme === 'dark' ? 'Dark' : 'Light'}
          </button>
        </div>
      </div>

      <div className="card p-5 space-y-2 text-xs text-slate-600 dark:text-slate-400">
        <h2 className="font-bold text-sm text-slate-900 dark:text-white">Install ShiftMatch on Your Phone</h2>
        <p><strong>Android (Chrome):</strong> Tap the three-dot menu (⋮) → <em>Install app</em> or <em>Add to Home screen</em>.</p>
        <p><strong>iPhone (Safari, iOS 16.4+):</strong> Open in Safari → tap <em>Share</em> → <em>Add to Home Screen</em> → open ShiftMatch from the new icon to enable push notifications.</p>
      </div>

      <button onClick={signOut} className="btn-danger w-full sm:w-auto">Sign Out</button>
    </div>
  );
}
