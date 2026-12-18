import { Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { AccountStatusBadge } from '../components/StatusBadge';

export function PendingApprovalPage() {
  const { user, profile, refreshAuth, signOut } = useAuth();

  if (!user) return <Navigate to="/login" replace />;
  if (!profile) return <Navigate to="/register" replace />;
  if (profile.status === 'approved') return <Navigate to="/" replace />;

  const titles: Record<string, string> = {
    pending: 'Account awaiting approval',
    rejected: 'Registration not approved',
    suspended: 'Account suspended',
  };

  const descriptions: Record<string, string> = {
    pending:
      'Your Google account is verified and your registration has been submitted. The ShiftMatch Owner or an authorized supervisor must approve your account before you can access employee directories, schedules, matches, or messages.',
    rejected:
      'Your registration request was declined by management. If you believe this was a mistake, please contact your supervisor directly.',
    suspended:
      'Your ShiftMatch access has been temporarily suspended by management. You cannot view schedules, create offers, or send messages while suspended.',
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-10">
      <div className="w-full max-w-md card p-8 text-center space-y-5">
        <AccountStatusBadge status={profile.status} />
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">{titles[profile.status]}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{descriptions[profile.status]}</p>

        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 text-left text-xs text-slate-600 dark:text-slate-300 space-y-1">
          <div><span className="font-semibold">Name:</span> {profile.first_name} {profile.last_name}</div>
          <div><span className="font-semibold">Email:</span> {profile.email}</div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button onClick={() => refreshAuth()} className="btn-primary w-full">
            Check status again
          </button>
          <button onClick={signOut} className="btn-secondary w-full">
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
