import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { requireSupabase } from '../lib/supabase';
import { createGroupConversation, fetchConversations, getOrCreatePrivateConversation } from '../services/messageService';
import type { Conversation, Profile } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { EmptyState } from '../components/EmptyState';
import { friendlyErrorMessage } from '../utils/errors';
import { PersonAvatar } from '../components/PersonAvatar';

export function MessagesPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Group creation state
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [colleagues, setColleagues] = useState<Array<Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>>>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectAllColleagues, setSelectAllColleagues] = useState(false);
  const [showAllUsers, setShowAllUsers] = useState(false);
  const [userResults, setUserResults] = useState<Array<Pick<Profile, 'id' | 'first_name' | 'last_name' | 'email' | 'avatar_url'>>>([]);
  const [userSearchLoading, setUserSearchLoading] = useState(false);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const list = await fetchConversations(user.id);
      setConversations(list);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [user]);

  const openGroupCreator = async () => {
    setShowGroupForm((v) => !v);
    if (colleagues.length === 0) {
      const sb = requireSupabase();
      const { data } = await sb
        .from('profiles')
        .select('id, first_name, last_name, avatar_url')
        .eq('status', 'approved')
        .neq('id', user?.id || '');
      const list = (data || []) as Array<Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>>;
      setColleagues(list);
      if (selectAllColleagues) setSelectedIds(list.map((p) => p.id));
    }
  };

  const searchUsers = async (term: string) => {
    const sb = requireSupabase();
    setUserSearchLoading(true);
    try {
      let query = sb.from('profiles').select('id, first_name, last_name, email, avatar_url').eq('status', 'approved').neq('id', user?.id || '').order('first_name').limit(100);
      if (term.trim()) query = query.or('first_name.ilike.%' + term.trim() + '%,last_name.ilike.%' + term.trim() + '%,email.ilike.%' + term.trim() + '%');
      const { data, error } = await query;
      if (error) throw error;
      setUserResults((data || []) as Array<Pick<Profile, 'id' | 'first_name' | 'last_name' | 'email' | 'avatar_url'>>);
    } catch (err) { setError(friendlyErrorMessage(err)); } finally { setUserSearchLoading(false); }
  };

  const startDirectMessage = async (personId: string) => {
    try { const id = await getOrCreatePrivateConversation(personId); navigate('/messages/' + id); }
    catch (err) { setError(friendlyErrorMessage(err)); }
  };

  const handleCreateGroup = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !groupName.trim() || selectedIds.length === 0) {
      setError('Enter a group name and select at least one colleague.');
      return;
    }
    try {
      const id = await createGroupConversation(groupName, selectedIds, user.id);
      navigate(`/messages/${id}`);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    }
  };

  const getTitle = (c: Conversation) => {
    if (c.type === 'group') return c.name || 'Group Conversation';
    const other = c.members?.find((m) => m.user_id !== user?.id)?.profile;
    return other ? `${other.first_name} ${other.last_name}` : 'Private Conversation';
  };

  const filtered = conversations.filter((c) =>
    getTitle(c).toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Messages</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Private chats, group conversations, and direct management messages.</p>
        </div>
        <div className="flex gap-2">
          <Link to="/announcements" className="btn-secondary">Announcements</Link>
          <button onClick={openGroupCreator} className="btn-primary">+ New Group</button>
        </div>
      </div>

      {showGroupForm && (
        <form onSubmit={handleCreateGroup} className="card p-5 space-y-4">
          <h2 className="font-bold text-base">Create Group Conversation</h2>
          <input
            className="input-field"
            placeholder="Group name (e.g., Weekend Shift Team)"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            required
          />
          <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={selectedIds.length === colleagues.length && colleagues.length > 0} onChange={(e) => { const checked = e.target.checked; setSelectAllColleagues(checked); setSelectedIds(checked ? colleagues.map((p) => p.id) : []); }} /> Select All Colleagues ({colleagues.length})</label>
          <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
            {colleagues.map((p) => {
              const checked = selectedIds.includes(p.id);
              return (
                <label key={p.id} className="flex items-center gap-2 text-sm p-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedIds((prev) => (checked ? prev.filter((x) => x !== p.id) : [...prev, p.id]))
                    }
                  />
                  <span className="w-8 h-8 shrink-0 rounded-full overflow-hidden bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold flex items-center justify-center">{p.avatar_url ? <img src={p.avatar_url} alt="" className="w-full h-full object-cover" /> : <>{p.first_name[0]}{p.last_name[0]}</>}</span>
                  {p.first_name} {p.last_name}
                </label>
              );
            })}
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary">Create Group</button>
            <button type="button" onClick={() => setShowGroupForm(false)} className="btn-secondary">Cancel</button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        <input type="search" className="input-field max-w-md" placeholder="Search conversations and colleagues…" value={search}
          onChange={(e) => { setSearch(e.target.value); if (e.target.value.trim().length >= 2) void searchUsers(e.target.value); else setUserResults([]); }} />
        <button type="button" className="btn-secondary" onClick={() => { setShowAllUsers((v) => !v); if (!showAllUsers) void searchUsers(''); }}>{showAllUsers ? 'Hide Users' : 'Show All Users'}</button>
      </div>
      {(showAllUsers || search.trim().length >= 2) && (
        <section className="card p-4 space-y-2">
          <h2 className="font-semibold">{showAllUsers ? 'All Approved Users' : 'People'}</h2>
          {userSearchLoading ? <p className="text-sm text-slate-500">Searching…</p> : userResults.length === 0 ? <p className="text-sm text-slate-500">No colleagues found.</p> : userResults.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 py-2">
              <div className="min-w-0 flex items-center gap-3"><button type="button" onClick={() => void startDirectMessage(p.id)} aria-label={`Message ${p.first_name} ${p.last_name}`} className="w-9 h-9 shrink-0 rounded-full overflow-hidden bg-brand-100 dark:bg-brand-900/50 text-brand-700 dark:text-brand-300 font-bold flex items-center justify-center">{p.avatar_url ? <img src={p.avatar_url} alt="" className="w-full h-full object-cover" /> : <>{p.first_name[0]}{p.last_name[0]}</>}</button><div className="min-w-0"><button type="button" onClick={() => void startDirectMessage(p.id)} className="font-medium text-sm text-left hover:text-brand-600">{p.first_name} {p.last_name}</button><div className="text-xs text-slate-500 truncate">{p.email}</div></div></div>
              <button type="button" className="btn-secondary shrink-0" onClick={() => void startDirectMessage(p.id)}>Message</button>
            </div>
          ))}
        </section>
      )}

      {error && <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading conversations…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          description="Open the Employee Directory or a match result to start a private conversation with any approved colleague."
          action={<Link to="/directory" className="btn-primary">Browse Directory</Link>}
        />
      ) : (
        <div className="space-y-2">
          {filtered.map((c) => (
            <Link key={c.id} to={`/messages/${c.id}`} className="card p-4 flex items-center justify-between gap-3 hover:border-brand-400 transition-colors">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {c.type === "group" ? <PersonAvatar name={getTitle(c)} size="lg" /> : <PersonAvatar name={getTitle(c)} avatarUrl={c.members?.find((m) => m.user_id !== user?.id)?.profile?.avatar_url} size="lg" />}<span className="font-semibold text-sm truncate">{getTitle(c)}</span>
                  {c.is_management_channel && (
                    <span className="rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300 px-2 py-0.5 text-[10px] font-bold uppercase">
                      Management
                    </span>
                  )}
                  {c.type === 'group' && (
                    <span className="rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 px-2 py-0.5 text-[10px] font-semibold uppercase">
                      Group
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 truncate mt-0.5">{c.last_message || 'No messages yet'}</p>
              </div>
              <div className="text-right shrink-0 space-y-1">
                {c.last_message_at && (
                  <div className="text-[11px] text-slate-400">{formatTimestampLocal(c.last_message_at)}</div>
                )}
                {(c.unread_count ?? 0) > 0 && (
                  <span className="inline-flex items-center justify-center rounded-full bg-brand-600 text-white text-[11px] font-bold px-2 py-0.5">
                    {c.unread_count}
                  </span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
