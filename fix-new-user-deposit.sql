-- TRONVEX new-user deposit fix. Run once in Supabase SQL Editor.
-- Backfills a profile for every auth user missing one, and installs
-- race-safe ensure_profile so deposit orders never hit the FK error.
create or replace function public.ensure_profile(p_name text default null, p_ref text default null)
returns public.profiles language plpgsql security definer set search_path=public as $$
declare v public.profiles; v_next int; v_email text; v_meta jsonb;
begin
  select * into v from public.profiles where id=auth.uid();
  if found then return v; end if;
  perform pg_advisory_xact_lock(hashtext('tronvex-ensure-profile'));
  select * into v from public.profiles where id=auth.uid();
  if found then return v; end if;
  select email, raw_user_meta_data into v_email, v_meta from auth.users where id=auth.uid();
  select coalesce(max(substring(uid from 3)::int),100000)+1 into v_next
    from public.profiles where uid ~ '^VX[0-9]+$';
  insert into public.profiles(id,uid,email,name,referral_code,referred_by)
  values(auth.uid(),'VX'||v_next,lower(coalesce(v_email,'')),
         coalesce(nullif(trim(coalesce(p_name,'')),''), v_meta->>'name', split_part(coalesce(v_email,''),'@',1)),
         'VX'||v_next||upper(substr(md5(random()::text),1,4)),
         nullif(upper(trim(coalesce(p_ref, v_meta->>'referral_code',''))),''))
  on conflict (id) do nothing
  returning * into v;
  if v.id is null then select * into v from public.profiles where id=auth.uid(); end if;
  return v;
end $$;
grant execute on function public.ensure_profile(text,text) to authenticated;

-- Backfill: every registered user without a profile gets one now.
do $$
declare u record; v_next int;
begin
  perform pg_advisory_xact_lock(hashtext('tronvex-ensure-profile'));
  for u in
    select au.id, au.email, au.raw_user_meta_data as meta
    from auth.users au
    left join public.profiles p on p.id = au.id
    where p.id is null
    order by au.created_at
  loop
    select coalesce(max(substring(uid from 3)::int),100000)+1 into v_next
      from public.profiles where uid ~ '^VX[0-9]+$';
    insert into public.profiles(id,uid,email,name,referral_code,referred_by)
    values(u.id,'VX'||v_next,lower(coalesce(u.email,'')),
           coalesce(u.meta->>'name', split_part(coalesce(u.email,''),'@',1)),
           'VX'||v_next||upper(substr(md5(random()::text),1,4)),
           nullif(upper(trim(coalesce(u.meta->>'referral_code',''))),''))
    on conflict (id) do nothing;
  end loop;
end $$;
