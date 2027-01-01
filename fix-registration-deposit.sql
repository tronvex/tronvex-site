-- TRONVEX registration + automatic deposit integrity.
-- Run once in Supabase SQL Editor. Idempotent.
-- * One account per email (Supabase Auth unique + profiles unique index)
-- * Unique VX UID / referral code, race-safe profile creation
-- * Deposit: unique exact amount per network among pending orders, so
--   10 users ordering the same base amount at once are distinguished by
--   their unique suffix; atomic credit once per TxID.

create unique index if not exists profiles_email_unique
  on public.profiles (lower(email)) where email <> '';
create unique index if not exists profiles_uid_unique
  on public.profiles (uid);
create unique index if not exists profiles_referral_code_unique
  on public.profiles (referral_code) where referral_code is not null;

create unique index if not exists deposit_orders_pending_exact_unique
  on public.deposit_orders (network, exact_amount)
  where status = 'pending';
create unique index if not exists deposit_orders_txid_unique
  on public.deposit_orders (tx_id) where tx_id is not null;
create unique index if not exists transactions_deposit_txid_unique
  on public.transactions (txid)
  where type = 'deposit' and txid is not null;

-- Race-safe profile creation (simultaneous sign-ups get distinct UIDs).
create or replace function public.ensure_profile(p_name text default null, p_ref text default null)
returns public.profiles language plpgsql security definer set search_path=public as $$
declare v public.profiles; v_next int; v_email text;
begin
  select * into v from public.profiles where id=auth.uid();
  if found then return v; end if;
  perform pg_advisory_xact_lock(hashtext('tronvex-ensure-profile'));
  select * into v from public.profiles where id=auth.uid();
  if found then return v; end if;
  select email into v_email from auth.users where id=auth.uid();
  select coalesce(max(substring(uid from 3)::int),100000)+1 into v_next
    from public.profiles where uid ~ '^VX[0-9]+$';
  insert into public.profiles(id,uid,email,name,referral_code,referred_by)
  values(auth.uid(),'VX'||v_next,lower(coalesce(v_email,'')),p_name,
         'VX'||v_next||upper(substr(md5(random()::text),1,4)),
         nullif(upper(trim(coalesce(p_ref,''))),''))
  on conflict (id) do nothing
  returning * into v;
  if v.id is null then
    select * into v from public.profiles where id=auth.uid();
  end if;
  return v;
end $$;
grant execute on function public.ensure_profile(text,text) to authenticated;
