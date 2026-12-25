import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { supabase, requireSupabase } from '../lib/supabase';
import { fetchMessages, markConversationRead } from '../services/messageService';
import { fetchPinnedMessageIds, fetchReactionsForMessages, searchTenorGifs, sendRichMessage, editOwnMessage, deleteOwnMessage, toggleMessagePin, toggleReaction, uploadChatMedia, type TenorGifResult } from '../services/chatExtras';
import type { Message, MessageReaction } from '../types/database';
import { formatTimestampLocal } from '../utils/schedule';
import { loadCache, loadMessageDrafts, removeMessageDraft, saveCache, saveMessageDraft } from '../utils/offlineCache';
import { friendlyErrorMessage } from '../utils/errors';
import { PersonAvatar } from '../components/PersonAvatar';
import { ensureCallMediaPermissions, setNativeCallAudioRoute } from '../components/AndroidPermissionManager';

const QUICK_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];
const RTC_CONFIG: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
type CallState = 'idle' | 'calling' | 'incoming' | 'connected';
type CallType = 'audio' | 'video';

export function ChatWindowPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const autoCallStartedRef = useRef(false);
  const { user, profile } = useAuth();
  const { isOnline } = useOnlineStatus();
  const [messages, setMessages] = useState<Message[]>([]);
  const [reactions, setReactions] = useState<MessageReaction[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [messageFilter, setMessageFilter] = useState<'all' | 'text' | 'media' | 'pinned'>('all');
  const [pinnedMessageIds, setPinnedMessageIds] = useState<string[]>([]);
  const [typingName, setTypingName] = useState<string | null>(null);
  const [onlineCount, setOnlineCount] = useState(0);
  const [activeMsgId, setActiveMsgId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [conversationReaders, setConversationReaders] = useState<Array<{ user_id: string; last_read_at: string }>>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAttach, setShowAttach] = useState(false);
  const [showGifs, setShowGifs] = useState(false);
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<TenorGifResult[]>([]);
  const [gifLoading, setGifLoading] = useState(false);
  const hasTenorKey = Boolean(import.meta.env.VITE_GIPHY_API_KEY);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const [callState, setCallState] = useState<CallState>('idle');
  const [callType, setCallType] = useState<CallType>('audio');
  const [incomingOffer, setIncomingOffer] = useState<{ sdp: RTCSessionDescriptionInit; type: CallType; fromName: string; fromId?: string } | null>(null);
  const [remoteProfile, setRemoteProfile] = useState<{ id: string; first_name: string; last_name: string; avatar_url?: string | null } | null>(null);
  const [callPhase, setCallPhase] = useState<'dialing' | 'ringing' | 'connected'>('dialing');
  const [callConnectedAt, setCallConnectedAt] = useState<number | null>(null);
  const [callDuration, setCallDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [mediaPreview, setMediaPreview] = useState<{ url: string; type: 'image' | 'video'; name: string } | null>(null);
  const [groupMeta, setGroupMeta] = useState<{ isGroup: boolean; creatorId: string | null }>({ isGroup: false, creatorId: null });
  const [groupMembers, setGroupMembers] = useState<Array<{ user_id: string; first_name: string; last_name: string; avatar_url?: string | null }>>([]);
  const [pendingInvites, setPendingInvites] = useState<Array<{ id: string; user_id: string; first_name: string; last_name: string; invited_by: string }>>([]);
  const [groupCandidates, setGroupCandidates] = useState<Array<{ id: string; first_name: string; last_name: string; avatar_url?: string | null }>>([]);
  const [selectedGroupUsers, setSelectedGroupUsers] = useState<string[]>([]);
  const [showGroupTools, setShowGroupTools] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const camPhotoRef = useRef<HTMLInputElement>(null);
  const camVideoRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const localVidRef = useRef<HTMLVideoElement>(null);
  const remoteVidRef = useRef<HTMLVideoElement>(null);
  const remoteAudRef = useRef<HTMLAudioElement>(null);
  const callChRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const conversationChRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const callOfferTimerRef = useRef<number | null>(null);
  const callStateRef = useRef<CallState>('idle');
  const ringbackTimerRef = useRef<number | null>(null);
  const ringbackContextRef = useRef<AudioContext | null>(null);
  useEffect(() => { callStateRef.current = callState; }, [callState]);
  useEffect(() => {
    if (!conversationId || !user || !supabase) return;
    let cancelled = false;
    void (async () => {
      const { data: members } = await requireSupabase().from('conversation_members').select('user_id').eq('conversation_id', conversationId).neq('user_id', user.id).limit(1);
      const peerId = members?.[0]?.user_id;
      if (!peerId) return;
      const { data } = await requireSupabase().from('profiles').select('id,first_name,last_name,avatar_url').eq('id', peerId).maybeSingle();
      if (!cancelled && data) setRemoteProfile(data);
    })();
    return () => { cancelled = true; };
  }, [conversationId, user]);
  useEffect(() => {
    if (callState !== 'connected' || !callConnectedAt) { setCallDuration(0); return; }
    const tick = () => setCallDuration(Math.max(0, Math.floor((Date.now() - callConnectedAt) / 1000)));
    tick(); const timer = window.setInterval(tick, 1000); return () => window.clearInterval(timer);
  }, [callState, callConnectedAt]);

  const msgMap = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const rxMap = useMemo(() => {
    const map = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
    for (const r of reactions) {
      const list = map.get(r.message_id) || [];
      const ex = list.find((x) => x.emoji === r.emoji);
      if (ex) { ex.count += 1; if (r.user_id === user?.id) ex.mine = true; }
      else list.push({ emoji: r.emoji, count: 1, mine: r.user_id === user?.id });
      map.set(r.message_id, list);
    }
    return map;
  }, [reactions, user?.id]);

  const loadAll = useCallback(async () => {
    if (!conversationId || !user) return;
    try {
      const list = await fetchMessages(conversationId);
      setMessages(list);
      saveCache(`msgs_${conversationId}`, list);
      setReactions(await fetchReactionsForMessages(list.map((m) => m.id)));
      setPinnedMessageIds(await fetchPinnedMessageIds(conversationId));
      await markConversationRead(conversationId, user.id);
      const { data: readers } = await requireSupabase().from('conversation_members').select('user_id,last_read_at').eq('conversation_id', conversationId);
      setConversationReaders((readers || []) as Array<{ user_id: string; last_read_at: string }>);
      window.dispatchEvent(new Event('shiftmatch:badges-refresh'));
    } catch {
      const c = loadCache<Message[]>(`msgs_${conversationId}`);
      if (c) setMessages(c.data);
    }
  }, [conversationId, user]);

  useEffect(() => {
    if (!conversationId || !user) return;
    const d = loadMessageDrafts().find((x) => x.conversationId === conversationId);
    if (d) setText(d.body);
    void loadAll();
    if (!supabase) return;
    const refresh = () => { if (document.visibilityState === 'visible') void loadAll(); };
    const ch = supabase.channel(`conv:${conversationId}`, { config: { presence: { key: user.id }, broadcast: { self: false } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `conversation_id=eq.${conversationId}` }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${conversationId}` }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_pins', filter: `conversation_id=eq.${conversationId}` }, refresh)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.fromId === user.id) return;
        setTypingName(payload?.typing ? (payload?.name || 'A colleague') : null);
        if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
        if (payload?.typing) typingTimerRef.current = window.setTimeout(() => setTypingName(null), 2600);
      })
      .on('presence', { event: 'sync' }, () => setOnlineCount(Object.keys(ch.presenceState()).length))
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') await ch.track({ user_id: user.id, name: profile ? profile.first_name + ' ' + profile.last_name : 'Colleague' });
      });
    conversationChRef.current = ch;
    // Mobile Safari may suspend realtime sockets in the background; recover on
    // foreground and poll while the conversation is visible.
    const poll = window.setInterval(refresh, 12000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(poll);
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
      conversationChRef.current = null;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      supabase?.removeChannel(ch);
    };
  }, [conversationId, user, loadAll]);


  const loadGroupTools = useCallback(async () => {
    if (!conversationId || !user) return;
    const sb = requireSupabase();
    const { data: conv } = await sb.from('conversations').select('type, created_by').eq('id', conversationId).maybeSingle();
    const isGroup = conv?.type === 'group';
    setGroupMeta({ isGroup, creatorId: conv?.created_by || null });
    if (!isGroup) return;
    const { data: members } = await sb.from('conversation_members').select('user_id, profile:user_id(first_name,last_name,avatar_url)').eq('conversation_id', conversationId);
    setGroupMembers((members || []).map((m: any) => ({ user_id: m.user_id, first_name: m.profile?.first_name || '', last_name: m.profile?.last_name || '', avatar_url: m.profile?.avatar_url || null })));
    const { data: candidates } = await sb.from('profiles').select('id,first_name,last_name,avatar_url').eq('status','approved').neq('id', user.id).order('first_name').limit(200);
    setGroupCandidates((candidates || []) as Array<{ id: string; first_name: string; last_name: string }>);
    if (conv?.created_by === user.id) {
      const { data: pending } = await sb.from('group_member_invites').select('id,user_id,invited_by,profile:user_id(first_name,last_name)').eq('conversation_id',conversationId).order('created_at');
      setPendingInvites((pending || []).map((p: any) => ({ id:p.id,user_id:p.user_id,invited_by:p.invited_by,first_name:p.profile?.first_name || '',last_name:p.profile?.last_name || '' })));
    } else setPendingInvites([]);
  }, [conversationId,user]);

  useEffect(() => { void loadGroupTools(); }, [loadGroupTools]);

  const addGroupSelected = async () => {
    if (!conversationId || selectedGroupUsers.length === 0) return;
    setGroupBusy(true); setError(null);
    try {
      const sb = requireSupabase();
      for (const personId of selectedGroupUsers) {
        const { error: rpcError } = await sb.rpc('add_group_member',{p_conversation_id:conversationId,p_user_id:personId});
        if (rpcError) throw rpcError;
      }
      setSelectedGroupUsers([]);
      await loadGroupTools();
    } catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setGroupBusy(false); }
  };

  const reviewGroupInvite = async (inviteId: string, approve: boolean) => {
    setGroupBusy(true);
    try {
      const { error: rpcError } = await requireSupabase().rpc('review_group_member_invite',{p_invite_id:inviteId,p_approve:approve});
      if (rpcError) throw rpcError;
      await loadGroupTools();
    } catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setGroupBusy(false); }
  };

  const removeGroupPerson = async (personId: string) => {
    if (!conversationId || !window.confirm('Remove this person from the group?')) return;
    setGroupBusy(true);
    try {
      const { error: rpcError } = await requireSupabase().rpc('remove_group_member',{p_conversation_id:conversationId,p_user_id:personId});
      if (rpcError) throw rpcError;
      await loadGroupTools();
    } catch (err) { setError(friendlyErrorMessage(err)); }
    finally { setGroupBusy(false); }
  };

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.length]);

  useEffect(() => {
    if (!mediaPreview) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setMediaPreview(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mediaPreview]);

  const cleanupCall = useCallback(() => {
    if (ringbackTimerRef.current !== null) window.clearInterval(ringbackTimerRef.current);
    ringbackTimerRef.current = null;
    if (ringbackContextRef.current) { void ringbackContextRef.current.close().catch(() => {}); ringbackContextRef.current = null; }
    if (callOfferTimerRef.current !== null) window.clearInterval(callOfferTimerRef.current);
    callOfferTimerRef.current = null;
    pcRef.current?.close(); pcRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null;
    if (localVidRef.current) localVidRef.current.srcObject = null;
    if (remoteVidRef.current) remoteVidRef.current.srcObject = null;
    if (remoteAudRef.current) remoteAudRef.current.srcObject = null;
    void setNativeCallAudioRoute(false, false);
    setCallState('idle'); setIncomingOffer(null); setMuted(false); setVideoOff(false); setSpeakerOn(false); setCallConnectedAt(null); setCallDuration(0); setCallPhase('dialing');
  }, []);


  useEffect(() => {
    if (!conversationId || !user || !supabase) return;
    const ch = supabase.channel(`call:${conversationId}`, { config: { broadcast: { self: false } } });
    callChRef.current = ch;
    ch.on('broadcast', { event: 'call-offer' }, ({ payload }) => {
      if (payload?.fromId === user.id || (callStateRef.current !== 'idle' && callStateRef.current !== 'incoming')) return;
      setIncomingOffer({ sdp: payload.sdp, type: payload.type || 'audio', fromName: payload.fromName || 'Colleague', fromId: payload.fromId });
      if (payload.fromId) void requireSupabase().from('profiles').select('id,first_name,last_name,avatar_url').eq('id', payload.fromId).maybeSingle().then(({ data }) => { if (data) setRemoteProfile(data); });
      setCallType(payload.type || 'audio'); setCallState('incoming'); setCallPhase('ringing');
      void ch.send({ type: 'broadcast', event: 'call-ringing', payload: { fromId: user.id } });
    });
    ch.on('broadcast', { event: 'call-ringing' }, ({ payload }) => {
      if (payload?.fromId === user.id) return;
      if (callStateRef.current === 'calling') { setCallPhase('ringing'); if (ringbackTimerRef.current !== null) window.clearInterval(ringbackTimerRef.current); ringbackTimerRef.current = null; if (ringbackContextRef.current) { void ringbackContextRef.current.close().catch(() => {}); ringbackContextRef.current = null; } }
    });
    ch.on('broadcast', { event: 'call-answer' }, async ({ payload }) => {
      if (payload?.fromId === user.id || !pcRef.current) return;
      try {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        if (callOfferTimerRef.current !== null) window.clearInterval(callOfferTimerRef.current);
        callOfferTimerRef.current = null;
      } catch { cleanupCall(); }
    });
    ch.on('broadcast', { event: 'ice-candidate' }, async ({ payload }) => {
      if (payload?.fromId === user.id || !pcRef.current || !payload?.candidate) return;
      try { await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch {}
    });
    ch.on('broadcast', { event: 'call-end' }, () => cleanupCall());
    ch.on('broadcast', { event: 'call-decline' }, () => { cleanupCall(); setError('Call declined.'); });
    ch.subscribe();
    return () => { cleanupCall(); supabase?.removeChannel(ch); callChRef.current = null; };
  }, [conversationId, user, cleanupCall]);

  const createPeer = useCallback(async (type: CallType) => {
    if (!user) throw new Error('Not signed in');
    await ensureCallMediaPermissions(type === 'video');
    await setNativeCallAudioRoute(true, type === 'video');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: type === 'video' });
    streamRef.current = stream;
    if (localVidRef.current) localVidRef.current.srcObject = stream;
    const pc = new RTCPeerConnection(RTC_CONFIG); pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (ev) => {
      if (ev.candidate && callChRef.current) void callChRef.current.send({ type: 'broadcast', event: 'ice-candidate', payload: { fromId: user.id, candidate: ev.candidate.toJSON() } });
    };
    pc.ontrack = (ev) => {
      const [s] = ev.streams; if (!s) return;
      if (remoteVidRef.current) { remoteVidRef.current.srcObject = s; remoteVidRef.current.muted = true; }
      if (remoteAudRef.current) remoteAudRef.current.srcObject = s;
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') { if (ringbackTimerRef.current !== null) window.clearInterval(ringbackTimerRef.current); ringbackTimerRef.current = null; if (ringbackContextRef.current) { void ringbackContextRef.current.close().catch(() => {}); ringbackContextRef.current = null; } setCallState('connected'); setCallPhase('connected'); setCallConnectedAt(Date.now()); }
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) cleanupCall();
    };
    return pc;
  }, [user, cleanupCall]);

  const startCall = async (type: CallType) => {
    if (!user || !callChRef.current) return;
    setError(null); setCallType(type); setCallState('calling'); setCallPhase('dialing');
    // Audible ring-back while waiting; stop immediately on answer, decline or hang-up.
    try {
      const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextCtor) {
        const ctx = new AudioContextCtor(); ringbackContextRef.current = ctx;
        const ring = () => { if (ctx.state !== 'running') void ctx.resume(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); osc.type = 'sine'; osc.frequency.value = 425; gain.gain.value = 0.0001; osc.connect(gain); gain.connect(ctx.destination); const now = ctx.currentTime; gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(0.12, now + 0.04); gain.gain.setValueAtTime(0.12, now + 0.85); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95); osc.start(now); osc.stop(now + 1); };
        ring(); ringbackTimerRef.current = window.setInterval(ring, 3000);
      }

      const pc = await createPeer(type);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const callerName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : 'Colleague';
      setCallPhase('dialing');
      const offerPayload = () => ({
        fromId: user.id,
        fromName: callerName,
        type,
        sdp: pc.localDescription || offer,
      });
      await callChRef.current.send({ type: 'broadcast', event: 'call-offer', payload: offerPayload() });
      // Repeat the offer briefly so a recipient who opens the app from a push
      // alert can still receive the live WebRTC offer after reconnecting.
      if (callOfferTimerRef.current !== null) window.clearInterval(callOfferTimerRef.current);
      let offerAttempts = 0;
      callOfferTimerRef.current = window.setInterval(() => {
        offerAttempts += 1;
        if (offerAttempts > 20 || !callChRef.current) {
          if (callOfferTimerRef.current !== null) window.clearInterval(callOfferTimerRef.current);
          callOfferTimerRef.current = null;
          return;
        }
        void callChRef.current.send({ type: 'broadcast', event: 'call-offer', payload: offerPayload() });
      }, 3000);
      // Realtime broadcasts only reach connected clients. Send a high-priority
      // remote push as well so an offline/closed Android recipient is alerted.
      void (async () => {
        try {
          const { data: members, error: membersError } = await requireSupabase()
            .from('conversation_members')
            .select('user_id')
            .eq('conversation_id', conversationId!)
            .neq('user_id', user.id);
          if (membersError) throw membersError;
          const recipientIds = (members || []).map((member: { user_id: string }) => member.user_id);
          if (recipientIds.length === 0) return;
          await requireSupabase().functions.invoke('send-push', {
            body: {
              userIds: recipientIds,
              title: `${callerName} is calling`,
              body: `Incoming ${type} call`,
              url: `/messages/${conversationId}`,
              tag: `call-${conversationId}`,
              kind: 'incoming_call',
              callId: crypto.randomUUID(),
            },
          });
        } catch (pushError) {
          console.warn('Could not send incoming call push notification', pushError);
        }
      })();
    } catch (err) { cleanupCall(); setError(friendlyErrorMessage(err)); }
  };

  useEffect(() => {
    const requested = searchParams.get('call');
    if ((requested !== 'audio' && requested !== 'video') || autoCallStartedRef.current) return;
    autoCallStartedRef.current = true;
    const timer = window.setTimeout(() => {
      void startCall(requested);
      setSearchParams(current => { const next = new URLSearchParams(current); next.delete('call'); return next; }, { replace: true });
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [searchParams, setSearchParams]);

  const acceptCall = async () => {
    if (!user || !incomingOffer || !callChRef.current) return;
    try {
      const pc = await createPeer(incomingOffer.type);
      await pc.setRemoteDescription(new RTCSessionDescription(incomingOffer.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await callChRef.current.send({ type: 'broadcast', event: 'call-answer', payload: { fromId: user.id, sdp: answer } });
    } catch (err) { cleanupCall(); setError(friendlyErrorMessage(err)); }
  };

  const endCall = () => { void callChRef.current?.send({ type: 'broadcast', event: 'call-end', payload: { fromId: user?.id } }); cleanupCall(); };
  const declineCall = () => { void callChRef.current?.send({ type: 'broadcast', event: 'call-decline', payload: { fromId: user?.id } }); cleanupCall(); };
  const toggleMute = () => { const t = streamRef.current?.getAudioTracks()[0]; if (t) { t.enabled = !t.enabled; setMuted(!t.enabled); } };
  const toggleVideo = () => { const t = streamRef.current?.getVideoTracks()[0]; if (t) { t.enabled = !t.enabled; setVideoOff(!t.enabled); } };
  const toggleSpeaker = async () => {
    const next = !speakerOn;
    await setNativeCallAudioRoute(true, next);
    setSpeakerOn(next);
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!conversationId || !user || !text.trim()) return;
    if (!isOnline) { saveMessageDraft(conversationId, text.trim()); setError('Offline: draft saved locally.'); return; }
    setSending(true); setError(null);
    try {
      notifyTyping(false);
      if (editingMessageId) {
        const updated = await editOwnMessage(editingMessageId, text.trim());
        setMessages(current => current.map(message => message.id === editingMessageId ? { ...message, body: updated.body, edited_at: updated.edited_at } : message));
        setEditingMessageId(null);
      } else {
        const msg = await sendRichMessage({ conversationId, senderId: user.id, body: text.trim(), replyToId: replyTo?.id });
        setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg]));
      }
      setText(''); setReplyTo(null); removeMessageDraft(conversationId);
    } catch (err) { setError(friendlyErrorMessage(err)); } finally { setSending(false); }
  };

  const beginEditMessage = (message: Message) => {
    if (message.sender_id !== user?.id || message.deleted_at) return;
    setEditingMessageId(message.id); setText(message.body); setReplyTo(null); setActiveMsgId(null);
  };

  const cancelEditMessage = () => { setEditingMessageId(null); setText(''); };

  const handleDeleteMessage = async (message: Message) => {
    if (!user || message.sender_id !== user.id || message.deleted_at) return;
    if (!window.confirm('Delete this message for everyone?')) return;
    setActiveMsgId(null);
    try {
      const deleted = await deleteOwnMessage(message.id);
      setMessages(current => current.map(item => item.id === message.id ? { ...item, body: deleted.body, media_url: null, media_type: null, media_name: null, deleted_at: deleted.deleted_at } : item));
      if (editingMessageId === message.id) cancelEditMessage();
    } catch (err) { setError(friendlyErrorMessage(err)); }
  };

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ''; setShowAttach(false);
    if (!file || !conversationId || !user) return;
    setUploading(true); setError(null);
    try {
      const url = await uploadChatMedia(conversationId, user.id, file, file.name);
      const mt = file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'image';
      const msg = await sendRichMessage({ conversationId, senderId: user.id, body: text.trim(), replyToId: replyTo?.id, mediaUrl: url, mediaType: mt, mediaName: file.name });
      setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg])); setText(''); setReplyTo(null);
    } catch (err) { setError(friendlyErrorMessage(err)); } finally { setUploading(false); }
  };

  const openGifs = async () => { setShowAttach(false); setShowGifs(true); if (!hasTenorKey) return; setGifLoading(true); try { setGifs(await searchTenorGifs(gifQuery)); } finally { setGifLoading(false); } };
  const findGifs = async (e: FormEvent) => { e.preventDefault(); if (!hasTenorKey) return; setGifLoading(true); try { setGifs(await searchTenorGifs(gifQuery)); } finally { setGifLoading(false); } };
  const sendGif = async (g: TenorGifResult) => {
    if (!conversationId || !user) return; setShowGifs(false); setSending(true);
    try {
      const msg = await sendRichMessage({ conversationId, senderId: user.id, body: '', replyToId: replyTo?.id, mediaUrl: g.fullUrl, mediaType: 'gif', mediaName: g.title });
      setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg])); setReplyTo(null);
    } catch (err) { setError(friendlyErrorMessage(err)); } finally { setSending(false); }
  };

  const startRec = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setError('Voice recording unsupported.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mt = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const rec = new MediaRecorder(stream, { mimeType: mt }); recRef.current = rec; chunksRef.current = [];
      rec.ondataavailable = (ev) => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        setRecording(false); setRecordSecs(0);
        const blob = new Blob(chunksRef.current, { type: mt });
        if (blob.size < 500 || !conversationId || !user) return;
        setUploading(true);
        try {
          const ext = mt.includes('mp4') ? 'm4a' : 'webm';
          const url = await uploadChatMedia(conversationId, user.id, blob, `voice.${ext}`);
          const msg = await sendRichMessage({ conversationId, senderId: user.id, body: '', replyToId: replyTo?.id, mediaUrl: url, mediaType: 'audio', mediaName: `voice.${ext}` });
          setMessages((p) => (p.some((m) => m.id === msg.id) ? p : [...p, msg])); setReplyTo(null);
        } catch (err) { setError(friendlyErrorMessage(err)); } finally { setUploading(false); }
      };
      rec.start(); setRecording(true); setRecordSecs(0);
      timerRef.current = window.setInterval(() => setRecordSecs((s) => s + 1), 1000);
    } catch (err) { setError(friendlyErrorMessage(err)); }
  };
  const stopRec = (cancel = false) => { if (cancel) chunksRef.current = []; if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop(); };

  const notifyTyping = (typing: boolean) => {
    if (!conversationChRef.current || !user) return;
    void conversationChRef.current.send({ type: 'broadcast', event: 'typing', payload: { fromId: user.id, name: profile ? profile.first_name : 'Colleague', typing } });
  };

  const handlePin = async (id: string) => {
    if (!conversationId || !user) return;
    const alreadyPinned = pinnedMessageIds.includes(id);
    setPinnedMessageIds((current) => alreadyPinned ? current.filter((x) => x !== id) : [...current, id]);
    setActiveMsgId(null);
    try { await toggleMessagePin(conversationId, id, user.id, alreadyPinned); }
    catch (err) { setPinnedMessageIds((current) => alreadyPinned ? [...current, id] : current.filter((x) => x !== id)); setError(friendlyErrorMessage(err)); }
  };

  const handleReact = async (id: string, emoji: string) => {
    if (!user) return;
    const mine = reactions.some((r) => r.message_id === id && r.user_id === user.id && r.emoji === emoji);
    setActiveMsgId(null);
    setReactions((p) => mine ? p.filter((r) => !(r.message_id === id && r.user_id === user.id && r.emoji === emoji)) : [...p, { id: `t-${Date.now()}`, message_id: id, user_id: user.id, emoji, created_at: new Date().toISOString() }]);
    await toggleReaction(id, user.id, emoji, mine);
  };

  const visibleMessages = messages.filter((m) => {
    const matchesSearch = !searchTerm.trim() || (m.body || '').toLowerCase().includes(searchTerm.trim().toLowerCase());
    const matchesFilter = messageFilter === 'all' || (messageFilter === 'text' && !m.media_url) || (messageFilter === 'media' && Boolean(m.media_url)) || (messageFilter === 'pinned' && pinnedMessageIds.includes(m.id));
    return matchesSearch && matchesFilter;
  });

  return (
    <div className="flex flex-col h-[calc(100vh-11rem)] md:h-[calc(100vh-5rem)] relative">
      <input ref={galleryRef} type="file" accept="image/*,video/*" className="hidden" onChange={handleFile} />
      <input ref={camPhotoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFile} />
      <input ref={camVideoRef} type="file" accept="video/*" capture="environment" className="hidden" onChange={handleFile} />
      <audio ref={remoteAudRef} autoPlay className="hidden" />

      {groupMeta.isGroup && (
        <section className="my-3 rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-sm">Group members ({groupMembers.length})</div>
            <button type="button" className="btn-secondary text-xs" onClick={() => setShowGroupTools(v => !v)}>{showGroupTools ? 'Hide group options' : 'Manage group'}</button>
          </div>
          {showGroupTools && <>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {groupMembers.map(member => <div key={member.user_id} className="flex items-center justify-between gap-2 text-sm py-1">
                <span>{member.first_name} {member.last_name}{member.user_id === groupMeta.creatorId ? ' (Creator)' : ''}</span>
                {groupMeta.creatorId === user?.id && member.user_id !== user?.id && <button type="button" disabled={groupBusy} onClick={() => void removeGroupPerson(member.user_id)} className="text-xs text-red-600 font-semibold">Remove</button>}
              </div>)}
            </div>
            <div className="border-t border-slate-200 dark:border-slate-700 pt-2 space-y-2">
              <p className="text-xs text-slate-500">{groupMeta.creatorId === user?.id ? 'As creator, additions are immediate.' : 'You can invite colleagues; the group creator must approve them before they join.'}</p>
              <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1">
                {groupCandidates.filter(p => !groupMembers.some(m => m.user_id === p.id)).map(p => <label key={p.id} className="flex items-center gap-2 text-xs p-1">
                  <input type="checkbox" checked={selectedGroupUsers.includes(p.id)} onChange={e => setSelectedGroupUsers(prev => e.target.checked ? [...prev,p.id] : prev.filter(id => id !== p.id))}/>
                  {p.first_name} {p.last_name}
                </label>)}
              </div>
              <button type="button" disabled={groupBusy || selectedGroupUsers.length===0} onClick={() => void addGroupSelected()} className="btn-primary text-xs">{groupBusy ? 'Please wait…' : groupMeta.creatorId === user?.id ? 'Add Selected Members' : 'Request to Add Selected'}</button>
            </div>
            {groupMeta.creatorId === user?.id && pendingInvites.length > 0 && <div className="border-t border-slate-200 dark:border-slate-700 pt-2 space-y-2">
              <div className="font-semibold text-xs">Pending member approvals ({pendingInvites.length})</div>
              {pendingInvites.map(inv => <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
                <span>{inv.first_name} {inv.last_name}</span>
                <span className="flex gap-2"><button type="button" disabled={groupBusy} onClick={() => void reviewGroupInvite(inv.id,true)} className="text-green-700 font-semibold">Approve</button><button type="button" disabled={groupBusy} onClick={() => void reviewGroupInvite(inv.id,false)} className="text-red-600 font-semibold">Decline</button></span>
              </div>)}
            </div>}
          </>}
        </section>
      )}

      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <Link to="/messages" className="text-sm font-semibold text-brand-600 hover:underline">← Messages</Link>
        {remoteProfile && <Link to={`/colleagues/${remoteProfile.id}`} className="flex items-center gap-2 min-w-0 hover:text-brand-600"><PersonAvatar name={remoteProfile.first_name+' '+remoteProfile.last_name} avatarUrl={remoteProfile.avatar_url} size="sm"/><span className="text-sm font-semibold truncate">{remoteProfile.first_name} {remoteProfile.last_name}</span><span className="text-xs text-slate-400">Profile</span></Link>}
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-[10px] text-slate-500">{onlineCount} online</span>
          <button type="button" onClick={() => void startCall('audio')} disabled={!isOnline || callState !== 'idle'} className="w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-brand-600 disabled:opacity-40" aria-label="Audio call">📞</button>
          <button type="button" onClick={() => void startCall('video')} disabled={!isOnline || callState !== 'idle'} className="w-9 h-9 rounded-full flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-brand-600 disabled:opacity-40" aria-label="Video call">📹</button>
        </div>
      </div>
      {mediaPreview && (
        <div className="fixed inset-0 z-[70] bg-black/95 flex flex-col items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={mediaPreview.name} onClick={() => setMediaPreview(null)}>
          <button type="button" onClick={() => setMediaPreview(null)} className="absolute top-4 right-4 z-10 rounded-full bg-white/15 text-white w-11 h-11 text-2xl" aria-label="Close full screen media">×</button>
          <div className="w-full h-full flex items-center justify-center" onClick={(event) => event.stopPropagation()}>
            {mediaPreview.type === 'image' ? <img src={mediaPreview.url} alt={mediaPreview.name} className="max-w-full max-h-full object-contain" /> : <video src={mediaPreview.url} controls autoPlay playsInline className="max-w-full max-h-full w-full object-contain" />}
          </div>
        </div>
      )}
      {callState !== 'idle' && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 text-white flex flex-col items-center justify-between p-6">
          <div className="text-center mt-6"><p className="text-lg font-bold">{callState === 'incoming' ? `Incoming ${incomingOffer?.type || callType} call` : callState === 'calling' ? (callPhase === 'ringing' ? 'Ringing…' : 'Calling…') : `In ${callType} call`}</p><p className="text-sm text-slate-300">{callState === 'incoming' ? incomingOffer?.fromName : remoteProfile ? `${remoteProfile.first_name} ${remoteProfile.last_name}` : 'Colleague'}</p>{callState === 'calling' && <p className="mt-1 text-xs text-amber-300">{callPhase === 'ringing' ? 'The other phone is ringing' : 'Waiting for the other phone to respond'}</p>}{callState === 'connected' && <p className="mt-1 font-mono text-sm text-emerald-300">{String(Math.floor(callDuration / 60)).padStart(2,'0')}:{String(callDuration % 60).padStart(2,'0')}</p>}</div>
          {callType === 'video' ? (<div className="relative w-full max-w-md flex-1 my-4 rounded-2xl overflow-hidden bg-slate-900"><video ref={remoteVidRef} autoPlay playsInline className="w-full h-full object-cover" /><video ref={localVidRef} autoPlay playsInline muted className="absolute bottom-3 right-3 w-28 h-36 object-cover rounded-xl border border-white/30 bg-black" /></div>) : (<div className="flex flex-1 flex-col items-center justify-center gap-4"><div className="w-36 h-36 rounded-full overflow-hidden bg-brand-600/30 border-2 border-brand-400 flex items-center justify-center text-4xl">{remoteProfile?.avatar_url ? <img src={remoteProfile.avatar_url} alt="Colleague" className="w-full h-full object-cover" /> : <span>👤</span>}</div><p className="text-base font-semibold">{callState === 'incoming' ? incomingOffer?.fromName : remoteProfile ? `${remoteProfile.first_name} ${remoteProfile.last_name}` : 'Colleague'}</p></div>)}
          <div className="flex items-center gap-4 mb-6">
            {callState === 'incoming' ? (<><button onClick={declineCall} className="px-6 py-3 rounded-full bg-red-600 font-semibold">Decline</button><button onClick={() => void acceptCall()} className="px-6 py-3 rounded-full bg-emerald-600 font-semibold">Accept</button></>) : (<><button onClick={toggleMute} className="px-4 py-3 rounded-full bg-slate-700 text-sm font-semibold">{muted ? 'Unmute' : 'Mute'}</button><button onClick={() => void toggleSpeaker()} className="px-4 py-3 rounded-full bg-slate-700 text-sm font-semibold">{speakerOn ? 'Output: Speaker' : 'Output: Earpiece'}</button>{callType === 'video' && <button onClick={toggleVideo} className="px-4 py-3 rounded-full bg-slate-700 text-sm font-semibold">{videoOff ? 'Cam On' : 'Cam Off'}</button>}<button onClick={endCall} className="px-6 py-3 rounded-full bg-red-600 font-semibold">End</button></>)}
          </div>
        </div>
      )}
      <div className="px-1 py-2 space-y-1">
        <div className="flex gap-2"><input type="search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Search messages in this conversation…" className="input-field text-xs py-2 flex-1 min-w-0" /><select aria-label="Filter messages" className="input-field w-auto py-2 text-xs" value={messageFilter} onChange={(e) => setMessageFilter(e.target.value as typeof messageFilter)}><option value="all">All</option><option value="text">Text</option><option value="media">Media</option><option value="pinned">Pinned</option></select></div>
        {pinnedMessageIds.length > 0 && <div className="text-[11px] text-brand-600 dark:text-brand-300">📌 {pinnedMessageIds.length} pinned message(s) · {pinnedMessageIds.slice(0,3).map((id) => <button key={id} type="button" className="underline mr-2" onClick={() => document.getElementById('message-'+id)?.scrollIntoView({behavior:'smooth',block:'center'})}>Jump to pin</button>)}</div>}
        {typingName && <div className="text-[11px] text-slate-500">{typingName} is typing…</div>}
      </div>
      <div className="flex-1 overflow-y-auto py-4 space-y-3" onClick={() => setActiveMsgId(null)}>
        {visibleMessages.map((m) => {
          const isMine = m.sender_id === user?.id;
          const rep = m.reply_to_id ? msgMap.get(m.reply_to_id) : undefined;
          const mrx = rxMap.get(m.id) || [];
          return (
            <div id={`message-${m.id}`} key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
              {!isMine && m.sender && <span className="flex items-center gap-2 text-[11px] font-medium text-slate-500 mb-0.5 px-1"><PersonAvatar name={m.sender.first_name + " " + m.sender.last_name} avatarUrl={m.sender.avatar_url} size="xs" />{m.sender.first_name} {m.sender.last_name}</span>}
              {activeMsgId === m.id && (
                <div onClick={(e) => e.stopPropagation()} className="mb-1 flex items-center gap-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg px-2 py-1">
                  {QUICK_EMOJIS.map((em) => <button key={em} type="button" onClick={() => void handleReact(m.id, em)} className="text-lg px-0.5">{em}</button>)}
                  <button type="button" onClick={() => void handlePin(m.id)} className="ml-1 pl-2 border-l border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-600">{pinnedMessageIds.includes(m.id) ? 'Unpin' : 'Pin'}</button>
                  <button type="button" onClick={() => { setReplyTo(m); setActiveMsgId(null); }} className="ml-1 pl-2 border-l border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-700 dark:text-brand-300">Reply</button>
                  {isMine && !m.deleted_at && <><button type="button" onClick={() => beginEditMessage(m)} className="ml-1 pl-2 border-l border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-700 dark:text-brand-300">Edit</button><button type="button" onClick={() => void handleDeleteMessage(m)} className="ml-1 pl-2 border-l border-slate-200 dark:border-slate-700 text-xs font-semibold text-red-600 dark:text-red-400">Delete</button></>}
                </div>
              )}
              <div onClick={(e) => { e.stopPropagation(); setActiveMsgId((c) => (c === m.id ? null : m.id)); }} className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm shadow-sm whitespace-pre-wrap break-words cursor-pointer ${isMine ? 'bg-brand-600 text-white rounded-br-md' : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-bl-md'}`}>
                {rep && <div className={`mb-1.5 rounded-lg px-2.5 py-1 text-[11px] border-l-2 ${isMine ? 'bg-white/15 border-white/70' : 'bg-slate-100 dark:bg-slate-700 border-brand-500'}`}><div className="font-semibold">{rep.sender?.first_name || 'Message'}</div><div className="truncate max-w-[200px]">{rep.body || (rep.media_type ? `[${rep.media_type}]` : '')}</div></div>}
                {m.media_url && (m.media_type === 'image' || m.media_type === 'gif') && <button type="button" onClick={() => setMediaPreview({ url: m.media_url!, type: 'image', name: m.media_name || 'Image' })} aria-label="Open image full screen" className="block mb-1 text-left"><img src={m.media_url} alt={m.media_name || 'Media'} className="rounded-xl max-h-64 w-auto object-cover" loading="lazy" /></button>}
                {m.media_url && m.media_type === 'video' && <div className="relative mb-1"><video src={m.media_url} controls playsInline preload="metadata" onClick={() => setMediaPreview({ url: m.media_url!, type: 'video', name: m.media_name || 'Video' })} className="rounded-xl max-h-64 w-full cursor-zoom-in" aria-label="Tap to open video full screen" /><button type="button" onClick={() => setMediaPreview({ url: m.media_url!, type: 'video', name: m.media_name || 'Video' })} className="absolute right-2 top-2 rounded-lg bg-black/70 text-white px-2 py-1 text-xs font-semibold" aria-label="Open video full screen">Full screen</button></div>}
                {m.media_url && m.media_type === 'audio' && <audio src={m.media_url} controls className="max-w-[220px] h-9 mb-1" />}
                {m.deleted_at ? <div className="italic opacity-70">{isMine ? 'You deleted this message' : 'This message was deleted'}</div> : m.body && <div>{m.body}</div>}
              </div>
              {mrx.length > 0 && <div className="flex flex-wrap gap-1 mt-0.5 px-1">{mrx.map((r) => <button key={r.emoji} type="button" onClick={() => void handleReact(m.id, r.emoji)} className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] border ${r.mine ? 'bg-brand-100 dark:bg-brand-900/50 border-brand-400' : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'}`}><span>{r.emoji}</span>{r.count > 1 && <span>{r.count}</span>}</button>)}</div>}
              <span className="text-[10px] text-slate-400 mt-0.5 px-1">{pinnedMessageIds.includes(m.id) ? '📌 Pinned · ' : ''}{formatTimestampLocal(m.created_at)}{m.edited_at && !m.deleted_at ? ' · Edited' : ''}{isMine && !m.deleted_at && conversationReaders.some(reader => reader.user_id !== user?.id && reader.last_read_at >= m.created_at) ? (groupMeta.isGroup ? ' · Seen by ' + conversationReaders.filter(reader => reader.user_id !== user?.id && reader.last_read_at >= m.created_at).length : ' · Seen') : ''}</span>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
      {uploading && <div className="mb-1 text-xs text-brand-600 font-medium px-1">Uploading…</div>}
      {error && <div className="mb-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">{error}</div>}
      {replyTo && <div className="mb-1.5 flex items-center justify-between rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-xs"><div className="truncate"><span className="font-semibold text-brand-600">Replying: </span>{replyTo.body || (replyTo.media_type ? `[${replyTo.media_type}]` : '')}</div><button type="button" onClick={() => setReplyTo(null)} className="ml-2 font-bold">✕</button></div>}
      {editingMessageId && <div className="mb-1.5 flex items-center justify-between rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"><span>Editing your message</span><button type="button" onClick={cancelEditMessage} className="ml-2 font-semibold">Cancel</button></div>}
      {showAttach && (
        <div className="mb-2 grid grid-cols-4 gap-2 p-2 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg text-center text-xs">
          <button type="button" onClick={() => galleryRef.current?.click()} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700"><div className="text-xl">🖼️</div>Gallery</button>
          <button type="button" onClick={() => camPhotoRef.current?.click()} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700"><div className="text-xl">📷</div>Photo</button>
          <button type="button" onClick={() => camVideoRef.current?.click()} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700"><div className="text-xl">🎥</div>Video</button>
          <button type="button" onClick={() => void openGifs()} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700"><div className="text-xl">✨</div>GIF</button>
        </div>
      )}
      {showGifs && (
        <div className="mb-2 p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-xl space-y-2 max-h-64 overflow-y-auto">
          <div className="flex items-center gap-2"><form onSubmit={findGifs} className="flex gap-1.5 flex-1"><input value={gifQuery} onChange={(e) => setGifQuery(e.target.value)} placeholder="Search GIPHY GIFs…" className="input-field py-1.5 text-xs flex-1" /><button type="submit" className="btn-primary text-xs px-3 py-1.5">Go</button></form><button type="button" onClick={() => setShowGifs(false)} className="text-sm font-bold px-2">✕</button></div>
          {!hasTenorKey ? <p className="text-xs text-amber-600">Add <code>VITE_GIPHY_API_KEY</code> in Cloudflare Pages to enable Tenor GIFs.</p> : gifLoading ? <p className="text-xs text-slate-500">Loading…</p> : (<div className="grid grid-cols-3 gap-1.5">{gifs.map((g) => <button key={g.id} type="button" onClick={() => void sendGif(g)} className="rounded-lg overflow-hidden"><img src={g.previewUrl} alt={g.title} className="w-full h-20 object-cover" loading="lazy" /></button>)}</div>)}
        </div>
      )}
      {recording ? (
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"><span className="text-sm font-semibold text-red-600">● {recordSecs}s</span><div className="flex gap-2"><button type="button" onClick={() => stopRec(true)} className="btn-secondary text-xs">Cancel</button><button type="button" onClick={() => stopRec(false)} className="btn-primary text-xs">Send</button></div></div>
      ) : (
        <form onSubmit={handleSend} className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
          <button type="button" onClick={() => { setShowGifs(false); setShowAttach((v) => !v); }} className="w-10 h-10 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 text-lg font-bold flex items-center justify-center">+</button>
          <input className="input-field flex-1 min-w-0" placeholder={editingMessageId ? 'Edit message…' : isOnline ? 'Message…' : 'Offline draft…'} value={text} onChange={(e) => { setText(e.target.value); notifyTyping(Boolean(e.target.value.trim())); }} onBlur={() => notifyTyping(false)} maxLength={4000} />
          {text.trim() ? (<button type="submit" disabled={sending} className="btn-primary px-4 h-10 shrink-0">{sending ? '…' : editingMessageId ? 'Save' : 'Send'}</button>) : (<button type="button" onClick={() => void startRec()} disabled={uploading || !isOnline} className="w-10 h-10 shrink-0 rounded-full bg-brand-600 text-white flex items-center justify-center disabled:opacity-40">🎤</button>)}
        </form>
      )}
    </div>
  );
}
