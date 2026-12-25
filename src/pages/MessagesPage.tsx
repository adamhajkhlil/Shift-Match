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
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);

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

  const removeConversation = async (conversation: Conversation) => {
    if (!user || deletingConversationId) return;
    const title = getTitle(conversation);
    if (!window.confirm(`Remove “${title}” from your Messages list? Other participants will keep the conversation.`)) return;
    setDeletingConversationId(conversation.id);
    setError(null);
    try {
      const { error: removeError } = await requireSupabase().rpc('remove_own_conversation', { p_conversation_id: conversation.id });
      if (removeError) throw removeError;
      setConversations((current) => current.filter((item) => item.id !== conversation.id));
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setDeletingConversationId(null);
    }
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
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 via-brand-600 to-indigo-700 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950 p-5 sm:p-6 text-white shadow-sm">
        <div className="absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-100 dark:text-indigo-300">Stay connected</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight">Messages</h1>
              <p className="mt-1 max-w-md text-sm text-blue-100 dark:text-slate-300">Your conversations with colleagues and management, all in one place.</p>
            </div>
            <div className="rounded-2xl bg-white/15 p-3 text-2xl" aria-hidden="true">✉</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/announcements" className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors">Announcements <span aria-hidden="true">→</span></Link>
            <button onClick={openGroupCreator} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-brand-700 shadow-sm hover:bg-blue-50 transition-colors">＋ New group</button>
          </div>
        </div>
      </section>

      {showGroupForm && (
        <form onSubmit={handleCreateGroup} className="card p-5 space-y-4 !bg-white dark:!bg-slate-900">
          <div><h2 className="font-bold text-base text-slate-900 dark:text-white">Create a group</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Choose a name and add colleagues to start chatting together.</p></div>
          <input
            className="input-field"
            placeholder="Group name (e.g., Weekend Shift Team)"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            required
          />
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200"><input type="checkbox" checked={selectedIds.length === colleagues.length && colleagues.length > 0} onChange={(e) => { const checked = e.target.checked; setSelectAllColleagues(checked); setSelectedIds(checked ? colleagues.map((p) => p.id) : []); }} /> Select All Colleagues ({colleagues.length})</label>
          <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
            {colleagues.map((p) => {
              const checked = selectedIds.includes(p.id);
              return (
                <label key={p.id} className="flex items-center gap-2 text-sm p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelectedIds((prev) => (checked ? prev.filter((x) => x !== p.id) : [...prev, p.id]))
                    }
                  />
                  <PersonAvatar name={`${p.first_name} ${p.last_name}`} avatarUrl={p.avatar_url} size="sm" />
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

      <section className="space-y-3">
        <div className="relative">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">⌕</span>
          <input type="search" className="input-field !rounded-2xl !py-3.5 !pl-11 !pr-4 !bg-white dark:!bg-slate-900" placeholder="Search messages or find a colleague…" value={search}
            onChange={(e) => { setSearch(e.target.value); if (e.target.value.trim().length >= 2) void searchUsers(e.target.value); else setUserResults([]); }} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Your conversations</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{filtered.length} {filtered.length === 1 ? 'conversation' : 'conversations'}</p>
          </div>
          <button type="button" className="btn-secondary !rounded-xl !py-2" onClick={() => { setShowAllUsers((v) => !v); if (!showAllUsers) void searchUsers(''); }}>{showAllUsers ? 'Hide people' : '＋ Find people'}</button>
        </div>
      </section>
      {(showAllUsers || search.trim().length >= 2) && (
        <section className="card p-4 space-y-3 !bg-white dark:!bg-slate-900">
          <div><h2 className="font-bold text-slate-900 dark:text-white">{showAllUsers ? 'All colleagues' : 'People'}</h2><p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Start a private conversation with an approved colleague.</p></div>
          {userSearchLoading ? <p className="text-sm text-slate-500 dark:text-slate-400">Searching…</p> : userResults.length === 0 ? <p className="text-sm text-slate-500 dark:text-slate-400">No colleagues found.</p> : userResults.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
              <div className="min-w-0 flex items-center gap-3"><PersonAvatar name={`${p.first_name} ${p.last_name}`} avatarUrl={p.avatar_url} onClick={() => void startDirectMessage(p.id)} /><div className="min-w-0"><button type="button" onClick={() => void startDirectMessage(p.id)} className="font-semibold text-sm text-left text-slate-900 dark:text-white hover:text-brand-600 dark:hover:text-brand-300">{p.first_name} {p.last_name}</button><div className="text-xs text-slate-500 dark:text-slate-400 truncate">{p.email}</div></div></div>
              <button type="button" className="btn-secondary shrink-0 !py-2" onClick={() => void startDirectMessage(p.id)}>Message</button>
            </div>
          ))}
        </section>
      )}

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200">{error}</div>}

      {loading ? (
        <p className="text-sm text-slate-500">Loading conversations…</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No conversations yet"
          description="Open the Employee Directory or a match result to start a private conversation with any approved colleague."
          action={<Link to="/directory" className="btn-primary">Browse Directory</Link>}
        />
      ) : (
        <div className="space-y-2.5">
          {filtered.map((c) => {
            const title = getTitle(c);
            const avatarUrl = c.type === 'group' ? undefined : c.members?.find((m) => m.user_id !== user?.id)?.profile?.avatar_url;
            const unread = (c.unread_count ?? 0) > 0;
            return (
              <div key={c.id} className={`group relative flex items-center gap-3 overflow-hidden rounded-2xl border p-3.5 sm:p-4 transition-all hover:-translate-y-0.5 hover:shadow-md ${unread ? 'border-brand-200 bg-brand-50/70 dark:border-brand-800 dark:bg-slate-900' : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'}`}>
                {unread && <span className="absolute inset-y-0 left-0 w-1 bg-brand-600" />}
                <Link to={`/messages/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="relative shrink-0">
                    {c.type === 'group' ? <PersonAvatar name={title} size="lg" /> : <PersonAvatar name={title} avatarUrl={avatarUrl} size="lg" />}
                    {unread && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-brand-600 dark:border-slate-900" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`truncate text-sm ${unread ? 'font-extrabold text-slate-950 dark:text-white' : 'font-bold text-slate-800 dark:text-slate-100'}`}>{title}</span>
                      {c.is_management_channel && <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">Management</span>}
                      {c.type === 'group' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">Group</span>}
                    </div>
                    <p className={`mt-1 truncate text-xs ${unread ? 'font-semibold text-slate-700 dark:text-slate-200' : 'text-slate-500 dark:text-slate-400'}`}>{c.last_message || 'No messages yet — say hello'}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {c.last_message_at && <span className="text-[10px] text-slate-400 dark:text-slate-500">{formatTimestampLocal(c.last_message_at)}</span>}
                    {unread && <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-brand-600 px-2 py-1 text-[10px] font-extrabold text-white">{c.unread_count}</span>}
                  </div>
                </Link>
                <button type="button" onClick={() => void removeConversation(c)} disabled={deletingConversationId === c.id}
                  aria-label={`Remove conversation with ${title}`} title="Remove conversation"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:text-slate-500 dark:hover:bg-red-950/40 dark:hover:text-red-400">
                  {deletingConversationId === c.id ? <span className="text-xs">…</span> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" /></svg>}
                </button>
              </div>       </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
