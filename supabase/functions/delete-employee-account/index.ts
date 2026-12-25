import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: 'Account deletion is not configured on the server.' }, 500);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser();
    if (callerError || !caller) return jsonResponse({ error: 'You must be signed in.' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: callerProfile, error: callerProfileError } = await admin
      .from('profiles').select('status').eq('id', caller.id).maybeSingle();
    const { data: callerRole, error: callerRoleError } = await admin
      .from('user_roles').select('role').eq('user_id', caller.id).maybeSingle();
    if (callerProfileError || callerRoleError) throw new Error('Could not verify owner permissions.');
    if (callerProfile?.status !== 'approved' || callerRole?.role !== 'owner') {
      return jsonResponse({ error: 'Only the active app owner can permanently delete employee accounts.' }, 403);
    }

    const body = await req.json();
    const targetUserId = body?.targetUserId;
    if (typeof targetUserId !== 'string' || !/^[0-9a-f-]{36}$/i.test(targetUserId)) {
      return jsonResponse({ error: 'A valid employee account must be selected.' }, 400);
    }
    if (targetUserId === caller.id) {
      return jsonResponse({ error: 'You cannot delete your own owner account.' }, 400);
    }

    const { data: targetProfile, error: targetError } = await admin
      .from('profiles').select('id, first_name, last_name, email').eq('id', targetUserId).maybeSingle();
    if (targetError) throw targetError;
    if (!targetProfile) return jsonResponse({ error: 'This employee account no longer exists.' }, 404);

    const { data: targetRole, error: roleError } = await admin
      .from('user_roles').select('role').eq('user_id', targetUserId).maybeSingle();
    if (roleError) throw roleError;
    if (targetRole?.role === 'owner') {
      return jsonResponse({ error: 'The owner account is protected and cannot be deleted here.' }, 403);
    }

    // Preserve teams created by this employee by transferring their creator to the owner.
    const { error: teamError } = await admin.from('teams')
      .update({ created_by: caller.id }).eq('created_by', targetUserId);
    if (teamError) throw teamError;

    // Delete the Auth identity first. If a retry is needed, the profile remains visible
    // to the owner until its dependent app records have been removed.
    const { error: authDeleteError } = await admin.auth.admin.deleteUser(targetUserId);
    if (authDeleteError && !/not found|does not exist/i.test(authDeleteError.message)) {
      throw new Error('Google sign-in identity could not be deleted: ' + authDeleteError.message);
    }

    const { error: profileDeleteError } = await admin.from('profiles').delete().eq('id', targetUserId);
    if (profileDeleteError) {
      throw new Error('The sign-in identity was deleted, but app data cleanup needs a retry: ' + profileDeleteError.message);
    }

    await admin.from('audit_logs').insert({
      actor_id: caller.id,
      action: 'employee_account_deleted',
      entity_type: 'profiles',
      entity_id: targetUserId,
      metadata: { email: targetProfile.email, name: targetProfile.first_name + ' ' + targetProfile.last_name },
    });

    return jsonResponse({ ok: true, deleted: targetUserId });
  } catch (error) {
    console.error('delete-employee-account failed', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Could not delete the employee account.' }, 500);
  }
});
