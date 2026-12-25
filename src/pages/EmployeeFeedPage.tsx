import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useAuth } from '../hooks/useAuth';
import { supabase } from '../lib/supabase';
import { PersonAvatar } from '../components/PersonAvatar';
import {
  createFeedComment, createFeedPost, deleteFeedComment, deleteFeedPost,
  fetchEmployeeFeed, reactToFeedComment, reactToFeedPost,
  type FeedComment, type FeedPost, type FeedReactionKind,
} from '../services/employeeFeedService';
import { friendlyErrorMessage } from '../utils/errors';

import React from 'react';

// Keep mention IDs invisible while composing, then
// serialized to the notification token only when the post/comment is submitted.
const ZW0 = '\u200b';
const ZW1 = '\u200c';
const ZW_START = '\u2063';
const ZW_END = '\u2064';
function encodeMention(name: string, id: string): string {
  const bits = [...id].map((char) => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const hidden = bits.split('').map((digit) => parseInt(digit, 16).toString(2).padStart(4, '0')).join('').replace(/0/g, ZW0).replace(/1/g, ZW1);
  return name + ZW_START + hidden + ZW_END;
}
function restoreMentionMetadata(previous: string, next: string): string {
  let restored = next;
  let cursor = 0;
  while (true) {
    const marker = previous.indexOf(ZW_START, cursor);
    if (marker < 0) break;
    const end = previous.indexOf(ZW_END, marker + 1);
    if (end < 0) break;
    const boundary = Math.max(previous.lastIndexOf(' ', marker - 1), previous.lastIndexOf('\n', marker - 1), previous.lastIndexOf('\t', marker - 1)) + 1;
    const name = previous.slice(boundary, marker);
    const fullToken = previous.slice(boundary, end + 1);
    if (name && restored.includes(name) && !restored.includes(fullToken)) restored = restored.replace(name, fullToken);
    cursor = end + 1;
  }
  return restored;
}
function serializeMentions(value: string): string {
  let result = '';
  let cursor = 0;
  while (true) {
    const marker = value.indexOf(ZW_START, cursor);
    if (marker < 0) return result + value.slice(cursor);
    const end = value.indexOf(ZW_END, marker + 1);
    if (end < 0) return result + value.slice(cursor);
    const boundary = Math.max(value.lastIndexOf(' ', marker - 1), value.lastIndexOf('\n', marker - 1), value.lastIndexOf('\t', marker - 1)) + 1;
    const name = value.slice(boundary, marker);
    const hidden = value.slice(marker + 1, end);
    const bits = hidden.replaceAll(ZW0, '0').replaceAll(ZW1, '1');
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    const id = hex.match(/.{1,2}/g)?.map((part) => String.fromCharCode(parseInt(part, 16))).join('') || '';
    result += value.slice(cursor, boundary) + (name && /^[0-9a-f-]{36}$/i.test(id) ? `@[${name}](${id})` : name);
    cursor = end + 1;
  }
}
function renderFeedText(value: string): React.ReactNode[] {
  const parts = value.split(/(@\[[^\]]+\]\([0-9a-fA-F-]{36}\))/g);
  return parts.map((part, index) => {
    const match = part.match(/^@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)$/);
    return match ? <Link key={index} to={`/colleagues/${match[2]}`} className="font-semibold text-brand-600 hover:underline dark:text-brand-300">{match[1]}</Link> : <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

const REACTIONS: { value: FeedReactionKind; emoji: string; label: string }[] = [
  { value: 'like', emoji: '👍', label: 'Like' },
  { value: 'love', emoji: '❤️', label: 'Love' },
  { value: 'haha', emoji: '😂', label: 'Haha' },
  { value: 'wow', emoji: '😮', label: 'Wow' },
  { value: 'sad', emoji: '😢', label: 'Sad' },
  { value: 'angry', emoji: '😡', label: 'Angry' },
];

async function compressPhoto(file: File): Promise<File> {
  if (file.type === 'image/gif') {
    if (file.size > 8 * 1024 * 1024) throw new Error('GIFs must be 8 MB or smaller.');
    return file; // Keep animation intact.
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Please choose a JPG, PNG, WebP photo, or an animated GIF.');
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo compression is not available on this device.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not compress this photo.')), 'image/webp', 0.78));
    if (blob.size > 8 * 1024 * 1024) throw new Error('This photo is still too large after compression.');
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp', lastModified: Date.now() });
  } catch (error) {
    if (error instanceof Error && error.message.includes('too large')) throw error;
    if (file.size <= 8 * 1024 * 1024) return file;
    throw new Error('This photo could not be compressed. Please choose a smaller image.');
  }
}

function MediaGrid({ paths, urls, types }: { paths: string[]; urls: string[]; types: string[] }) {
  if (!paths.length) return null;
  return (
    <div className={paths.length === 1 ? 'mt-3 overflow-hidden rounded-xl' : 'mt-3 grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl'}>
      {paths.map((path, index) => {
        const url = urls[index];
        if (!url) return null;
        return (
        <a key={path} href={url} target="_blank" rel="noreferrer" className="block overflow-hidden bg-slate-100 dark:bg-slate-800">
          <img src={url} alt="Employee shared photo" loading="lazy" className={paths.length === 1 ? 'max-h-[520px] w-full object-contain' : 'h-44 w-full object-cover'} />
          {types[index] === 'image/gif' && <span className="sr-only">Animated GIF</span>}
        </a>
        );
      })}
    </div>
  );
}

function ReactionButtons({ reactions, userId, onReact, compact = false }: {
  reactions: { id: string; user_id: string; reaction: FeedReactionKind; person?: { id: string; first_name: string; last_name: string; avatar_url: string | null } }[];
  userId: string;
  onReact: (reaction: FeedReactionKind) => void;
  compact?: boolean;
}) {
  const [showPeople, setShowPeople] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const own = reactions.find((r) => r.user_id === userId)?.reaction;
  const counts = REACTIONS.map((r) => ({ ...r, count: reactions.filter((item) => item.reaction === r.value).length })).filter((r) => r.count > 0);
  useEffect(() => {
    if (!showPeople) return;
    const position = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(300, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const top = Math.min(rect.bottom + 8, window.innerHeight - 220);
      setPopoverStyle({ position: 'fixed', top, left, width, maxHeight: Math.max(180, window.innerHeight - top - 12), zIndex: 1000 });
    };
    const outsideTap = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setShowPeople(false);
    };
    const outsideScroll = (event: Event) => {
      if (!popoverRef.current?.contains(event.target as Node)) setShowPeople(false);
    };
    position();
    document.addEventListener('pointerdown', outsideTap, true);
    window.addEventListener('scroll', outsideScroll, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outsideTap, true);
      window.removeEventListener('scroll', outsideScroll, true);
      window.removeEventListener('resize', position);
    };
  }, [showPeople]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {REACTIONS.map((r) => (
          <button key={r.value} type="button" onClick={() => onReact(r.value)} aria-label={r.label}
            className={`rounded-full border px-2 py-1 text-xs transition-colors ${own === r.value ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}>
            {r.emoji}{!compact && <span className="ml-1">{r.label}</span>}
          </button>
        ))}
        {counts.length > 0 && (
          <button ref={triggerRef} type="button" onClick={() => setShowPeople((value) => !value)} aria-expanded={showPeople}
            className="ml-1 rounded-full px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            {counts.map((r) => `${r.emoji} ${r.count}`).join('  ')} · {reactions.length} {reactions.length === 1 ? 'reaction' : 'reactions'}
          </button>
        )}
      </div>
      {showPeople && createPortal(
        <div ref={popoverRef} style={popoverStyle} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5 dark:border-slate-700 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-3 py-2.5 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">People who reacted</div>
          <div className="max-h-60 overflow-y-auto overscroll-contain p-1.5">
            {reactions.map((reaction) => reaction.person ? (
              <Link key={reaction.id} to={`/colleagues/${reaction.person.id}`} onClick={() => setShowPeople(false)} className="flex min-h-11 items-center gap-2 rounded-xl px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800">
                <PersonAvatar name={`${reaction.person.first_name} ${reaction.person.last_name}`} avatarUrl={reaction.person.avatar_url} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{reaction.person.first_name} {reaction.person.last_name}</span>
                <span className="text-sm" aria-label={REACTIONS.find((item) => item.value === reaction.reaction)?.label || 'Reaction'}>{REACTIONS.find((item) => item.value === reaction.reaction)?.emoji}</span>
              </Link>
            ) : null)}
          </div>
        </div>, document.body
      )}
    </div>
  );
}
type MentionCandidate = { id: string; first_name: string; last_name: string; avatar_url: string | null };

function MentionTextarea({ value, onChange, rows, maxLength, placeholder, className }: {
  value: string; onChange: (value: string) => void; rows: number; maxLength: number; placeholder: string; className: string;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const [people, setPeople] = useState<MentionCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (query === null) return;
    const client = supabase;
    if (!client) { setLoadError('Colleague search is unavailable. Please try again.'); return; }
    let cancelled = false;
    const loadPeople = async () => {
      setSearching(true); setLoadError(null);
      try {
        const { data, error } = await client.from('profiles').select('id,first_name,last_name,avatar_url')
          .eq('status', 'approved').order('first_name').limit(1000);
        if (cancelled) return;
        if (error) throw error;
        setPeople((data || []) as MentionCandidate[]);
      } catch {
        if (!cancelled) { setPeople([]); setLoadError('Could not load colleagues. Please try again.'); }
      } finally { if (!cancelled) setSearching(false); }
    };
    void loadPeople();
    return () => { cancelled = true; };
  }, [query === null]);

  useEffect(() => {
    if (query === null) return;
    const position = () => {
      const rect = textareaRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const top = Math.min(rect.bottom + 8, window.innerHeight - 260);
      setPopoverStyle({ position: 'fixed', top, left, width, maxHeight: Math.max(190, window.innerHeight - top - 12), zIndex: 1100 });
    };
    const outsideTap = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || textareaRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setQuery(null);
    };
    const outsideScroll = (event: Event) => {
      if (!popoverRef.current?.contains(event.target as Node)) setQuery(null);
    };
    position();
    document.addEventListener('pointerdown', outsideTap, true);
    window.addEventListener('scroll', outsideScroll, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outsideTap, true);
      window.removeEventListener('scroll', outsideScroll, true);
      window.removeEventListener('resize', position);
    };
  }, [query]);

  const filteredPeople = useMemo(() => {
    const term = (query || '').trim().toLocaleLowerCase();
    if (!term) return people;
    return people.filter((person) => `${person.first_name} ${person.last_name}`.toLocaleLowerCase().includes(term) ||
      person.first_name.toLocaleLowerCase().includes(term) || person.last_name.toLocaleLowerCase().includes(term));
  }, [people, query]);

  const openPicker = () => {
    const next = value && !/\s$/.test(value) ? `${value} @` : `${value}@`;
    onChange(next); setQuery('');
    requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const handleChange = (next: string) => {
    onChange(restoreMentionMetadata(value, next));
    const atIndex = next.lastIndexOf('@');
    const prefix = atIndex > 0 ? next.slice(0, atIndex) : '';
    const term = atIndex >= 0 ? next.slice(atIndex + 1) : '';
    const boundary = atIndex === 0 || prefix.endsWith(' ') || prefix.endsWith('\n') || prefix.endsWith('\t');
    setQuery(boundary && !term.includes('@') && !term.includes('\n') ? term : null);
  };
  const replaceCurrentMention = (token: string) => {
    const next = value.replace(/@[^@\s]*$/u, token);
    onChange(next); setQuery(null); textareaRef.current?.focus();
  };
  const choose = (person: MentionCandidate) => replaceCurrentMention(encodeMention(`${person.first_name} ${person.last_name}`, person.id));

  return (
    <div className="relative space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] text-slate-500 dark:text-slate-400">Mention a colleague</span>
        <button ref={triggerRef} type="button" onClick={openPicker}
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-lg border border-brand-200 bg-brand-50 px-3 text-sm font-bold text-brand-700 hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-950/50 dark:text-brand-300 dark:hover:bg-brand-900"
          aria-label="Open colleague mentions">@</button>
      </div>
      <textarea ref={textareaRef} value={value.replaceAll(ZW_START, '').replaceAll(ZW_END, '').replaceAll(ZW0, '').replaceAll(ZW1, '')} onChange={(event) => handleChange(event.target.value)} rows={rows} maxLength={maxLength}
        placeholder={placeholder} className={className} />
      {query !== null && createPortal(
        <div ref={popoverRef} style={popoverStyle} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ring-1 ring-black/5 dark:border-slate-700 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-3 py-2.5 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
            {query ? `Matching “${query}”` : 'Choose a colleague to mention'}
          </div>
          <div className="max-h-60 overflow-y-auto overscroll-contain p-1.5">
            {searching ? <div className="px-3 py-3 text-sm text-slate-500">Loading colleagues…</div> : loadError ? (
              <div className="px-3 py-3 text-sm text-red-600 dark:text-red-400">{loadError}</div>
            ) : <>
              <button type="button" onClick={() => replaceCurrentMention('@[Everyone](all) ')}
                className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-2 text-left font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-slate-800">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs dark:bg-brand-900">👥</span>
                <span className="text-sm">Select all colleagues</span>
              </button>
              {filteredPeople.length ? filteredPeople.map((person) => (
                <button key={person.id} type="button" onClick={() => choose(person)}
                  className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800">
                  <PersonAvatar name={`${person.first_name} ${person.last_name}`} avatarUrl={person.avatar_url} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 dark:text-slate-100">{person.first_name} {person.last_name}</span>
                </button>
              )) : <div className="px-3 py-3 text-sm text-slate-500 dark:text-slate-400">No approved employees found.</div>}
            </>}
          </div>
        </div>, document.body
      )}
    </div>
  );
}

export function EmployeeFeedPage({ profileUserId }: { profileUserId?: string }) {
  const { user, profile } = useAuth();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [content, setContent] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentFiles, setCommentFiles] = useState<Record<string, File[]>>({});
  const [openComments, setOpenComments] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isOwnProfile = !profileUserId || profileUserId === user?.id;

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const rows = await fetchEmployeeFeed(profileUserId);
      setPosts(rows);
      setError(null);
    } catch (err) {
      setError(friendlyErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user, profileUserId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!supabase || !user) return;
    const channel = supabase.channel(`employee-feed:${profileUserId || 'all'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_feed_posts' }, () => { void load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_feed_comments' }, () => { void load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_feed_post_reactions' }, () => { void load(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_feed_comment_reactions' }, () => { void load(); })
      .subscribe();
    return () => { void supabase?.removeChannel(channel); };
  }, [user, profileUserId, load]);

  const selectFiles = async (files: FileList | null, target: 'post' | string) => {
    if (!files?.length) return;
    try {
      const current = target === 'post' ? selectedFiles : (commentFiles[target] || []);
      const additions = await Promise.all(Array.from(files).map(compressPhoto));
      const combined = [...current, ...additions];
      if (combined.length > (target === 'post' ? 4 : 3)) throw new Error(target === 'post' ? 'Choose up to 4 photos per post.' : 'Choose up to 3 photos per comment.');
      if (target === 'post') setSelectedFiles(combined);
      else setCommentFiles((old) => ({ ...old, [target]: combined }));
      setError(null);
    } catch (err) { setError(friendlyErrorMessage(err)); }
  };

  const publish = async () => {
    if (!user || posting || (!content.trim() && !selectedFiles.length)) return;
    setPosting(true); setError(null);
    try {
      await createFeedPost(user.id, serializeMentions(content), selectedFiles);
      setContent(''); setSelectedFiles([]);
      await load();
    } catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setPosting(false); }
  };

  const submitComment = async (postId: string) => {
    if (!user || busyKey || (!commentDrafts[postId]?.trim() && !(commentFiles[postId]?.length))) return;
    setBusyKey(postId); setError(null);
    try {
      await createFeedComment(user.id, postId, serializeMentions(commentDrafts[postId] || ''), commentFiles[postId] || []);
      setCommentDrafts((old) => ({ ...old, [postId]: '' }));
      setCommentFiles((old) => ({ ...old, [postId]: [] }));
      await load();
    } catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setBusyKey(null); }
  };

  const reactPost = async (post: FeedPost, reaction: FeedReactionKind) => {
    if (!user) return;
    setBusyKey(post.id);
    try { await reactToFeedPost(post.id, user.id, reaction); await load(); }
    catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setBusyKey(null); }
  };

  const reactComment = async (comment: FeedComment, reaction: FeedReactionKind) => {
    if (!user) return;
    setBusyKey(comment.id);
    try { await reactToFeedComment(comment.id, user.id, reaction); await load(); }
    catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setBusyKey(null); }
  };

  const removePost = async (post: FeedPost) => {
    if (!window.confirm('Delete this post and its comments?')) return;
    setBusyKey(post.id);
    try { await deleteFeedPost(post); await load(); }
    catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setBusyKey(null); }
  };

  const removeComment = async (comment: FeedComment) => {
    if (!window.confirm('Delete your comment?')) return;
    setBusyKey(comment.id);
    try { await deleteFeedComment(comment); await load(); }
    catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setBusyKey(null); }
  };

  const ownName = useMemo(() => profile ? `${profile.first_name} ${profile.last_name}` : 'You', [profile]);
  const profileLink = (id: string) => `/colleagues/${id}`;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {!profileUserId && <div className="space-y-1"><h1 className="text-2xl font-bold">Employee Feed</h1><p className="text-sm text-slate-600 dark:text-slate-400">Share moments, updates and photos with your colleagues.</p></div>}
      {isOwnProfile && (
        <section className="card p-4 space-y-3">
          <div className="flex items-center gap-3">
            <Link to="/profile"><PersonAvatar name={ownName} avatarUrl={profile?.avatar_url} /></Link>
            <div className="min-w-0 flex-1"><div className="font-semibold text-sm">Create a post</div><div className="text-xs text-slate-500">Share photos with approved employees</div></div>
          </div>
          <MentionTextarea value={content} onChange={setContent} rows={3} maxLength={3000} placeholder="What's happening at work? Type @ to mention a colleague." className="input-field w-full resize-y" />
          {selectedFiles.length > 0 && <div className="flex flex-wrap gap-2">{selectedFiles.map((f, i) => <span key={i} className="rounded-lg bg-slate-100 px-2 py-1 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{f.name} · {(f.size / 1024).toFixed(0)} KB</span>)}</div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="btn-secondary cursor-pointer">📷 Add photos / GIFs<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden" onChange={(e) => { void selectFiles(e.target.files, 'post'); e.currentTarget.value = ''; }} /></label>
            <button type="button" className="btn-primary" disabled={posting || (!content.trim() && !selectedFiles.length)} onClick={() => void publish()}>{posting ? 'Publishing…' : 'Post'}</button>
          </div>
          <p className="text-[11px] text-slate-500">Photos are resized and compressed on your device before upload. Animated GIFs keep their animation. Videos aren't supported.</p>
        </section>
      )}
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
      {loading ? <div className="card p-6 text-center text-sm text-slate-500">Loading employee posts…</div> : posts.length === 0 ? (
        <div className="card p-7 text-center"><div className="text-3xl">📷</div><h2 className="mt-2 font-semibold">No posts yet</h2><p className="mt-1 text-sm text-slate-500">{profileUserId ? 'This employee has not shared any posts yet.' : 'Be the first to share a photo with your colleagues.'}</p></div>
      ) : posts.map((post) => {
        const authorName = `${post.author.first_name} ${post.author.last_name}`;
        return (
          <article key={post.id} className="card overflow-hidden">
            <div className="flex items-center gap-3 p-4">
              <Link to={profileLink(post.author_id)}><PersonAvatar name={authorName} avatarUrl={post.author.avatar_url} /></Link>
              <div className="min-w-0 flex-1"><Link to={profileLink(post.author_id)} className="text-sm font-bold hover:text-brand-600">{authorName}</Link><div className="text-xs text-slate-500">{new Date(post.created_at).toLocaleString()}</div></div>
              {post.author_id === user?.id && <button type="button" onClick={() => void removePost(post)} disabled={busyKey === post.id} className="rounded-lg px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30">Delete</button>}
            </div>
            {post.content && <p className="whitespace-pre-wrap px-4 text-sm leading-relaxed">{renderFeedText(post.content)}</p>}
            <div className="px-4 pb-3"><MediaGrid paths={post.media_paths} urls={post.media_urls} types={post.media_types} /></div>
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 dark:border-slate-800">
              <ReactionButtons reactions={post.reactions} userId={user?.id || ''} onReact={(r) => void reactPost(post, r)} compact />
              <button type="button" onClick={() => setOpenComments((old) => ({ ...old, [post.id]: !old[post.id] }))} className="text-xs font-semibold text-slate-500 hover:text-brand-600">{post.comments.length} comments</button>
            </div>
            {openComments[post.id] && (
              <div className="space-y-3 bg-slate-50 p-4 dark:bg-slate-950/40">
                {post.comments.map((comment) => {
                  const commenterName = `${comment.author.first_name} ${comment.author.last_name}`;
                  return (
                    <div key={comment.id} className="flex items-start gap-2">
                      <Link to={profileLink(comment.author_id)} className="shrink-0"><PersonAvatar name={commenterName} avatarUrl={comment.author.avatar_url} size="sm" /></Link>
                      <div className="min-w-0 flex-1 rounded-2xl bg-white p-3 dark:bg-slate-900">
                        <div className="flex items-center gap-2"><Link to={profileLink(comment.author_id)} className="text-xs font-bold hover:text-brand-600">{commenterName}</Link>{comment.author_id === user?.id && <button type="button" onClick={() => void removeComment(comment)} className="ml-auto text-[11px] text-red-600 dark:text-red-400">Delete</button>}</div>
                        {comment.content && <p className="mt-1 whitespace-pre-wrap text-sm">{renderFeedText(comment.content)}</p>}
                        <MediaGrid paths={comment.media_paths} urls={comment.media_urls} types={comment.media_types} />
                        <div className="mt-2"><ReactionButtons reactions={comment.reactions} userId={user?.id || ''} onReact={(r) => void reactComment(comment, r)} compact /></div>
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-start gap-2">
                  <PersonAvatar name={ownName} avatarUrl={profile?.avatar_url} size="sm" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <MentionTextarea value={commentDrafts[post.id] || ''} onChange={(value) => setCommentDrafts((old) => ({ ...old, [post.id]: value }))} rows={2} maxLength={1500} placeholder="Write a comment… Type @ to mention someone." className="input-field w-full resize-y text-sm" />
                    {(commentFiles[post.id] || []).length > 0 && <p className="text-xs text-slate-500">{commentFiles[post.id].length} attachment(s) ready</p>}
                    <div className="flex flex-wrap justify-between gap-2">
                      <label className="cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">📷 Photo / GIF<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple className="hidden" onChange={(e) => { void selectFiles(e.target.files, post.id); e.currentTarget.value = ''; }} /></label>
                      <button type="button" className="btn-primary" disabled={busyKey === post.id || (!commentDrafts[post.id]?.trim() && !(commentFiles[post.id]?.length))} onClick={() => void submitComment(post.id)}>{busyKey === post.id ? 'Sending…' : 'Comment'}</button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
