/**
 * Authenticated Web Push dispatcher.
 * Recipient authorization is checked with the caller's own RLS-scoped client;
 * service-role access is used only to read recipient preferences/subscriptions.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';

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
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') || Deno.env.get('VITE_VAPID_PUBLIC_KEY');
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@shiftmatch.local';

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      console.error('send-push: required Supabase environment variable missing');
      return jsonResponse({ error: 'Push server configuration is incomplete.' }, 500);
    }
    if (!vapidPublic || !vapidPrivate) {
      return jsonResponse({
        ok: false,
        skipped: true,
        reason: 'VAPID keys are not configured on the server.',
        delivered: 0,
      });
    }

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const authHeader = req.headers.get('Authorization') || '';
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return jsonResponse({ error: 'A valid signed-in session is required.' }, 401);

    const input = await req.json();
    const { userIds, title, body, url, tag, kind } = input;
    if (!Array.isArray(userIds) || userIds.length === 0 || !title || !body) {
      return jsonResponse({ error: 'Missing required push payload fields.' }, 400);
    }
    const requestedIds = [...new Set(userIds.filter((id: unknown) => typeof id === 'string'))] as string[];
    if (requestedIds.length === 0 || requestedIds.length > 100) {
      return jsonResponse({ error: 'Invalid recipient list.' }, 400);
    }

    const route = typeof url === 'string' ? url : '/notifications';
    let category: 'message_alerts' | 'swap_alerts' | null = null;
    let allowedRecipients: string[] = [];

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // A newly registered user can request delivery only for the management
    // notifications created by the database trigger for their own pending profile.
    if (route === '/registration') {
      const { data: profile, error: profileError } = await admin
        .from('profiles')
        .select('id, status')
        .eq('id', user.id)
        .maybeSingle();
      if (profileError || !profile || profile.status !== 'pending') {
        return jsonResponse({ error: 'Only a pending registration can dispatch this alert.' }, 403);
      }
      const { data: registrationAlerts, error: alertError } = await admin
        .from('notifications')
        .select('user_id')
        .eq('type', 'account_approved')
        .eq('dedupe_key', `pending_reg:${user.id}`);
      if (alertError) {
        console.error('send-push: pending registration alert lookup failed', alertError.message);
        return jsonResponse({ error: 'Could not find the management join-request alerts.' }, 500);
      }
      allowedRecipients = [...new Set((registrationAlerts || []).map((row: { user_id: string }) => row.user_id))];
    // A self-test can only send a test notification to the currently signed-in user.
    } else if (route === '/notifications/test') {
      if (requestedIds.some((id) => id !== user.id)) {
        return jsonResponse({ error: 'A push test can only target your own device.' }, 403);
      }
      allowedRecipients = [user.id];
    } else {
      const swapMatch = route.match(/^\/swaps\/([0-9a-f-]{36})$/i);
      const messageMatch = route.match(/^\/messages\/([0-9a-f-]{36})$/i);

      if (swapMatch) {
        const { data: swap, error } = await userClient
          .from('swap_requests')
          .select('requester_id, target_id')
          .eq('id', swapMatch[1])
          .maybeSingle();
        if (error) {
          console.error('send-push: caller swap authorization lookup failed', error.message);
          return jsonResponse({ error: 'Could not verify swap participation.' }, 500);
        }
        if (!swap || ![swap.requester_id, swap.target_id].includes(user.id)) {
          return jsonResponse({ error: 'Only swap participants can send this alert.' }, 403);
        }
        category = 'swap_alerts';
        allowedRecipients = [user.id === swap.requester_id ? swap.target_id : swap.requester_id];
      } else if (messageMatch) {
        const conversationId = messageMatch[1];
        const { data: members, error } = await userClient
          .from('conversation_members')
          .select('user_id')
          .eq('conversation_id', conversationId);
        if (error) {
          console.error('send-push: caller conversation authorization lookup failed', error.message);
          return jsonResponse({ error: 'Could not verify conversation membership.' }, 500);
        }
        const memberIds = (members || []).map((m: { user_id: string }) => m.user_id);
        if (!memberIds.includes(user.id)) {
          return jsonResponse({ error: 'Only conversation members can send this alert.' }, 403);
        }
        category = 'message_alerts';
        allowedRecipients = memberIds.filter((id: string) => id !== user.id);
      } else {
        return jsonResponse({ error: 'Unsupported push notification target.' }, 400);
      }
    }

    const recipientIds = route === '/registration'
      ? allowedRecipients
      : requestedIds.filter((id) => allowedRecipients.includes(id));
    if (recipientIds.length === 0) {
      return jsonResponse({ ok: true, delivered: 0, attempted: 0, cleaned: 0, reason: 'No eligible recipients.' });
    }

    const { data: profiles, error: profileErr } = await admin
      .from('profiles')
      .select('id, notification_preferences')
      .in('id', recipientIds);
    if (profileErr) {
      console.error('send-push: recipient preference lookup failed', profileErr.message);
      return jsonResponse({ error: 'Could not load recipient notification preferences.' }, 500);
    }

    const enabledIds = (profiles || []).filter((profile: {
      id: string;
      notification_preferences?: Record<string, unknown>;
    }) => {
      const prefs = profile.notification_preferences || {};
      const deliveryMode = prefs.delivery_mode;
      const pushSelected = deliveryMode === 'push' || deliveryMode === 'both' ||
        (deliveryMode !== 'banner' && prefs.push_enabled !== false);
      return pushSelected && (!category || prefs[category] !== false);
    }).map((profile: { id: string }) => profile.id);

    if (enabledIds.length === 0) {
      return jsonResponse({ ok: true, delivered: 0, attempted: 0, cleaned: 0, reason: 'Recipients have push disabled.' });
    }

    const { data: subs, error: subErr } = await admin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .in('user_id', enabledIds);
    if (subErr) {
      console.error('send-push: subscription lookup failed', subErr.message);
      return jsonResponse({ error: 'Could not load registered push devices.' }, 500);
    }
    if (!subs || subs.length === 0) {
      return jsonResponse({ ok: true, delivered: 0, attempted: 0, cleaned: 0, reason: 'No registered push subscription for eligible recipients.' });
    }

    const isCall = kind === 'incoming_call';
    const payload = JSON.stringify({
      title: String(title).slice(0, 100),
      body: String(body).slice(0, 240),
      url: route === '/notifications/test' ? '/notifications'
        : route === '/registration' ? '/management/employees?tab=pending' : route,
      tag: tag || 'shiftmatch-update',
      kind: isCall ? 'incoming_call' : 'update',
      callId: typeof input.callId === 'string' ? input.callId : undefined,
    });

    let delivered = 0;
    let cleaned = 0;
    let failed = 0;
    await Promise.all(subs.map(async (sub: {
      id: string; endpoint: string; p256dh: string; auth: string;
    }) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: isCall ? 60 : 300, urgency: 'high' },
        );
        delivered += 1;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        const message = err instanceof Error ? err.message : String(err);
        console.error('send-push: provider delivery failed', { statusCode, message });
        failed += 1;
        if (statusCode === 404 || statusCode === 410) {
          const { error } = await admin.from('push_subscriptions').delete().eq('id', sub.id);
          if (!error) cleaned += 1;
        }
      }
    }));

    return jsonResponse({ ok: failed === 0, delivered, attempted: subs.length, failed, cleaned });
  } catch (err: unknown) {
    console.error('send-push: unexpected failure', err);
    return jsonResponse({ error: 'Push delivery failed. Check the Edge Function logs for details.' }, 500);
  }
});
