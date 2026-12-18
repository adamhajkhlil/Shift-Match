/**
 * Edge Function: setup-owner
 * One-time atomic Owner bootstrap using a server-side OWNER_SETUP_SECRET.
 * - Never exposes the secret to the frontend.
 * - Uses constant-time comparison to prevent timing attacks.
 * - Atomically marks application_settings.owner_initialized = true.
 * - Refuses to run again once an Owner exists.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const expectedSecret = Deno.env.get('OWNER_SETUP_SECRET');

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: 'Server environment is misconfigured.' }, 500);
    }
    if (!expectedSecret || expectedSecret.length < 16) {
      return jsonResponse({ error: 'Initial Owner setup is disabled or not configured.' }, 403);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return jsonResponse({ error: 'You must be signed in with Google first.' }, 401);
    }

    const { setupSecret } = await req.json();
    if (!setupSecret || typeof setupSecret !== 'string' || !timingSafeEqual(setupSecret.trim(), expectedSecret.trim())) {
      return jsonResponse({ error: 'Invalid setup secret.' }, 403);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Check if an Owner already exists or setup was already completed
    const { data: settings, error: settingsErr } = await admin
      .from('application_settings')
      .select('owner_initialized')
      .eq('id', 1)
      .single();

    if (settingsErr || settings?.owner_initialized) {
      return jsonResponse({ error: 'Initial Owner setup has already been completed and is locked.' }, 409);
    }

    const { data: existingOwner } = await admin
      .from('user_roles')
      .select('user_id')
      .eq('role', 'owner')
      .maybeSingle();

    if (existingOwner) {
      await admin.from('application_settings').update({ owner_initialized: true }).eq('id', 1);
      return jsonResponse({ error: 'An Owner account already exists.' }, 409);
    }

    // Ensure profile exists
    const fullName = (user.user_metadata?.full_name || user.email || 'Owner').split(' ');
    const firstName = user.user_metadata?.given_name || fullName[0] || 'Owner';
    const lastName = user.user_metadata?.family_name || fullName.slice(1).join(' ') || 'Admin';

    await admin.from('profiles').upsert({
      id: user.id,
      email: user.email,
      first_name: firstName,
      last_name: lastName,
      avatar_url: user.user_metadata?.avatar_url || null,
      status: 'approved',
    });

    // Atomically lock owner_initialized first using optimistic check
    const { data: locked, error: lockErr } = await admin
      .from('application_settings')
      .update({ owner_initialized: true })
      .eq('id', 1)
      .eq('owner_initialized', false)
      .select('id')
      .maybeSingle();

    if (lockErr || !locked) {
      return jsonResponse({ error: 'Owner setup was already claimed by another request.' }, 409);
    }

    // Assign Owner role with full permissions
    const { error: roleErr } = await admin.from('user_roles').upsert({
      user_id: user.id,
      role: 'owner',
      permissions: {
        can_approve_registrations: true,
        can_approve_swaps: true,
        can_send_announcements: true,
        can_view_audit_logs: true,
        can_manage_config: true,
      },
      appointed_by: user.id,
    });

    if (roleErr) {
      return jsonResponse({ error: 'Failed to assign Owner role.' }, 500);
    }

    await admin.from('audit_logs').insert({
      actor_id: user.id,
      action: 'owner_initialized',
      entity_type: 'user_roles',
      entity_id: user.id,
      metadata: { method: 'one_time_setup_secret' },
    });

    return jsonResponse({ ok: true, message: 'Owner account initialized and setup locked.' });
  } catch (err) {
    return jsonResponse({ error: 'Unexpected error during Owner setup.' }, 500);
  }
});
