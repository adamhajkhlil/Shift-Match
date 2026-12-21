/**
 * Edge Function: send-push
 * Sends standards-based VAPID Web Push notifications using server-side private key.
 * Automatically removes expired/invalid push subscriptions (HTTP 404/410).
 * Free-tier note: Uses zero paid notification providers (direct browser push services).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';
const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
function jsonResponse(body: unknown, status = 200): Response { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }); }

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
    const requestedIds = [...new Set(userIds.filter((id: unknown) => typeof id === 'string'))] as string[];
    if (requestedIds.length === 0) return jsonResponse({ ok: true, delivered: 0, cleaned: 0 });

    // Do not let an authenticated user use this endpoint to push arbitrary
    // messages to unrelated accounts. The caller and recipients must share
    // the conversation or be participants in the referenced swap.
    const route = typeof url === 'string' ? url : '';
    let category: 'message_alerts' | 'swap_alerts' | null = null;
    let allowedRecipients: string[] = [];
    const swapMatch = route.match(/^\/swaps\/([0-9a-f-]+)/i);
    const messageMatch = route.match(/^\/messages\/([0-9a-f-]+)/i);

    if (swapMatch) {
      const { data: swap } = await admin.from('swap_requests')
        .select('requester_id, target_id').eq('id', swapMatch[1]).maybeSingle();
      if (!swap || ![swap.requester_id, swap.target_id].includes(user.id)) {
        return jsonResponse({ error: 'Not authorized to notify this swap.' }, 403);
      }
      category = 'swap_alerts';
      allowedRecipients = [user.id === swap.requester_id ? swap.target_id : swap.requester_id];
    } else if (messageMatch) {
      const conversationId = messageMatch[1];
      const { data: members } = await admin.from('conversation_members')
        .select('user_id').eq('conversation_id', conversationId);
      const memberIds = (members || []).map((m: { user_id: string }) => m.user_id);
      if (!memberIds.includes(user.id)) {
        return jsonResponse({ error: 'Not authorized to notify this conversation.' }, 403);
      }
      category = 'message_alerts';
      allowedRecipients = memberIds.filter((id: string) => id !== user.id);
    } else {
      return jsonResponse({ error: 'Unsupported push notification target.' }, 400);
    }

    const recipientIds = requestedIds.filter((id) => allowedRecipients.includes(id));
    if (recipientIds.length === 0) return jsonResponse({ ok: true, delivered: 0, cleaned: 0 });

    const { data: profiles } = await admin.from('profiles')
      .select('id, notification_preferences').in('id', recipientIds);
    const enabledIds = (profiles || []).filter((profile: { id: string; notification_preferences?: Record<string, unknown> }) => {
      const prefs = profile.notification_preferences || {};
      return prefs.push_enabled !== false && prefs[category!] !== false;
    }).map((profile: { id: string }) => profile.id);
    if (enabledIds.length === 0) return jsonResponse({ ok: true, delivered: 0, cleaned: 0 });

    const { data: subs, error: subErr } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', enabledIds);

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
