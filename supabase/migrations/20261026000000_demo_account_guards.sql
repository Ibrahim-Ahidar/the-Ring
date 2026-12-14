-- Issue #260: demo accounts (auth.users.raw_app_meta_data.demo = true, set only by the
-- service-role seed script, see scripts/seed-demo.mjs) are shared logins. They must not
-- lose their credentials or be deleted by a visitor.

create or replace function public.trg_auth_users_protect_demo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(old.raw_app_meta_data->>'demo', '') = 'true'
     and (
       new.encrypted_password is distinct from old.encrypted_password
       or new.email is distinct from old.email
       or new.email_change is distinct from old.email_change
     )
  then
    raise exception 'identity.demo_account' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists auth_users_protect_demo_trg on auth.users;

create trigger auth_users_protect_demo_trg
before update on auth.users
for each row
execute function public.trg_auth_users_protect_demo();

revoke all on function public.trg_auth_users_protect_demo() from public, anon, authenticated;

create or replace function public.identity_delete_account(p_username_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and coalesce(u.raw_app_meta_data->>'demo', '') = 'true'
  ) then
    raise exception 'identity.demo_account' using errcode = 'P0001';
  end if;
  perform identity_private.assert_aal2();
  perform identity_private.identity_delete_account(p_username_confirm);
end;
$$;
