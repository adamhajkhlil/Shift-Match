import { requireSupabase } from '../lib/supabase';
import type { Profile, SchedulePreferences, WeeklyOffer } from '../types/database';
import { addDaysISO, formatTimeHHMM } from '../utils/schedule';

const AVATAR_BUCKET = 'profile-avatars';
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export async function uploadProfileAvatar(userId: string, file: File): Promise<string> {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Choose a JPG, PNG, WebP or AVIF image.');
  }
  if (file.size > AVATAR_MAX_BYTES) {
    throw new Error('Profile photos must be 5 MB or smaller.');
  }

  const sb = requireSupabase();
  const extension = file.type === 'image/jpeg' ? 'jpg' : file.type.split('/')[1];
  const unique = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const path = `${userId}/${unique}.${extension}`;
  const { error } = await sb.storage.from(AVATAR_BUCKET).upload(path, file, {
    cacheControl: '3600',
    contentType: file.type,
    upsert: false,
  });
  if (error) throw error;
  return sb.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function registerProfile(payload: {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  avatarUrl?: string | null;
  weeklyHours?: 28 | 40;
}): Promise<Profile> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('profiles')
    .insert({
      id: payload.userId,
      email: payload.email,
      first_name: payload.firstName.trim(),
      last_name: payload.lastName.trim(),
      phone: payload.phone?.trim() || null,
      avatar_url: payload.avatarUrl || null,
      status: 'approved',
      weekly_hours: payload.weeklyHours ?? 40,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data as Profile;
}

export async function updateOwnProfile(
  userId: string,
  updates: Partial<Pick<Profile, 'first_name' | 'last_name' | 'phone' | 'show_phone_to_colleagues' | 'availability_note' | 'notification_preferences' | 'avatar_url' | 'weekly_hours'>>
): Promise<Profile> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('profiles').update(updates).eq('id', userId).select('*').single();
  if (error) throw error;
  return data as Profile;
}

export async function fetchMyOffersAndPrefs(userId: string) {
  const sb = requireSupabase();
  const [offersRes, prefsRes] = await Promise.all([
    sb.from('weekly_offers').select('*').eq('user_id', userId).order('week_start', { ascending: false }),
    sb.from('schedule_preferences').select('*').eq('user_id', userId),
  ]);
  if (offersRes.error) throw offersRes.error;
  if (prefsRes.error) throw prefsRes.error;
  return {
    offers: (offersRes.data || []) as WeeklyOffer[],
    preferences: (prefsRes.data || []) as SchedulePreferences[],
  };
}

export async function upsertOfferAndPreferences(input: {
  userId: string;
  offerId?: string;
  weekStart: string;
  startTime: string;
  endTime: string;
  breakStartTime?: string | null;
  dayOff1: string;
  dayOff2: string;
  dayOff3?: string | null;
  status: 'draft' | 'published';
  notes?: string;
  pref1StartTime: string;
  pref1EndTime: string;
  pref2StartTime?: string | null;
  pref2EndTime?: string | null;
  pref3StartTime?: string | null;
  pref3EndTime?: string | null;
  prefDayOff1: string;
  prefDayOff2: string;
  prefDayOff3?: string | null;
}) {
  const sb = requireSupabase();
  const weekEnd = addDaysISO(input.weekStart, 6);

  const offerPayload = {
    user_id: input.userId,
    week_start: input.weekStart,
    week_end: weekEnd,
    start_time: formatTimeHHMM(input.startTime),
    end_time: formatTimeHHMM(input.endTime),
    break_start_time: input.breakStartTime ? formatTimeHHMM(input.breakStartTime) : null,
    day_off_1: input.dayOff1,
    day_off_2: input.dayOff2,
    day_off_3: input.dayOff3 || null,
    status: input.status,
    notes: input.notes?.trim() || null,
  };

  const { data: offerData, error: offerError } = await sb
    .from('weekly_offers')
    .upsert(offerPayload, { onConflict: 'user_id,week_start' })
    .select('*')
    .maybeSingle();
  if (offerError) throw offerError;
  if (!offerData) {
    throw new Error('Your schedule offer was not saved. It may be locked because the week is already completed, or you may need to refresh your schedule.');
  }
  const offer = offerData as WeeklyOffer;

  const prefPayload = {
    offer_id: offer.id,
    user_id: input.userId,
    week_start: input.weekStart,
    pref1_start_time: formatTimeHHMM(input.pref1StartTime),
    pref1_end_time: formatTimeHHMM(input.pref1EndTime),
    pref2_start_time: input.pref2StartTime ? formatTimeHHMM(input.pref2StartTime) : null,
    pref2_end_time: input.pref2EndTime ? formatTimeHHMM(input.pref2EndTime) : null,
    pref3_start_time: input.pref3StartTime ? formatTimeHHMM(input.pref3StartTime) : null,
    pref3_end_time: input.pref3EndTime ? formatTimeHHMM(input.pref3EndTime) : null,
    pref_day_off_1: input.prefDayOff1,
    pref_day_off_2: input.prefDayOff2,
    pref_day_off_3: input.prefDayOff3 || null,
  };

  const { data: pref, error: prefErr } = await sb
    .from('schedule_preferences')
    .upsert(prefPayload, { onConflict: 'offer_id' })
    .select('*')
    .maybeSingle();
  if (prefErr) throw prefErr;
  if (!pref) {
    throw new Error('Your schedule was saved, but its preferences could not be confirmed. Refresh My Schedule and try again.');
  }

  return { offer, preferences: pref as SchedulePreferences };
}

export async function withdrawOffer(offerId: string, userId: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb
    .from('weekly_offers')
    .update({ status: 'withdrawn' })
    .eq('id', offerId)
    .eq('user_id', userId);
  if (error) throw error;
}

export interface PermanentSchedulePreferences {
  user_id: string;
  pref1_start_time: string;
  pref1_end_time: string;
  pref2_start_time: string | null;
  pref2_end_time: string | null;
  pref3_start_time: string | null;
  pref3_end_time: string | null;
}
export async function fetchPermanentSchedulePreferences(userId: string): Promise<PermanentSchedulePreferences | null> {
  const { data, error } = await requireSupabase().from('permanent_schedule_preferences').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data as PermanentSchedulePreferences | null;
}
export async function savePermanentSchedulePreferences(input: PermanentSchedulePreferences): Promise<void> {
  const { error } = await requireSupabase().from('permanent_schedule_preferences').upsert({
    ...input,
    pref1_start_time: formatTimeHHMM(input.pref1_start_time),
    pref1_end_time: formatTimeHHMM(input.pref1_end_time),
    pref2_start_time: input.pref2_start_time ? formatTimeHHMM(input.pref2_start_time) : null,
    pref2_end_time: input.pref2_end_time ? formatTimeHHMM(input.pref2_end_time) : null,
    pref3_start_time: input.pref3_start_time ? formatTimeHHMM(input.pref3_start_time) : null,
    pref3_end_time: input.pref3_end_time ? formatTimeHHMM(input.pref3_end_time) : null,
  }, { onConflict: 'user_id' });
  if (error) throw error;
}
