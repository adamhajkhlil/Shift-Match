import { requireSupabase } from '../lib/supabase';
import type {
  AccountStatus,
  ApplicationSettings,
  AuditLog,
  Profile,
  RolePermissions,
  SwapRequest,
  UserRoleRecord,
  WeeklyOffer,
} from '../types/database';

export async function fetchManagementOverview() {
  const sb = requireSupabase();
  const [profilesRes, offersRes, matchesRes, swapsRes] = await Promise.all([
    sb.from('profiles').select('id, status'),
    sb.from('weekly_offers').select('id, status'),
    sb.from('matches').select('id').eq('is_active', true),
    sb.from('swap_requests').select('id, status'),
  ]);
  const profiles = profilesRes.data || [];
  const offers = offersRes.data || [];
  const swaps = swapsRes.data || [];

  return {
    totalEmployees: profiles.length,
    activeEmployees: profiles.filter((p) => p.status === 'approved').length,
    suspendedEmployees: profiles.filter((p) => p.status === 'suspended').length,
    totalOffers: offers.filter((o) => o.status !== 'withdrawn').length,
    totalMatches: (matchesRes.data || []).length,
    pendingSwaps: swaps.filter((s) => ['pending', 'awaiting_management', 'accepted_by_colleague'].includes(s.status)).length,
    completedSwaps: swaps.filter((s) => s.status === 'completed').length,
  };
}

export async function fetchAllEmployeesWithRoles(): Promise<Array<Profile & { role_record?: UserRoleRecord }>> {
  const sb = requireSupabase();
  const [pRes, rRes] = await Promise.all([
    sb.from('profiles').select('*').order('created_at', { ascending: false }),
    sb.from('user_roles').select('*'),
  ]);
  if (pRes.error) throw pRes.error;
  const roleMap = new Map(((rRes.data || []) as UserRoleRecord[]).map((r) => [r.user_id, r]));
  return ((pRes.data || []) as Profile[]).map((p) => ({ ...p, role_record: roleMap.get(p.id) }));
}

export async function deleteEmployeeAccount(targetUserId: string): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.functions.invoke('delete-employee-account', {
    body: { targetUserId },
  });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  if (data?.ok !== true) throw new Error('The account could not be deleted.');
}

export async function updateEmployeeAccountStatus(
  targetUserId: string,
  reviewerId: string,
  status: AccountStatus,
  reason?: string
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('profiles').update({ status }).eq('id', targetUserId);
  if (error) throw error;

  await sb.from('account_approvals').insert({
    user_id: targetUserId,
    action: status,
    reason: reason?.trim() || null,
    reviewed_by: reviewerId,
  });

  if (status === 'approved') {
    // Ensure employee has at least the default employee role row
    await sb.from('user_roles').upsert(
      { user_id: targetUserId, role: 'employee' },
      { onConflict: 'user_id', ignoreDuplicates: true }
    );
  }
}

export async function setSupervisorRole(
  targetUserId: string,
  appointedBy: string,
  role: 'supervisor' | 'employee',
  permissions: RolePermissions
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('user_roles').upsert(
    {
      user_id: targetUserId,
      role,
      permissions,
      appointed_by: appointedBy,
    },
    { onConflict: 'user_id' }
  );
  if (error) throw error;
}

export async function fetchAllOffersForManagement(weekStart?: string) {
  const sb = requireSupabase();
  let query = sb
    .from('weekly_offers')
    .select('*, profile:user_id(id, first_name, last_name, status, weekly_hours)')
    .order('week_start', { ascending: false });
  if (weekStart) query = query.eq('week_start', weekStart);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as Array<WeeklyOffer & { profile: Pick<Profile, 'id' | 'first_name' | 'last_name' | 'status' | 'weekly_hours'> }>;
}

export async function fetchAllSwapsForManagement(): Promise<SwapRequest[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('swap_requests')
    .select('*, requester:requester_id(id, first_name, last_name, avatar_url), target:target_id(id, first_name, last_name, avatar_url)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []) as SwapRequest[];
}

export async function reviewSwapAsManagement(swapId: string, decision: 'approve' | 'reject', note?: string) {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('review_swap_as_management', {
    p_swap_id: swapId,
    p_decision: decision,
    p_note: note?.trim() || null,
  });
  if (error) throw error;
  return data;
}

export async function sendAnnouncement(input: {
  senderId: string;
  title: string;
  body: string;
  audienceType: 'everyone' | 'selected_employees' | 'selected_groups';
  recipientUserIds: string[];
}) {
  const sb = requireSupabase();
  const { data: ann, error } = await sb
    .from('announcements')
    .insert({
      sender_id: input.senderId,
      title: input.title.trim(),
      body: input.body.trim(),
      audience_type: input.audienceType,
    })
    .select('id')
    .single();
  if (error) throw error;

  let targets = input.recipientUserIds;
  if (input.audienceType === 'everyone') {
    const { data: approved } = await sb.from('profiles').select('id').eq('status', 'approved');
    targets = (approved || []).map((u) => u.id as string);
  }

  if (targets.length > 0) {
    const uniqueTargets = Array.from(new Set(targets));
    await sb.from('announcement_recipients').insert(
      uniqueTargets.map((uid) => ({ announcement_id: ann.id, user_id: uid }))
    );
  }
  return ann.id as string;
}

export async function updateApplicationSettings(updates: Partial<ApplicationSettings>) {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('application_settings')
    .update(updates)
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw error;
  return data as ApplicationSettings;
}

export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const sb = requireSupabase();
  const { data, error } = await sb
    .from('audit_logs')
    .select('*, actor:actor_id(id, first_name, last_name)')
    .order('created_at', { ascending: false })
    .limit(150);
  if (error) throw error;
  return (data || []) as AuditLog[];
}

export async function claimInitialOwner(setupSecret: string): Promise<{ ok: boolean; message: string }> {
  const sb = requireSupabase();
  const { data, error } = await sb.functions.invoke('setup-owner', {
    body: { setupSecret },
  });
  if (error) throw error;
  return data as { ok: boolean; message: string };
}
