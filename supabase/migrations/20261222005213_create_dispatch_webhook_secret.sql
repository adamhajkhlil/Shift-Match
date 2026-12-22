do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'shiftmatch_dispatch_webhook_secret'
  ) then
    perform vault.create_secret(
      gen_random_uuid()::text || gen_random_uuid()::text,
      'shiftmatch_dispatch_webhook_secret',
      'Authenticates the internal notifications-to-Edge-Function database webhook'
    );
  end if;
end
$$;