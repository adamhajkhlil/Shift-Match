import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import { getOrCreatePrivateConversation } from '../services/messageService';
import type { AppRole, Profile } from '../types/database';
import { RoleBadge } from '../components/StatusBadge';
import { friendlyErrorMessage } from '../utils/errors';

interface DirectoryEntry extends Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url' | 'availability_note' | 'show_phone_to_colleagues' | 'phone'> {
  role: AppRole;
}

export function DirectoryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const sb = requireSupabase();
        const [pRes, rRes] = await Promise.all([
          sb
            .from('profiles')
            .select('id, first_name, last_name, avatar_url, availability_note, show_phone_to_colleagues, phone')
            .eq('status', 'approved')
            .order('first_name', { ascending: true }),
          sb.from('user_roles').select('user_id, role'),
        ]);
        if (pRes.error) throw pRes.error;
        const roleMap = new Map((rRes.data || []).map((r) => [r.user_id, r.role as AppRole]));
        setEntries(
          (pRes.data || []).map((p) => ({
            ...(p as DirectoryEntry),
            role: roleMap.get(p.id) || 'employee',
          }))
        );
      } catch (err) {
        setError(friendlyErrorMessage(err));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const handleMessage = async (otherId: string) => {
    try {
      const convId = await getOrCreatePrivateConversation(otherId);
      navigate(`/messages/${convId}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const filtered = entries.filter((e) =>
    `${e.first_name} ${e.last_name}`.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Employee Directory</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Approved colleagues you can message or arrange swaps with. Phone numbers stay hidden unless explicitly shared.
        </p>
      </div>

      <input
        type="search"
        className="input-field max-w-md"
        placeholder="Search colleagues by name…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading directory…</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((person) => (
            <div key={person.id} className="card p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start gap-3">
                <button type="button" onClick={() => person.id !== user?.id && void handleMessage(person.id)} aria-label={`Message ${person.first_name} ${person.last_name}`} className="w-10 h-10 rounded-full bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold flex items-center justify-center shrink-0 overflow-hidden focus:outline-none focus:ring-2 focus:ring-brand-500">
                  {person.avatar_url ? (
                    <img src={person.avatar_url} alt={`${person.first_name} ${person.last_name}`} className="h-full w-full object-cover" />
                  ) : (
                    <>{person.first_name[0]}{person.last_name[0]}</>
                  )}
                </button>
                <div className="min-w-0">
                  <button type="button" onClick={() => person.id !== user?.id && void handleMessage(person.id)} className="font-semibold text-sm truncate text-left hover:text-brand-600">{person.first_name} {person.last_name}</button>
                  <div className="mt-0.5"><RoleBadge role={person.role} /></div>
                  {person.availability_note && (
                    <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">{person.availability_note}</p>
                  )}
                  {person.show_phone_to_colleagues && person.phone && (
                    <p className="mt-1 text-xs text-slate-500">{person.phone}</p>
                  )}
                </div>
              </div>
              {person.id !== user?.id && (
                <button onClick={() => handleMessage(person.id)} className="btn-secondary w-full py-2 text-xs">
                  Send Message
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
