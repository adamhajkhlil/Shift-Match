import { requireSupabase } from '../lib/supabase';
import type { EnrichedMatch, MatchRecord, Profile, SwapRequest, WeeklyOffer } from '../types/database';

export async function fetchMyMatches(userId: string, weekStart?: string): Promise<EnrichedMatch[]> {
  const sb = requireSupabase();
  const participantFilter = `requester_id.eq.${userId},target_id.eq.${userId}`;
  let completedQuery = sb
    .from('swap_requests')
    .select('match_id, week_start, completed_at')
    .or(participantFilter)
    .in('status', ['completed', 'approved']);
  if (weekStart) completedQuery = completedQuery.eq('week_start', weekStart);

  const [activeRes, completedRes] = await Promise.all([
    (() => {
      let query = sb
        .from('matches')
        .select('*')
        .eq('is_active', true)
        .or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`)
        .order('category', { ascending: true })
        .order('week_start', { ascending: true });
      if (weekStart) query = query.eq('week_start', weekStart);
      return query;
    })(),
    completedQuery,
  ]);
  if (activeRes.error) throw activeRes.error;
  if (completedRes.error) throw completedRes.error;

  const completedRows = completedRes.data || [];
  const completedIds = [...new Set(completedRows.map((row) => row.match_id).filter((id): id is string => Boolean(id)))];
  let historicalRows: MatchRecord[] = [];
  if (completedIds.length) {
    const { data, error } = await sb
      .from('matches')
      .select('*')
      .in('id', completedIds)
      .or(`user_a_id.eq.${userId},user_b_id.eq.${userId}`);
    if (error) throw error;
    historicalRows = (data || []) as MatchRecord[];
  }

  const completedMatchIds = new Set(completedIds);
  const rows = [...new Map(
    ([...(activeRes.data || []) as MatchRecord[], ...historicalRows]).map((row) => [row.id, row])
  ).values()];
  if (!rows.length) return [];

  const userIds = Array.from(new Set(rows.flatMap((m) => [m.user_a_id, m.user_b_id])));
  const offerIds = Array.from(new Set(rows.flatMap((m) => [m.offer_a_id, m.offer_b_id])));
  const [profilesRes, offersRes] = await Promise.all([
    sb.from('profiles').select('id, first_name, last_name, avatar_url, weekly_hours').in('id', userIds),
    sb.from('weekly_offers').select('*').in('id', offerIds),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  if (offersRes.error) throw offersRes.error;

  const profileMap = new Map((profilesRes.data || []).map((p) => [p.id, p as Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url' | 'weekly_hours'>]));
  const offerMap = new Map((offersRes.data || []).map((o) => [o.id, o as WeeklyOffer]));

  const enriched: EnrichedMatch[] = [];
  for (const m of rows) {
    const isA = m.user_a_id === userId;
    const colleagueId = isA ? m.user_b_id : m.user_a_id;
    const colleague = profileMap.get(colleagueId);
    const colleagueOffer = offerMap.get(isA ? m.offer_b_id : m.offer_a_id);
    const myOffer = offerMap.get(isA ? m.offer_a_id : m.offer_b_id);
    if (!colleague || !colleagueOffer || !myOffer) continue;
    enriched.push({
      ...m,
      colleague,
      colleague_offer: colleagueOffer,
      my_offer: myOffer,
      my_matched_pref: isA ? m.user_a_matched_pref : m.user_b_matched_pref,
      my_days_off_match: isA ? m.days_off_match_a : m.days_off_match_b,
      is_completed: completedMatchIds.has(m.id),
    });
  }
  return enriched.sort((a, b) => Number(a.is_completed) - Number(b.is_completed) || (b.match_score || 0) - (a.match_score || 0));
}

export async function fetchMatchSwipes(userId: string, matchIds: string[]): Promise<Record<string, 'liked' | 'passed'>> {
  if (!matchIds.length) return {};
  const { data, error } = await requireSupabase()
    .from('match_swipes')
    .select('match_id, decision')
    .eq('user_id', userId)
    .in('match_id', matchIds);
  if (error) throw error;
  return Object.fromEntries((data || []).map((row) => [row.match_id, row.decision as 'liked' | 'passed']));
}

export async function saveMatchSwipe(userId: string, matchId: string, decision: 'liked' | 'passed'): Promise<void> {
  const { error } = await requireSupabase()
    .from('match_swipes')
    .upsert({ user_id: userId, match_id: matchId, decision }, { onConflict: 'user_id,match_id' });
  if (error) throw error;
}

export async function createSwapRequest(matchId: string, note?: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('create_swap_request', {
    p_match_id: matchId,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  return data as string;
}

export async function respondToSwap(swapId: string, action: 'accept' | 'reject' | 'cancel', note?: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('respond_to_swap_request', {
    p_swap_id: swapId,
    p_action: action,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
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

export async function fetchCompletedSwaps(): Promise<SwapRequest[]> {
  const { data, error } = await requireSupabase().rpc('get_completed_swap_feed');
  if (error) throw error;
  type FeedRow = {
    id: string;
    week_start: string;
    match_category: SwapRequest['match_category'];
    status: SwapRequest['status'];
    completed_at: string | null;
    requester: SwapRequest['requester'];
    target: SwapRequest['target'];
    requester_hours: string;
    target_hours: string;
  };
  return ((data || []) as FeedRow[]).map((row) => ({
    id: row.id,
    week_start: row.week_start,
    match_category: row.match_category,
    status: row.status,
    completed_at: row.completed_at,
    requester: row.requester,
    target: row.target,
    snapshot: {
      requester_hours: row.requester_hours,
      target_hours: row.target_hours,
    },
  } as unknown as SwapRequest));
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
  profile: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'avatar_url' | 'weekly_hours'>;
  is_own_offer: boolean;
  publisher_prefers_this_time: boolean;
  preferred_schedules: Array<{ start_time: string; end_time: string; is_overnight: boolean }>;
  can_request_same_contract: boolean;
}

export async function fetchPublishedOffers(weekStart: string, excludeUserId: string, currentWeeklyHours: number): Promise<MarketplaceOffer[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('weekly_offers')
    .select('*, profile:user_id(id, first_name, last_name, avatar_url, weekly_hours)')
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
    ].some(([from, to]) => from && to && String(from).slice(0, 5) === start.slice(0, 5) && String(to).slice(0, 5) === String(offer.end_time).slice(0, 5)));
    return {
      ...(offer as WeeklyOffer & { profile: MarketplaceOffer['profile'] }),
      is_own_offer: offer.user_id === excludeUserId,
      publisher_prefers_this_time: matches,
      preferred_schedules: pref ? [
        { start_time: pref.pref1_start_time, end_time: pref.pref1_end_time, is_overnight: false },
        { start_time: pref.pref2_start_time, end_time: pref.pref2_end_time, is_overnight: false },
        { start_time: pref.pref3_start_time, end_time: pref.pref3_end_time, is_overnight: false },
      ].filter((item) => item.start_time && item.end_time) : [],
      can_request_same_contract: Number((offer as any).profile?.weekly_hours ?? 40) === currentWeeklyHours,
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
  return data as string;
}

export async function resetMatchSwipes(userId: string, matchIds: string[]): Promise<void> {
  if (!matchIds.length) return;
  const { error } = await requireSupabase()
    .from('match_swipes')
    .delete()
    .eq('user_id', userId)
    .in('match_id', matchIds);
  if (error) throw error;
}
