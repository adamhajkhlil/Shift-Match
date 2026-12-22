import { requireSupabase } from '../lib/supabase';
import type { EnrichedMatch, MatchRecord, Profile, SwapRequest, WeeklyOffer } from '../types/database';

export async function fetchMyMatches(userId: string, weekStart?: string): Promise<EnrichedMatch[]> {
  const sb = requireSupabase();
  let query = sb
    .from('matches')
    .select('*')
    .eq('is_active', true)
    .or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`)
    .order('category', { ascending: true }) // 'great' before 'good'
    .order('week_start', { ascending: true });

  if (weekStart) {
    query = query.eq('week_start', weekStart);
  }

  const { data: matches, error } = await query;
  if (error) throw error;
  if (!matches || matches.length === 0) return [];

  const rows = matches as MatchRecord[];
  const userIds = Array.from(new Set(rows.flatMap((m) => [m.user_a_id, m.user_b_id])));
  const offerIds = Array.from(new Set(rows.flatMap((m) => [m.offer_a_id, m.offer_b_id])));

  const [profilesRes, offersRes] = await Promise.all([
    sb.from('profiles').select('id, first_name, last_name, avatar_url').in('id', userIds),
    sb.from('weekly_offers').select('*').in('id', offerIds),
  ]);

  const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p as Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>]));
  const offerMap = new Map((offersRes.data || []).map((o) => [o.id, o as WeeklyOffer]));

  return rows
    .map((m) => {
      const isA = m.user_a_id === userId;
      const colleagueId = isA ? m.user_b_id : m.user_a_id;
      const colleague = profileMap.get(colleagueId);
      const colleagueOffer = offerMap.get(isA ? m.offer_b_id : m.offer_a_id);
      const myOffer = offerMap.get(isA ? m.offer_a_id : m.offer_b_id);
      if (!colleague || !colleagueOffer || !myOffer) return null;
      return {
        ...m,
        colleague,
        colleague_offer: colleagueOffer,
        my_offer: myOffer,
        my_matched_pref: isA ? m.user_a_matched_pref : m.user_b_matched_pref,
        my_days_off_match: isA ? m.days_off_match_a : m.days_off_match_b,
      } satisfies EnrichedMatch;
    })
    .filter((x): x is EnrichedMatch => x !== null)
    .sort((a, b) => (b.match_score || 0) - (a.match_score || 0));
}


async function pushSwapUpdate(userId: string, title: string, body: string, swapId: string): Promise<void> {
  const sb = requireSupabase();
  try {
    await sb.functions.invoke('send-push', {
      body: { userIds: [userId], title, body, url: `/swaps/${swapId}`, tag: `swap-${swapId}` },
    });
  } catch {
    // The database notification and in-app alert remain the source of truth.
  }
}

export async function createSwapRequest(matchId: string, note?: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('create_swap_request', {
    p_match_id: matchId,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  const swapId = data as string;
  const swap = await fetchSwapById(swapId);
  if (swap) await pushSwapUpdate(swap.target_id, 'New swap request', 'A colleague sent you a swap request.', swapId);
  return swapId;
}

export async function respondToSwap(swapId: string, action: 'accept' | 'reject' | 'cancel', note?: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('respond_to_swap_request', {
    p_swap_id: swapId,
    p_action: action,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  const swap = await fetchSwapById(swapId);
  if (swap) {
    const otherId = swap.requester_id === (await sb.auth.getUser()).data.user?.id ? swap.target_id : swap.requester_id;
    const title = action === 'cancel' ? 'Swap cancelled' : action === 'reject' ? 'Swap declined' : 'Swap accepted';
    const body = action === 'cancel' ? 'The other participant cancelled the swap.' : action === 'reject' ? 'The receiving employee declined your swap request.' : 'Your swap request was accepted.';
    await pushSwapUpdate(otherId, title, body, swapId);
  }
  return data as string;
}

export async function fetchMySwaps(userId: string): Promise<SwapRequest[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('swap_requests')
    .select('*, requester:requester_id(id, first_name, last_name, avatar_url), target:target_id(id, first_name, last_name, avatar_url)')
    .or(`requester_id.eq.${userId},target_id.eq.${userId}`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []) as SwapRequest[];
}

export async function fetchSwapById(swapId: string): Promise<SwapRequest | null> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('swap_requests')
    .select('*, requester:requester_id(id, first_name, last_name, avatar_url), target:target_id(id, first_name, last_name, avatar_url)')
    .eq('id', swapId)
    .maybeSingle();
  if (error) throw error;
  return data as SwapRequest | null;
}


export interface MarketplaceOffer extends WeeklyOffer {
  profile: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url'>;
  is_own_offer: boolean;
  publisher_prefers_this_time: boolean;
}

export async function fetchPublishedOffers(weekStart: string, excludeUserId: string): Promise<MarketplaceOffer[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('weekly_offers')
    .select('*, profile:user_id(id, first_name, last_name, avatar_url)')
    .eq('week_start', weekStart)
    .eq('status', 'published')
    .order('start_time', { ascending: true });
  if (error) throw error;
  const rows = data || [];
  const ownerIds = [...new Set(rows.map((offer) => offer.user_id))];
  const { data: permanentPrefs, error: prefError } = ownerIds.length
    ? await sb.from('permanent_schedule_preferences').select('user_id,pref1_start_time,pref1_end_time,pref2_start_time,pref2_end_time,pref3_start_time,pref3_end_time').in('user_id', ownerIds)
    : { data: [], error: null };
  if (prefError) throw prefError;
  const prefMap = new Map((permanentPrefs || []).map((p: any) => [p.user_id, p]));
  return rows.map((offer) => {
    const pref: any = prefMap.get(offer.user_id);
    const start = String(offer.start_time);
    const matches = Boolean(pref && [
      [pref.pref1_start_time, pref.pref1_end_time],
      [pref.pref2_start_time, pref.pref2_end_time],
      [pref.pref3_start_time, pref.pref3_end_time],
    ].some(([from, to]) => from && to && String(from) <= start && String(to) > start));
    return {
      ...(offer as WeeklyOffer & { profile: MarketplaceOffer['profile'] }),
      is_own_offer: offer.user_id === excludeUserId,
      publisher_prefers_this_time: matches,
    };
  });
}

export async function createSwapRequestFromOffer(offerId: string, note?: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('create_swap_request_from_offer', {
    p_target_offer_id: offerId,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  const swapId = data as string;
  const swap = await fetchSwapById(swapId);
  if (swap) await pushSwapUpdate(swap.target_id, 'New swap request', 'A colleague selected your published offer.', swapId);
  return swapId;
}
