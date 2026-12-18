/**
 * Edge Function: send-push
 * Sends standards-based VAPID Web Push notifications using server-side private key.
 * Automatically removes expired/invalid push subscriptions (HTTP 404/410).
 * Free-tier note: Uses zero paid notification providers (direct browser push services).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';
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
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') || Deno.env.get('VITE_VAPID_PUBLIC_KEY');
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@shiftmatch.local';

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: 'Server environment is misconfigured.' }, 500);
    }
    if (!vapidPublic || !vapidPrivate) {
      return jsonResponse({
        ok: false,
        skipped: true,
        reason: 'VAPID keys are not configured. In-app notifications remain active as fallback.',
      });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    // Require valid authenticated caller
    const authHeader = req.headers.get('Authorization') || '';
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const { userIds, title, body, url, tag } = await req.json();
    if (!Array.isArray(userIds) || userIds.length === 0 || !title || !body) {
      return jsonResponse({ error: 'Missing required push payload fields.' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: subs, error: subErr } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', userIds);

    if (subErr || !subs || subs.length === 0) {
      return jsonResponse({ ok: true, delivered: 0, cleaned: 0 });
    }

    const payload = JSON.stringify({
      title: String(title).slice(0, 100),
      body: String(body).slice(0, 240),
      url: url || '/notifications',
      tag: tag || 'shiftmatch-update',
    });

    let delivered = 0;
    let cleaned = 0;

    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload
          );
          delivered += 1;
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await admin.from('push_subscriptions').delete().eq('id', sub.id);
            cleaned += 1;
          }
        }
      })
    );

    return jsonResponse({ ok: true, delivered, cleaned });
  } catch {
    return jsonResponse({ error: 'Push delivery failed.' }, 500);
  }
});
