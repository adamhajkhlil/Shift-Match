create or replace function public.verify_shiftmatch_dispatch_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'shiftmatch_dispatch_webhook_secret'
      and decrypted_secret = p_secret
  );
$$;
revoke all on function public.verify_shiftmatch_dispatch_secret(text) from public, anon, authenticated;
grant execute on function public.verify_shiftmatch_dispatch_secret(text) to service_role;

create or replace function public.get_shiftmatch_fcm_service_account()
returns text
language sql
security definer
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'shiftmatch_fcm_service_account'
  limit 1;
$$;
revoke all on function public.get_shiftmatch_fcm_service_account() from public, anon, authenticated;
grant execute on function public.get_shiftmatch_fcm_service_account() to service_role;