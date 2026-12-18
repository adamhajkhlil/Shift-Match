import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { claimInitialOwner } from '../../services/managementService';
import { friendlyErrorMessage } from '../../utils/errors';

export function OwnerSetupPage() {
  const { user, signInWithGoogle, refreshAuth, configured } = useAuth();
  const navigate = useNavigate();
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!secret.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await claimInitialOwner(secret.trim());
      setSuccess(res.message || 'Owner account initialized.');
      await refreshAuth();
      setTimeout(() => navigate('/management'), 1000);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-10">
      <div className="w-full max-w-md card p-7 space-y-5">
        <div>
          <h1 className="text-xl font-bold">Initial Owner Setup</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            One-time secure bootstrap. Once redeemed, this setup mechanism is permanently locked.
          </p>
        </div>

        {!user ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-700 dark:text-slate-300">
              Step 1: Sign in with the Google account you want to become the Owner.
            </p>
            <button onClick={() => signInWithGoogle()} disabled={!configured} className="btn-primary w-full">
              Continue with Google
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3 text-xs">
              Signed in as: <strong>{user.email}</strong>
            </div>
            <div>
              <label className="label-text" htmlFor="ownerSecret">One-time setup secret</label>
              <input
                id="ownerSecret"
                type="password"
                className="input-field"
                placeholder="Paste your OWNER_SETUP_SECRET"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                required
              />
              <p className="mt-1 text-xs text-slate-500">
                Set in Supabase Dashboard → Edge Functions → Secrets as <code className="font-mono">OWNER_SETUP_SECRET</code>.
              </p>
            </div>

            {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
            {success && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-700">{success}</div>}

            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? 'Verifying…' : 'Claim Owner Role'}
            </button>
          </form>
        )}

        <div className="text-center text-xs">
          <Link to="/login" className="text-brand-600 font-semibold hover:underline">← Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
