/**
 * Safe read-only offline cache for displaying previously loaded schedules/conversations
 * and storing unsent message drafts while offline.
 * IMPORTANT: Never used as the primary database and never fakes submitted writes.
 */

const PREFIX = 'shiftmatch_cache_v1_';
const DRAFTS_KEY = `${PREFIX}message_drafts`;

export interface OfflineDraft {
  clientMessageId: string;
  conversationId: string;
  body: string;
  savedAt: string;
}

export function saveCache<T>(key: string, data: T): void {
  try {
    const payload = { data, syncedAt: new Date().toISOString() };
    localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCache<T>(key: string): { data: T; syncedAt: string } | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    return JSON.parse(raw) as { data: T; syncedAt: string };
  } catch {
    return null;
  }
}

export function clearUserCache(): void {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function saveMessageDraft(conversationId: string, body: string): OfflineDraft {
  const existing = loadMessageDrafts().filter((d) => d.conversationId !== conversationId);
  const draft: OfflineDraft = {
    clientMessageId:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    conversationId,
    body,
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify([...existing, draft]));
  } catch {
    // Ignore
  }
  return draft;
}

export function loadMessageDrafts(): OfflineDraft[] {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    return raw ? (JSON.parse(raw) as OfflineDraft[]) : [];
  } catch {
    return [];
  }
}

export function removeMessageDraft(conversationId: string): void {
  try {
    const next = loadMessageDrafts().filter((d) => d.conversationId !== conversationId);
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
}
