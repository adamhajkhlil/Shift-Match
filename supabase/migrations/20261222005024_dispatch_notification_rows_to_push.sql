create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.dispatch_shiftmatch_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  webhook_secret text;
begin
  select decrypted_secret
    into webhook_secret
    from vault.decrypted_secrets
   where name = 'shiftmatch_dispatch_webhook_secret'
   limit 1;

  if webhook_secret is null then
    raise warning 'ShiftMatch notification webhook secret is missing; notification % was not dispatched', new.id;
    return new;
  end if;

  perform net.http_post(
    url := 'https://awqhagiomozwajseaifu.supabase.co/functions/v1/dispatch-notification',
    body := jsonb_build_object(
      'type', tg_op,
      'table', tg_table_name,
      'schema', tg_table_schema,
      'record', to_jsonb(new),
      'old_record', null
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-shiftmatch-webhook-secret', webhook_secret
    ),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;
revoke all on function private.dispatch_shiftmatch_notification() from public, anon, authenticated;

drop trigger if exists shiftmatch_notification_push_insert on public.notifications;
create trigger shiftmatch_notification_push_insert
after insert on public.notifications
for each row
execute function private.dispatch_shiftmatch_notification();