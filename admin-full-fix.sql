-- ============================================================
-- TRONVEX ADMIN FULL FIX — run ONCE in Supabase Dashboard >
-- SQL Editor (project qufhwukquejtkcmnuumu). Idempotent and
-- non-destructive: safe to re-run. Makes EVERY Admin action
-- work on tronvex.site: Overview, Users, Deposits manual
-- credit, Withdrawals accept/cancel, Issues, Support reply,
-- Announce, Resets, Addresses, Audit, Freeze, Adjust,
-- Settings (min deposit, bonus, referral, plans, withdrawal
-- limits, network on/off, maintenance), Promo create/edit.
-- ============================================================

-- ============================================================
-- TRONVEX standalone wallet (tronvex.site/wallet) — ONE-TIME SETUP
-- Run this whole file once in Supabase Dashboard > SQL Editor
-- (project qufhwukquejtkcmnuumu). Safe to re-run.
-- Adds: profile auto-creation (VX UID), withdrawals, transfers,
-- invest, daily bonus, promo, support messages, saved addresses,
-- admin adjust/freeze/users, referral reward on first deposit.
-- ============================================================
create extension if not exists pgcrypto;

-- ---------- extra tables ----------
create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  amount numeric(18,6) not null check (amount >= 5),
  network text not null check (network in ('TRC20','BEP20','ERC20')),
  address text not null,
  status text not null default 'processing' check (status in ('processing','completed','cancelled')),
  txid text, reason text,
  created_at timestamptz not null default now(), completed_at timestamptz
);
create table if not exists public.bonus_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  day int not null, amount numeric(18,6) not null,
  claim_date date not null default current_date,
  created_at timestamptz not null default now(),
  unique (user_id, claim_date)
);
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
alter table public.profiles add column if not exists last_bonus_date date;
alter table public.profiles add column if not exists first_deposit_at timestamptz;
alter table public.profiles add column if not exists referral_paid boolean not null default false;

insert into public.app_settings(key,value) values
 ('min_deposit','5'),('min_withdrawal','5'),('daily_withdrawal_max','1000'),
 ('referral_reward','3'),
 ('bonus_amounts','[0.05,0.10,0.15,0.20,0.30,0.40,1.00]'),
 ('networks','{"TRC20":{"deposit":true,"withdraw":true},"BEP20":{"deposit":true,"withdraw":true},"ERC20":{"deposit":true,"withdraw":true}}')
on conflict (key) do nothing;

-- ---------- helpers ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path=public as $$
  select coalesce((select is_admin or uid='VX100001' from public.profiles where id=auth.uid()),false)
$$;
create or replace function public.notify(p_user uuid,p_title text,p_body text) returns void
language sql security definer set search_path=public as $$
  insert into public.notifications(user_id,title,body) values(p_user,p_title,p_body)
$$;
revoke all on function public.notify(uuid,text,text) from public,anon,authenticated;

-- ---------- profile creation (VX UID) ----------
create or replace function public.ensure_profile(p_name text default null, p_ref text default null)
returns public.profiles language plpgsql security definer set search_path=public as $$
declare v public.profiles; v_next int; v_email text;
begin
  select * into v from public.profiles where id=auth.uid();
  if found then return v; end if;
  select email into v_email from auth.users where id=auth.uid();
  select coalesce(max(substring(uid from 3)::int),100000)+1 into v_next
    from public.profiles where uid ~ '^VX[0-9]+$';
  insert into public.profiles(id,uid,email,name,referral_code,referred_by)
  values(auth.uid(),'VX'||v_next,coalesce(v_email,''),p_name,
         'VX'||v_next||upper(substr(md5(random()::text),1,4)),
         nullif(upper(trim(coalesce(p_ref,''))),''))
  returning * into v;
  return v;
end $$;
grant execute on function public.ensure_profile(text,text) to authenticated;

-- ---------- deposit credit: unlock promo + referral reward ----------
create or replace function public.credit_deposit(p_order uuid, p_tx text)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_order public.deposit_orders%rowtype; v_prof public.profiles; v_ref public.profiles; v_reward numeric;
begin
  update public.deposit_orders set status='completed',tx_id=p_tx,completed_at=now()
   where id=p_order and status='pending' returning * into v_order;
  if not found then return false; end if;
  select * into v_prof from public.profiles where id=v_order.user_id for update;
  update public.profiles set balance=balance+v_order.exact_amount,
    first_deposit_at=coalesce(first_deposit_at, case when v_order.exact_amount>=5 then now() end)
   where id=v_order.user_id;
  insert into public.transactions(user_id,type,amount,network,status,txid,reference)
  values(v_order.user_id,'deposit',v_order.exact_amount,v_order.network,'completed',p_tx,
         'DEP-'||upper(substr(v_order.id::text,1,8)));
  perform public.notify(v_order.user_id,'✅ Successful deposit',
    '+'||v_order.exact_amount::text||' USDT has been credited to your balance.');
  -- first qualifying deposit: unlock promo_locked into balance + pay referrer once
  if v_prof.first_deposit_at is null and v_order.exact_amount>=5 then
    if v_prof.promo_locked>0 then
      update public.profiles set balance=balance+promo_locked,promo_locked=0 where id=v_prof.id;
    end if;
    if v_prof.referred_by is not null and not v_prof.referral_paid then
      select * into v_ref from public.profiles
       where referral_code=v_prof.referred_by or uid=v_prof.referred_by limit 1;
      if found and v_ref.id<>v_prof.id then
        select coalesce((value#>>'{}')::numeric,3) into v_reward
          from public.app_settings where key='referral_reward';
        update public.profiles set promo_locked=promo_locked+coalesce(v_reward,3) where id=v_ref.id;
        update public.profiles set referral_paid=true where id=v_prof.id;
        insert into public.transactions(user_id,type,amount,status,reference)
        values(v_ref.id,'referral',coalesce(v_reward,3),'completed','REF-'||upper(substr(md5(random()::text),1,8)));
        perform public.notify(v_ref.id,'🎁 Referral reward',
          '+'||coalesce(v_reward,3)::text||' USDT referral reward credited.');
      end if;
    end if;
  end if;
  return true;
end $$;
revoke all on function public.credit_deposit(uuid,text) from public,anon,authenticated;

-- ---------- available balance (locks) ----------
create or replace function public.available_balance(p_user uuid) returns numeric
language sql stable security definer set search_path=public as $$
  select greatest(0, coalesce((select balance from public.profiles where id=p_user),0)
    - coalesce((select sum(amount) from public.investments
                 where user_id=p_user and status='active'),0))
$$;

-- ---------- withdrawal request (manual payout by owner) ----------
create or replace function public.request_withdrawal(p_amount numeric,p_network text,p_address text)
returns public.withdrawals language plpgsql security definer set search_path=public as $$
declare v public.profiles; w public.withdrawals; v_today numeric;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if not found then raise exception 'Please log in to continue.'; end if;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  if p_amount < 5 then raise exception '⚠️ Minimum withdrawal: 5.00 USDT'; end if;
  if public.available_balance(v.id) < p_amount then
    if v.promo_locked>0 and v.first_deposit_at is null then
      raise exception '🎁 Bonus locked — Bonus and referral rewards become withdrawable after your first successful deposit of at least 5 USDT.';
    end if;
    raise exception 'Insufficient available balance.';
  end if;
  select coalesce(sum(amount),0) into v_today from public.withdrawals
   where user_id=v.id and created_at>=current_date and status<>'cancelled';
  if v_today+p_amount > 1000 then raise exception 'Daily withdrawal limit: 1,000.00 USDT'; end if;
  update public.profiles set balance=balance-p_amount where id=v.id;
  insert into public.withdrawals(user_id,amount,network,address)
  values(v.id,p_amount,p_network,trim(p_address)) returning * into w;
  insert into public.transactions(user_id,type,amount,network,status,address,reference)
  values(v.id,'withdrawal',-p_amount,p_network,'processing',trim(p_address),
         'WDR-'||upper(substr(w.id::text,1,8)));
  perform public.notify(v.id,'⏳ Withdrawal Processing',
    p_amount::text||' USDT withdrawal is being processed.');
  return w;
end $$;
grant execute on function public.request_withdrawal(numeric,text,text) to authenticated;

-- ---------- internal transfer by UID ----------
create or replace function public.lookup_uid(p_uid text)
returns table(uid text, masked_name text) language sql stable security definer set search_path=public as $$
  select uid, left(coalesce(name,'User'),1)||'***' from public.profiles
   where upper(uid)=upper(trim(p_uid))
$$;
grant execute on function public.lookup_uid(text) to authenticated;

create or replace function public.transfer_by_uid(p_uid text,p_amount numeric)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.profiles; r public.profiles;
begin
  if p_amount < 1 then raise exception 'Minimum transfer: 1 USDT'; end if;
  select * into v from public.profiles where id=auth.uid() for update;
  select * into r from public.profiles where upper(uid)=upper(trim(p_uid)) for update;
  if not found or r.id=v.id then raise exception 'User not found — check the User ID and try again.'; end if;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  if public.available_balance(v.id) < p_amount then raise exception 'Insufficient available balance.'; end if;
  update public.profiles set balance=balance-p_amount where id=v.id;
  update public.profiles set balance=balance+p_amount where id=r.id;
  insert into public.transactions(user_id,type,amount,status,reference) values
   (v.id,'transfer_out',-p_amount,'completed','TRF-'||upper(substr(md5(random()::text),1,8))),
   (r.id,'transfer_in', p_amount,'completed','TRF-'||upper(substr(md5(random()::text),1,8)));
  perform public.notify(v.id,'✅ Transfer sent',p_amount::text||' USDT sent to '||r.uid||'.');
  perform public.notify(r.id,'✅ Transfer received','+'||p_amount::text||' USDT received from '||v.uid||'.');
  return true;
end $$;
grant execute on function public.transfer_by_uid(text,numeric) to authenticated;

-- ---------- invest (7-day plans) ----------
alter table public.investments add column if not exists claimed_profit numeric(18,6) not null default 0;
alter table public.investments add column if not exists last_profit_claim_at timestamptz;
create or replace function public.invest(p_plan text,p_amount numeric)
returns public.investments language plpgsql security definer set search_path=public as $$
declare v public.profiles; inv public.investments; v_pct numeric; v_min numeric; v_max numeric;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  select case p_plan when 'Starter' then 4 when 'Growth' then 6 when 'Pro' then 8 when 'Elite' then 12 end,
         case p_plan when 'Starter' then 5 when 'Growth' then 150 when 'Pro' then 500 when 'Elite' then 1500 end,
         case p_plan when 'Starter' then 150 when 'Growth' then 500 when 'Pro' then 1500 when 'Elite' then 5000 end
    into v_pct,v_min,v_max;
  if v_pct is null or p_amount<v_min or p_amount>v_max then
    raise exception 'Amount is outside this plan range.'; end if;
  if public.available_balance(v.id) < p_amount then raise exception 'Insufficient available balance.'; end if;
  insert into public.investments(user_id,plan,amount,percent,matures_at)
  values(v.id,p_plan,p_amount,v_pct,now()+interval '7 days') returning * into inv;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(v.id,'investment',-p_amount,'completed','INV-'||upper(substr(inv.id::text,1,8)));
  perform public.notify(v.id,'📈 Investment started',
    p_amount::text||' USDT in '||p_plan||' plan for 7 days.');
  return inv;
end $$;
grant execute on function public.invest(text,numeric) to authenticated;

-- mature investments: principal + profit back to balance (callable, idempotent)
create or replace function public.settle_investments() returns int
language plpgsql security definer set search_path=public as $$
declare inv public.investments; n int:=0; v_pay numeric;
begin
  for inv in select * from public.investments
              where user_id=auth.uid() and status='active' and matures_at<=now() for update loop
    v_pay := inv.amount + inv.amount*inv.percent/100;
    update public.investments set status='completed' where id=inv.id;
    update public.profiles set balance=balance+(inv.amount*inv.percent/100)-coalesce(inv.claimed_profit,0) where id=inv.user_id;
    insert into public.transactions(user_id,type,amount,status,reference)
    values(inv.user_id,'investment_payout',v_pay,'completed','INV-'||upper(substr(inv.id::text,1,8)));
    perform public.notify(inv.user_id,'✅ Investment completed',
      '+'||v_pay::text||' USDT credited to your balance.');
    n:=n+1;
  end loop; return n;
end $$;
grant execute on function public.settle_investments() to authenticated;

-- daily profit claim: accrued full days only, principal stays locked to maturity
create or replace function public.claim_investment_profit(p_id uuid) returns numeric
language plpgsql security definer set search_path=public as $$
declare inv public.investments; v_days int; v_accrued numeric; v_claim numeric;
begin
  select * into inv from public.investments
   where id=p_id and user_id=auth.uid() and status='active' for update;
  if not found then raise exception 'Investment not found or already completed.'; end if;
  v_days := least(7, greatest(0, floor(extract(epoch from (now()-inv.created_at))/86400)::int));
  v_accrued := inv.amount*inv.percent/100*v_days/7;
  v_claim := v_accrued - coalesce(inv.claimed_profit,0);
  if v_claim < 0.000001 then
    raise exception 'No daily profit to claim yet. Profit accrues every 24 hours.';
  end if;
  update public.investments set claimed_profit=coalesce(claimed_profit,0)+v_claim,
    last_profit_claim_at=now() where id=inv.id;
  update public.profiles set balance=balance+v_claim where id=inv.user_id;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(inv.user_id,'investment_profit',v_claim,'completed','INV-'||upper(substr(inv.id::text,1,8)));
  perform public.notify(inv.user_id,'✅ Daily profit claimed',
    '+'||v_claim::text||' USDT daily profit credited to your balance.');
  return v_claim;
end $$;
grant execute on function public.claim_investment_profit(uuid) to authenticated;

-- ---------- daily bonus ----------
create or replace function public.claim_bonus() returns numeric
language plpgsql security definer set search_path=public as $$
declare v public.profiles; v_day int; v_amt numeric; v_amounts jsonb;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  if v.last_bonus_date=current_date then raise exception 'Daily bonus already claimed today.'; end if;
  v_day := case when v.last_bonus_date=current_date-1 then (v.bonus_streak % 7)+1 else 1 end;
  select value into v_amounts from public.app_settings where key='bonus_amounts';
  v_amt := coalesce((v_amounts->>(v_day-1))::numeric,0.05);
  insert into public.bonus_claims(user_id,day,amount) values(v.id,v_day,v_amt);
  update public.profiles set bonus_streak=v_day,last_bonus_date=current_date,
    promo_locked=promo_locked+case when first_deposit_at is null then v_amt else 0 end,
    balance=balance+case when first_deposit_at is null then 0 else v_amt end
   where id=v.id;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(v.id,'bonus',v_amt,'completed','BON-'||upper(substr(md5(random()::text),1,8)));
  perform public.notify(v.id,'🎁 Daily bonus','+'||v_amt::text||' USDT daily bonus credited.');
  return v_amt;
end $$;
grant execute on function public.claim_bonus() to authenticated;

-- ---------- promo ----------
create or replace function public.redeem_promo(p_code text) returns numeric
language plpgsql security definer set search_path=public as $$
declare v public.profiles; c public.promo_codes;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  select * into c from public.promo_codes where upper(code)=upper(trim(p_code)) for update;
  if not found or not c.active or (c.expires_at is not null and c.expires_at<now())
     or c.used_count>=c.max_uses then raise exception '🎟️ Invalid promo code'; end if;
  insert into public.promo_redemptions(user_id,code,amount) values(v.id,c.code,c.reward);
  update public.promo_codes set used_count=used_count+1 where code=c.code;
  update public.profiles set
    promo_locked=promo_locked+case when first_deposit_at is null then c.reward else 0 end,
    balance=balance+case when first_deposit_at is null then 0 else c.reward end
   where id=v.id;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(v.id,'promo',c.reward,'completed','PRM-'||upper(substr(md5(random()::text),1,8)));
  perform public.notify(v.id,'🎟️ Promo redeemed','+'||c.reward::text||' USDT credited.');
  return c.reward;
exception when unique_violation then raise exception '🎟️ Promo code already redeemed';
end $$;
grant execute on function public.redeem_promo(text) to authenticated;

-- ---------- support ----------
create or replace function public.create_ticket(p_category text,p_subject text,p_body text)
returns public.support_tickets language plpgsql security definer set search_path=public as $$
declare t public.support_tickets;
begin
  insert into public.support_tickets(user_id,reference,category,subject)
  values(auth.uid(),'SUP-'||lpad((select count(*)+1 from public.support_tickets)::text,4,'0'),
         p_category,p_subject) returning * into t;
  insert into public.support_messages(ticket_id,sender,body) values(t.id,'user',p_body);
  return t;
end $$;
grant execute on function public.create_ticket(text,text,text) to authenticated;

create or replace function public.reply_ticket(p_ticket uuid,p_body text) returns boolean
language plpgsql security definer set search_path=public as $$
declare t public.support_tickets;
begin
  select * into t from public.support_tickets where id=p_ticket;
  if not found then raise exception 'Ticket not found.'; end if;
  if public.is_admin() then
    insert into public.support_messages(ticket_id,sender,body) values(p_ticket,'support',p_body);
    update public.support_tickets set status='closed' where id=p_ticket;
    perform public.notify(t.user_id,'🎫 TRONVEX Support replied',
      'Ticket '||coalesce(t.reference,'')||' has a reply.');
  elsif t.user_id=auth.uid() then
    insert into public.support_messages(ticket_id,sender,body) values(p_ticket,'user',p_body);
    update public.support_tickets set status='open' where id=p_ticket;
  else raise exception 'Ticket not found.'; end if;
  return true;
end $$;
grant execute on function public.reply_ticket(uuid,text) to authenticated;

-- ---------- admin ----------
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
alter table public.withdrawals enable row level security;
alter table public.bonus_claims enable row level security;
alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;
alter table public.support_messages enable row level security;
alter table public.saved_addresses enable row level security;
alter table public.admin_audit enable row level security;

drop policy if exists "withdrawals read own" on public.withdrawals;
create policy "withdrawals read own" on public.withdrawals
  for select to authenticated using (auth.uid()=user_id);
drop policy if exists "bonus read own" on public.bonus_claims;
create policy "bonus read own" on public.bonus_claims
  for select to authenticated using (auth.uid()=user_id);
drop policy if exists "promo redemptions read own" on public.promo_redemptions;
create policy "promo redemptions read own" on public.promo_redemptions
  for select to authenticated using (auth.uid()=user_id);
drop policy if exists "saved addr own" on public.saved_addresses;
create policy "saved addr own" on public.saved_addresses
  for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
drop policy if exists "support messages read" on public.support_messages;
create policy "support messages read" on public.support_messages
  for select to authenticated using (
    public.is_admin() or exists(select 1 from public.support_tickets t
      where t.id=ticket_id and t.user_id=auth.uid()));
drop policy if exists "settings read" on public.app_settings;
create policy "settings read" on public.app_settings
  for select to authenticated using (true);
-- profiles: allow updating own name only is enforced in app; no update policy = safer.
-- deposit_orders: allow owner to cancel own pending order
drop policy if exists "deposit_orders cancel own" on public.deposit_orders;
create policy "deposit_orders cancel own" on public.deposit_orders
  for update to authenticated using (auth.uid()=user_id and status='pending')
  with check (auth.uid()=user_id and status in ('pending','expired'));

-- TRONVEX admin deposit addresses on tronvex.site — run once in
-- Supabase Dashboard > SQL Editor (project qufhwukquejtkcmnuumu).
-- Lets the admin save deposit addresses from Admin > Addresses on
-- the domain, and seeds the official Bybit addresses.
create or replace function public.admin_set_setting(p_key text, p_value text)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  insert into public.app_settings(key,value) values(p_key,p_value)
  on conflict (key) do update set value=excluded.value;
  return true;
end $$;
grant execute on function public.admin_set_setting(text,text) to authenticated;

insert into public.app_settings(key,value) values
  ('deposit_address_TRC20','TLPVBmQnS6VTV7MwzLzYy7EjUKqsKob7hs'),
  ('deposit_address_BEP20','0xe4484af8794b0fe2eccf433f7da7ac81935fc4a0'),
  ('deposit_address_ERC20','0xe4484af8794b0fe2eccf433f7da7ac81935fc4a0')
on conflict (key) do nothing;

-- ============================================================
-- ADMIN FULL FIX extras: Settings, maintenance, networks,
-- promo edit, ticket status, resets, audit — tronvex.site
-- ============================================================
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists balance numeric(18,6) not null default 0;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
update public.profiles p set email = u.email
from auth.users u where u.id = p.id and (p.email is null or p.email = '');

insert into public.app_settings(key,value) values
  ('maintenance','false'),
  ('plans','[{"id":"starter","pct":4,"min":5,"max":150},{"id":"growth","pct":6,"min":150,"max":500},{"id":"pro","pct":8,"min":500,"max":1500},{"id":"elite","pct":12,"min":1500,"max":5000}]')
on conflict (key) do nothing;

-- Settings save (min deposit, bonus, referral, plans, limits,
-- network on/off, maintenance, deposit addresses) — admin only.
create or replace function public.admin_set_setting(p_key text, p_value text)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  insert into public.app_settings(key,value) values(p_key,p_value)
  on conflict (key) do update set value=excluded.value;
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),
    case when p_key='maintenance' and p_value='true' then 'maintenance_on'
         when p_key='maintenance' then 'maintenance_off'
         when p_key='networks' then 'network'
         else 'settings' end,
    p_key||' = '||left(p_value,120));
  return true;
end $$;
grant execute on function public.admin_set_setting(text,text) to authenticated;

-- Promo codes list + edit
create or replace function public.admin_promos()
returns setof public.promo_codes language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.promo_codes order by created_at desc;
end $$;
grant execute on function public.admin_promos() to authenticated;

create or replace function public.admin_update_promo(
  p_code text, p_active boolean default null, p_reward numeric default null,
  p_max int default null, p_expires timestamptz default null)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.promo_codes set
    active = coalesce(p_active, active),
    reward = coalesce(p_reward, reward),
    max_uses = coalesce(p_max, max_uses),
    expires_at = coalesce(p_expires, expires_at)
  where code = upper(trim(p_code));
  if not found then raise exception 'Promo code not found.'; end if;
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),'promo_updated',upper(trim(p_code)));
  return true;
end $$;
grant execute on function public.admin_update_promo(text,boolean,numeric,int,timestamptz) to authenticated;

-- Support ticket status (open / answered / closed)
create or replace function public.admin_set_ticket_status(p_ticket uuid, p_status text)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  if p_status not in ('open','answered','closed') then
    raise exception 'Invalid ticket status.';
  end if;
  update public.support_tickets set status=p_status where id=p_ticket;
  if not found then raise exception 'Ticket not found.'; end if;
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),'support_reply','Ticket '||p_ticket::text||' -> '||p_status);
  return true;
end $$;
grant execute on function public.admin_set_ticket_status(uuid,text) to authenticated;

-- Admin reply keeps ticket 'answered' (not closed)
create or replace function public.reply_ticket(p_ticket uuid,p_body text) returns boolean
language plpgsql security definer set search_path=public as $$
declare t public.support_tickets;
begin
  select * into t from public.support_tickets where id=p_ticket;
  if not found then raise exception 'Ticket not found.'; end if;
  if public.is_admin() then
    insert into public.support_messages(ticket_id,sender,body) values(p_ticket,'support',p_body);
    update public.support_tickets set status='answered' where id=p_ticket;
    perform public.notify(t.user_id,'🎫 TRONVEX Support replied',
      'Ticket '||coalesce(t.reference,'')||' has a reply.');
    insert into public.admin_audit(admin_id,action,detail)
    values(auth.uid(),'support_reply','Ticket '||coalesce(t.reference,p_ticket::text));
  elsif t.user_id=auth.uid() then
    insert into public.support_messages(ticket_id,sender,body) values(p_ticket,'user',p_body);
    update public.support_tickets set status='open' where id=p_ticket;
  else raise exception 'Ticket not found.'; end if;
  return true;
end $$;
grant execute on function public.reply_ticket(uuid,text) to authenticated;

-- Password reset requests (Admin > Resets)
create table if not exists public.password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id),
  email text not null,
  status text not null default 'requested',
  created_at timestamptz not null default now()
);
alter table public.password_reset_requests enable row level security;

create or replace function public.request_password_reset_record(p_email text)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where lower(email)=lower(trim(p_email)) limit 1;
  if found then
    insert into public.password_reset_requests(user_id,email,status)
    values(v.id, v.email, 'requested');
  end if;
  return true;
end $$;
grant execute on function public.request_password_reset_record(text) to authenticated, anon;

create or replace function public.admin_resets()
returns table(id uuid, user_id uuid, uid text, email text, status text, created_at timestamptz)
language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query
    select r.id, r.user_id, p.uid, r.email, r.status, r.created_at
    from public.password_reset_requests r
    left join public.profiles p on p.id = r.user_id
    order by r.created_at desc limit 100;
end $$;
grant execute on function public.admin_resets() to authenticated;

create or replace function public.admin_mark_reset(p_id uuid, p_status text)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.password_reset_requests set status=p_status where id=p_id;
  return found;
end $$;
grant execute on function public.admin_mark_reset(uuid,text) to authenticated;

-- Audit log list
create or replace function public.admin_audit_log()
returns setof public.admin_audit language plpgsql stable security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  return query select * from public.admin_audit order by created_at desc limit 100;
end $$;
grant execute on function public.admin_audit_log() to authenticated;

-- Deposit reject (cancel a pending/needs-review order, no credit)
create or replace function public.admin_reject_deposit(p_order uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.deposit_orders%rowtype;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.deposit_orders set status='cancelled'
   where id=p_order and status in ('pending','needs_review','expired')
   returning * into v;
  if not found then return false; end if;
  insert into public.admin_audit(admin_id,action,detail)
  values(auth.uid(),'deposit_rejected','Order '||p_order::text);
  perform public.notify(v.user_id,'Deposit cancelled',
    'Your deposit order was cancelled by support. No credit was made.');
  return true;
end $$;
grant execute on function public.admin_reject_deposit(uuid) to authenticated;
