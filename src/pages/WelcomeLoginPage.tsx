import { useState } from 'react';
import { Navigate, Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { friendlyErrorMessage } from '../utils/errors';

export function WelcomeLoginPage() {
  const { configured, loading, user, profile, signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user) {
    if (!profile) return <Navigate to="/register" replace />;
    if (profile.status !== 'approved') return <Navigate to="/pending" replace />;
    return <Navigate to="/" replace />;
  }

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(friendlyErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-brand-50 via-white to-slate-100 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 px-4 py-10">
      <div className="w-full max-w-md card p-8 space-y-6">
        <div className="text-center space-y-3">
          <img src="/icons/icon-192.png" alt="ShiftMatch logo" className="w-16 h-16 mx-auto rounded-2xl shadow-md" />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">ShiftMatch</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Exchange rotating weekly schedules, discover reciprocal matches, message colleagues, and get supervisor approval — all in one place.
          </p>
        </div>

        {!configured && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-semibold">Setup required before sign-in</p>
            <p>
              This deployment does not yet have <code className="font-mono">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> configured. Follow{' '}
              <span className="font-semibold">docs/SETUP_GUIDE.md</span> to connect your free Supabase project and Google OAuth.
            </p>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <button
          onClick={handleGoogleSignIn}
          disabled={busy || !configured}
          className="w-full flex items-center justify-center gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.4H12v4.5h6.5a5.6 5.6 0 01-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
            <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0012 24z" />
            <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 010-4.6V6.6H1.3a12 12 0 000 10.8l4-3.1z" />
            <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 001.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
          </svg>
          {busy ? 'Redirecting to Google…' : 'Continue with Google'}
        </button>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-center space-y-2 text-xs text-slate-500">
          <p>New accounts require approval from the Owner or an authorized supervisor before accessing colleague schedules.</p>
          <p>
            Initial administrator?{' '}
            <Link to="/setup-owner" className="text-brand-600 dark:text-brand-400 font-semibold hover:underline">
              Complete Owner setup
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
