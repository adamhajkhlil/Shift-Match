import { requireSupabase } from '../lib/supabase';
import type { Message, MessageReaction } from '../types/database';

export async function uploadChatMedia(
  conversationId: string,
  userId: string,
  file: Blob,
  fileName: string
): Promise<string> {
  const sb = requireSupabase();
  const safeExt = (fileName.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const path = `${conversationId}/${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${safeExt}`;
  const { error } = await sb.storage.from('chat-media').upload(path, file, {
    contentType: file.type || undefined,
    upsert: false,
  });
  if (error) throw error;
  const { data } = sb.storage.from('chat-media').getPublicUrl(path);
  return data.publicUrl;
}

export async function sendRichMessage(params: {
  conversationId: string;
  senderId: string;
  body: string;
  replyToId?: string | null;
  mediaUrl?: string | null;
  mediaType?: 'image' | 'video' | 'audio' | 'gif' | null;
  mediaName?: string | null;
}): Promise<Message> {
  const sb = requireSupabase();
  const cid =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // The database requires a non-empty body, including for media-only messages.
  const messageBody = params.body.trim() || (params.mediaType ? `Sent a ${params.mediaType}` : '');

  const { data, error } = await sb
    .from('messages')
    .insert({
      conversation_id: params.conversationId,
      sender_id: params.senderId,
      body: messageBody,
      client_message_id: cid,
      reply_to_id: params.replyToId || null,
      media_url: params.mediaUrl || null,
      media_type: params.mediaType || null,
      media_name: params.mediaName || null,
    })
    .select('*, sender:sender_id(id, first_name, last_name, avatar_url)')
    .single();
  if (error) throw error;

  // Notify every other member. send-push requires explicit userIds.
  try {
    const { data: members } = await sb
      .from('conversation_members')
      .select('user_id')
      .eq('conversation_id', params.conversationId)
      .neq('user_id', params.senderId);
    const userIds = (members || []).map((member) => member.user_id as string);
    if (userIds.length > 0) {
      const sender = (data as Message).sender;
      const senderName = sender ? `${sender.first_name} ${sender.last_name}`.trim() : 'New message';
      await sb.functions.invoke('send-push', {
        body: {
          userIds,
          title: senderName,
          body: messageBody.slice(0, 140),
          url: `/messages/${params.conversationId}`,
          tag: `msg-${params.conversationId}`,
        },
      });
    }
  } catch {
    // Push delivery is best-effort; never block a saved chat message.
  }

  return data as Message;
}

export async function editOwnMessage(messageId: string, body: string): Promise<{ body: string; edited_at: string }> {
  const { data, error } = await requireSupabase().rpc('edit_own_message', { p_message_id: messageId, p_body: body.trim() }).single();
  if (error) throw error;
  return data as { body: string; edited_at: string };
}

export async function deleteOwnMessage(messageId: string): Promise<{ body: string; deleted_at: string }> {
  const { data, error } = await requireSupabase().rpc('delete_own_message', { p_message_id: messageId }).single();
  if (error) throw error;
  return data as { body: string; deleted_at: string };
}

export async function fetchReactionsForMessages(messageIds: string[]): Promise<MessageReaction[]> {
  if (messageIds.length === 0) return [];
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('message_reactions')
    .select('*')
    .in('message_id', messageIds);
  if (error) return [];
  return (data || []) as MessageReaction[];
}

export async function toggleReaction(
  messageId: string,
  userId: string,
  emoji: string,
  currentlyReacted: boolean
): Promise<void> {
  const sb = requireSupabase();
  if (currentlyReacted) {
    await sb
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('user_id', userId)
      .eq('emoji', emoji);
  } else {
    await sb
      .from('message_reactions')
      .insert({ message_id: messageId, user_id: userId, emoji });
  }
}

export interface TenorGifResult {
  id: string;
  previewUrl: string;
  fullUrl: string;
  title: string;
}

export async function searchTenorGifs(query: string): Promise<TenorGifResult[]> {
  const key = import.meta.env.VITE_GIPHY_API_KEY as string | undefined;
  if (!key) return [];
  const endpoint = query.trim()
    ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(key)}&q=${encodeURIComponent(query.trim())}&limit=18&rating=pg-13`
    : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(key)}&limit=18&rating=pg-13`;
  const res = await fetch(endpoint);
  if (!res.ok) return [];
  const json = await res.json();
  return (json.data || [])
    .map((item: { id: string; title?: string; images?: { fixed_width_small?: { url?: string }; fixed_width?: { url?: string }; original?: { url?: string } } }) => ({
      id: item.id,
      title: item.title || 'GIF',
      previewUrl: item.images?.fixed_width_small?.url || item.images?.fixed_width?.url || '',
      fullUrl: item.images?.fixed_width?.url || item.images?.original?.url || '',
    }))
    .filter((g: TenorGifResult) => Boolean(g.fullUrl));
}


export async function fetchPinnedMessageIds(conversationId: string): Promise<string[]> {
  const { data, error } = await requireSupabase().from('message_pins').select('message_id').eq('conversation_id', conversationId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map((row) => row.message_id as string);
}

export async function toggleMessagePin(conversationId: string, messageId: string, userId: string, currentlyPinned: boolean): Promise<void> {
  const sb = requireSupabase();
  const result = currentlyPinned
    ? await sb.from('message_pins').delete().eq('conversation_id', conversationId).eq('message_id', messageId)
    : await sb.from('message_pins').insert({ conversation_id: conversationId, message_id: messageId, pinned_by: userId });
  if (result.error) throw result.error;
}
