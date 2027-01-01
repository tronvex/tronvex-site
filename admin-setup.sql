-- TRONVEX admin setup: run once in Supabase SQL Editor (project qufhwukquejtkcmnuumu)
create table if not exists public.promo_codes (
  code text primary key, reward numeric(18,6) not null,
  max_uses int not null default 100, used_count int not null default 0,
  expires_at timestamptz, active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  code text not null references public.promo_codes(code),
  amount numeric(18,6) not null,
  created_at timestamptz not null default now(), unique (user_id, code)
);
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  sender text not null check (sender in ('user','support')),
  body text not null, created_at timestamptz not null default now()
);
create table if not exists public.saved_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  label text, network text not null, address text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.admin_audit (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid, action text not null, detail text,
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists bonus_streak int not null default 0;
$$;
create or replace function public.notify(p_user uuid,p_title text,p_body text) returns void
language sql security definer set search_path=public as $$
  insert into public.notifications(user_id,title,body) values(p_user,p_title,p_body)
$$;
revoke all on function public.notify(uuid,text,text) from public,anon,authenticated;

-- ---------- profile creation (VX UID) ----------
create or replace function public.ensure_profile(p_name text default null, p_ref text default null)
create or replace function public.admin_users()
returns setof public.profiles language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.profiles order by uid;
end $$;
grant execute on function public.admin_users() to authenticated;

create or replace function public.admin_adjust(p_uid text,p_amount numeric,p_reason text default null)
returns numeric language plpgsql security definer set search_path=public as $$
declare r public.profiles;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  select * into r from public.profiles
   where upper(uid)=upper(trim(p_uid)) or lower(email)=lower(trim(p_uid)) for update;
  if not found then raise exception 'User not found — check the User ID or email and try again.'; end if;
  if r.balance+p_amount<0 then raise exception 'Balance cannot go below zero.'; end if;
  update public.profiles set balance=balance+p_amount where id=r.id;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(r.id,'adjustment',p_amount,'completed','ADJ-'||upper(substr(md5(random()::text),1,8)));
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),'adjust',r.uid||' '||p_amount::text||' '||coalesce(p_reason,''));
  perform public.notify(r.id,'✅ Balance updated',
    (case when p_amount>=0 then '+' else '' end)||p_amount::text||' USDT has been credited to your balance.');
  return r.balance+p_amount;
end $$;
grant execute on function public.admin_adjust(text,numeric,text) to authenticated;

create or replace function public.admin_freeze(p_uid text,p_frozen boolean,p_reason text default null)
returns boolean language plpgsql security definer set search_path=public as $$
declare r public.profiles;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  select * into r from public.profiles
   where upper(uid)=upper(trim(p_uid)) or lower(email)=lower(trim(p_uid)) for update;
  if not found then raise exception 'User not found — check the User ID or email and try again.'; end if;
  if r.id=auth.uid() then raise exception 'You cannot freeze your own account.'; end if;
  update public.profiles set frozen=p_frozen where id=r.id;
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),case when p_frozen then 'freeze' else 'unfreeze' end,r.uid||' '||coalesce(p_reason,''));
  perform public.notify(r.id,case when p_frozen then '🔒 Account restricted' else '✅ Account active' end,
    case when p_frozen then 'Your account is temporarily restricted. Please contact TRONVEX Support.'
         else 'Your account is active again.' end);
  return true;
end $$;
grant execute on function public.admin_freeze(text,boolean,text) to authenticated;

create or replace function public.admin_withdrawals()
returns setof public.withdrawals language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.withdrawals order by created_at desc limit 200;
end $$;
grant execute on function public.admin_withdrawals() to authenticated;

create or replace function public.admin_complete_withdrawal(p_id uuid,p_txid text)
returns boolean language plpgsql security definer set search_path=public as $$
declare w public.withdrawals;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.withdrawals set status='completed',txid=p_txid,completed_at=now()
   where id=p_id and status='processing' returning * into w;
  if not found then return false; end if;
  update public.transactions set status='completed',txid=p_txid
   where reference='WDR-'||upper(substr(w.id::text,1,8));
  perform public.notify(w.user_id,'✅ Withdrawal Successful',
    w.amount::text||' USDT has been sent to your wallet.');
  return true;
end $$;
grant execute on function public.admin_complete_withdrawal(uuid,text) to authenticated;

create or replace function public.admin_cancel_withdrawal(p_id uuid,p_reason text)
returns boolean language plpgsql security definer set search_path=public as $$
declare w public.withdrawals;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.withdrawals set status='cancelled',reason=p_reason
   where id=p_id and status='processing' returning * into w;
  if not found then return false; end if;
  update public.profiles set balance=balance+w.amount where id=w.user_id;
  update public.transactions set status='cancelled'
   where reference='WDR-'||upper(substr(w.id::text,1,8));
  perform public.notify(w.user_id,'Withdrawal cancelled',
    w.amount::text||' USDT was refunded. '||coalesce(p_reason,''));
  return true;
end $$;
grant execute on function public.admin_cancel_withdrawal(uuid,text) to authenticated;

create or replace function public.admin_deposits()
returns setof public.deposit_orders language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.deposit_orders order by created_at desc limit 200;
end $$;
grant execute on function public.admin_deposits() to authenticated;

-- manual credit for wrong-amount / late deposit (verify funds arrived first!)
create or replace function public.admin_manual_credit(p_order uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.deposit_orders set status='pending',expires_at=now()+interval '19 minutes'
   where id=p_order and status in ('expired','needs_review');
  return public.credit_deposit(p_order,'MANUAL-'||upper(substr(md5(random()::text),1,10)));
end $$;
grant execute on function public.admin_manual_credit(uuid) to authenticated;

create or replace function public.admin_tickets()
returns setof public.support_tickets language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.support_tickets order by created_at desc limit 200;
end $$;
grant execute on function public.admin_tickets() to authenticated;

create or replace function public.admin_create_promo(p_code text,p_reward numeric,p_max int,p_expires timestamptz)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  insert into public.promo_codes(code,reward,max_uses,expires_at)
  values(upper(trim(p_code)),p_reward,p_max,p_expires)
  on conflict (code) do update set reward=excluded.reward,max_uses=excluded.max_uses,
    expires_at=excluded.expires_at,active=true;
  return true;
end $$;
grant execute on function public.admin_create_promo(text,numeric,int,timestamptz) to authenticated;

create or replace function public.admin_announce(p_title text,p_body text)
returns int language plpgsql security definer set search_path=public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  insert into public.notifications(user_id,title,body)
  select id,p_title,p_body from public.profiles;
  get diagnostics n=row_count; return n;
end $$;
grant execute on function public.admin_announce(text,text) to authenticated;

-- ---------- RLS ----------
alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;
alter table public.admin_audit enable row level security;
