import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase } from '../lib/supabase';
import { fetchMessages, markConversationRead, sendMessage } from '../services/messageService';
import type { Message } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { loadCache, removeMessageDraft, saveCache, saveMessageDraft, loadMessageDrafts } from '../utils/offlineCache';
import { friendlyErrorMessage } from '../utils/errors';

export function ChatWindowPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const { user } = useAuth();
  const { isOnline } = useOnlineStatus();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!conversationId || !user) return;
    const existingDraft = loadMessageDrafts().find((d) => d.conversationId === conversationId);
    if (existingDraft) {
      setText(existingDraft.body);
      setDraftNotice('Restored unsent offline draft.');
    }

    const load = async () => {
      try {
        const list = await fetchMessages(conversationId);
        setMessages(list);
        saveCache(`msgs_${conversationId}`, list);
        await markConversationRead(conversationId, user.id); window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
      } catch {
        const cached = loadCache<Message[]>(`msgs_${conversationId}`);
        if (cached) setMessages(cached.data);
      }
    };
    load();

    // Realtime subscription for live messages
    if (!supabase) return;
    const channel = supabase
      .channel(`conv:${conversationId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` },
        async () => {
          const list = await fetchMessages(conversationId);
          setMessages(list);
          saveCache(`msgs_${conversationId}`, list);
          await markConversationRead(conversationId, user.id); window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
        }
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [conversationId, user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!conversationId || !user || !text.trim()) return;

    if (!isOnline) {
      saveMessageDraft(conversationId, text.trim());
      setDraftNotice('You are offline. Message saved as a local draft — NOT sent yet. Send again once reconnected.');
      return;
    }

    setSending(true);
    setError(null);
    setDraftNotice(null);
    try {
      const msg = await sendMessage(conversationId, user.id, text.trim());
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setText('');
      removeMessageDraft(conversationId);
    } catch (err) {
      saveMessageDraft(conversationId, text.trim());
      setError(`${friendlyErrorMessage(err)} (Draft saved locally.)`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-11rem)] md:h-[calc(100vh-5rem)]">
      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <Link to="/messages" className="text-sm font-semibold text-brand-600 hover:underline">
          ← Back to messages
        </Link>
        <span className="text-xs text-slate-500">{isOnline ? 'Connected · Realtime' : 'Offline · Drafts only'}</span>
      </div>

      <div className="flex-1 overflow-y-auto py-4 space-y-3">
        {messages.map((m) => {
          const isMine = m.sender_id === user?.id;
          return (
            <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
              {!isMine && m.sender && (
                <span className="text-[11px] font-medium text-slate-500 mb-0.5 px-1">
                  {m.sender.first_name} {m.sender.last_name}
                </span>
              )}
              <div
                className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm shadow-sm whitespace-pre-wrap break-words ${
                  isMine
                    ? 'bg-brand-600 text-white rounded-br-md'
                    : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-bl-md'
                }`}
              >
                {m.body}
              </div>
              <span className="text-[10px] text-slate-400 mt-0.5 px-1">
                {formatTimestampLocal(m.created_at)}
              </span>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {draftNotice && (
        <div className="mb-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          {draftNotice}
        </div>
      )}
      {error && (
        <div className="mb-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      <form onSubmit={handleSend} className="pt-2 border-t border-slate-200 dark:border-slate-800 flex gap-2">
        <input
          className="input-field flex-1"
          placeholder={isOnline ? 'Type a message…' : 'Offline: type to save draft…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={4000}
        />
        <button type="submit" disabled={sending || !text.trim()} className="btn-primary px-5">
          {isOnline ? (sending ? '…' : 'Send') : 'Save Draft'}
        </button>
      </form>
    </div>
  );
}
