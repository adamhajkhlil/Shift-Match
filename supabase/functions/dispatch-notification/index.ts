import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import webpush from 'npm:web-push@3.6.7';

type NotificationRow = {
  id: string;
  user_id: string;
  type: string;
  title: string | null;
  body: string | null;
  action_url: string | null;
};

type WebhookPayload = {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  schema: string;
  record: NotificationRow;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getFcmAccessToken(serviceAccount: Record<string, string>): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = `${header}.${claims}`;
  const pem = serviceAccount.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const binary = atob(pem);
  const keyBytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(unsigned),
  ));
  const assertion = `${unsigned}.${base64Url(signature)}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error(`Google OAuth failed: ${JSON.stringify(data)}`);
  return data.access_token as string;
}

function categoryFor(type: string): string | null {
  if (type === 'great_match' || type === 'good_match') return 'match_alerts';
  if (type === 'private_message' || type === 'group_message') return 'message_alerts';
  if (type.startsWith('swap_')) return 'swap_alerts';
  if (type === 'announcement') return 'announcement_alerts';
  if (type === 'feed_post') return 'feed_alerts';
  if (type === 'reaction' || type === 'feed_reaction') return 'reaction_alerts';
  if (type === 'incoming_call') return 'call_alerts';
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) return jsonResponse({ error: 'Supabase server configuration is incomplete.' }, 500);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const webhookSecret = req.headers.get('x-shiftmatch-webhook-secret') || '';
    const { data: authorized, error: authError } = await admin.rpc('verify_shiftmatch_dispatch_secret', {
      p_secret: webhookSecret,
    });
    if (authError || authorized !== true) return jsonResponse({ error: 'Unauthorized notification webhook.' }, 401);

    const payload = await req.json() as WebhookPayload;
    if (payload.schema !== 'public' || payload.table !== 'notifications' || payload.type !== 'INSERT' || !payload.record?.user_id) {
      return jsonResponse({ ok: true, skipped: true, reason: 'Not a notifications INSERT event.' });
    }

    const row = payload.record;
    // Messages are dispatched by the authenticated message sender path; skipping here avoids duplicate alerts.
    if (row.type === 'private_message' || row.type === 'group_message') {
      return jsonResponse({ ok: true, skipped: true, reason: 'Message push is dispatched by send-push.' });
    }

    const [{ data: profile, error: profileError }, { data: devices, error: deviceError }] = await Promise.all([
      admin.from('profiles').select('notification_preferences').eq('id', row.user_id).maybeSingle(),
      admin.from('device_push_tokens').select('id, token').eq('user_id', row.user_id),
    ]);
    if (profileError) throw profileError;
    if (deviceError) throw deviceError;

    const prefs = profile?.notification_preferences || {};
    const deliveryMode = prefs.delivery_mode || (prefs.push_enabled ? 'both' : 'banner');
    const category = categoryFor(row.type);
    if ((deliveryMode !== 'push' && deliveryMode !== 'both') || (category && prefs[category] === false)) {
      return jsonResponse({ ok: true, skipped: true, reason: 'Recipient preferences disable push.' });
    }

    const title = String(row.title || 'ShiftMatch alert').slice(0, 100);
    const body = String(row.body || 'You have a new update.').slice(0, 240);
    const url = typeof row.action_url === 'string' && row.action_url.startsWith('/') ? row.action_url : '/notifications';
    const tag = `shiftmatch-${row.id}`;
    const selectedSound = prefs.notification_sound;
    const normalChannel = selectedSound === 'chime' ? 'shiftmatch_alerts_chime' : selectedSound === 'soft' ? 'shiftmatch_alerts_soft' : 'shiftmatch_alerts';
    const { data: serviceAccountRaw, error: fcmSecretError } = await admin.rpc('get_shiftmatch_fcm_service_account');
    if (fcmSecretError) throw fcmSecretError;
    let delivered = 0;
    let failed = 0;
    let cleaned = 0;

    if (devices?.length && serviceAccountRaw) {
      const serviceAccount = JSON.parse(serviceAccountRaw) as Record<string, string>;
      if (serviceAccount.project_id !== 'shiftmatch-android-push') throw new Error('Unexpected Firebase project in FCM service account.');
      const accessToken = await getFcmAccessToken(serviceAccount);
      const isCall = row.type === 'incoming_call';
      await Promise.all(devices.map(async (device: { id: string; token: string }) => {
        const response = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: device.token,
              notification: { title, body },
              data: { url, kind: isCall ? 'incoming_call' : 'update', tag, notificationId: row.id },
              android: {
                priority: 'HIGH',
                notification: {
                  channel_id: isCall ? 'shiftmatch_urgent' : normalChannel,
                  visibility: 'PUBLIC',
                  tag,
                  notification_priority: isCall ? 'PRIORITY_MAX' : 'PRIORITY_HIGH',
                },
              },
            },
          }),
        });
        if (response.ok) {
          delivered += 1;
          return;
        }
        const errorBody = await response.text();
        console.error('dispatch-notification: FCM failed', { status: response.status, errorBody });
        failed += 1;
        if (response.status === 404 || errorBody.includes('UNREGISTERED')) {
          const { error } = await admin.from('device_push_tokens').delete().eq('id', device.id);
          if (!error) cleaned += 1;
        }
      }));
    }

    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') || Deno.env.get('VITE_VAPID_PUBLIC_KEY');
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    // When a native FCM device is registered, don't also send to a legacy browser
    // subscription for the same account; that produces duplicate notifications.
    if (vapidPublic && vapidPrivate && !(devices || []).length) {
      webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@shiftmatch.local', vapidPublic, vapidPrivate);
      const { data: subs, error: subError } = await admin
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('user_id', row.user_id);
      if (subError) throw subError;
      await Promise.all((subs || []).map(async (sub: { id: string; endpoint: string; p256dh: string; auth: string }) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({ title, body, url, tag, kind: 'update' }),
            { TTL: 300, urgency: 'high' },
          );
          delivered += 1;
        } catch (error) {
          const statusCode = (error as { statusCode?: number })?.statusCode;
          failed += 1;
          if (statusCode === 404 || statusCode === 410) {
            const { error: deleteError } = await admin.from('push_subscriptions').delete().eq('id', sub.id);
            if (!deleteError) cleaned += 1;
          }
        }
      }));
    }

    return jsonResponse({
      ok: failed === 0,
      delivered,
      attempted: (devices || []).length,
      failed,
      cleaned,
      reason: !serviceAccountRaw && !vapidPublic ? 'No push provider secrets are configured.' : undefined,
    });
  } catch (error) {
    console.error('dispatch-notification failed', error);
    return jsonResponse({ error: 'Notification dispatch failed.' }, 500);
  }
});
