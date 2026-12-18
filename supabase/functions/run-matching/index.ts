/**
 * Edge Function: run-matching
 * Recomputes reciprocal matches for a given week_start (Monday YYYY-MM-DD)
 * using the trusted PostgreSQL RPC function.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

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
    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: 'Server environment is misconfigured.' }, 500);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const { weekStart } = await req.json();
    if (!weekStart || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
      return jsonResponse({ error: 'Invalid weekStart format (expected YYYY-MM-DD).' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: count, error } = await admin.rpc('recompute_matches_for_week', {
      p_week_start: weekStart,
    });

    if (error) {
      return jsonResponse({ error: error.message }, 400);
    }

    return jsonResponse({ ok: true, activeMatches: count });
  } catch {
    return jsonResponse({ error: 'Failed to recompute matches.' }, 500);
  }
});
