-- TRONVEX withdrawal restriction + professional messages.
-- One processing withdrawal at a time; no "admin" wording to users;
-- funds arrive within 30 minutes to 2 hours.
-- Run once in Supabase SQL Editor. Idempotent.

alter table public.withdrawals add column if not exists fee numeric(18,6) not null default 0;
alter table public.withdrawals add column if not exists net numeric(18,6) not null default 0;
update public.withdrawals set fee=coalesce(fee,0), net=coalesce(nullif(net,0),amount) where fee is null or net is null or net=0;
alter table public.withdrawals alter column fee set default 0;
alter table public.withdrawals alter column net set default 0;

create or replace function public.request_withdrawal(p_amount numeric,p_network text,p_address text)
returns public.withdrawals language plpgsql security definer set search_path=public as $$
declare v public.profiles; w public.withdrawals; v_today numeric;
        v_min numeric; v_max numeric;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if not found then raise exception 'Please log in to continue.'; end if;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  if exists (select 1 from public.withdrawals
              where user_id=v.id and status='processing') then
    raise exception '⏳ Withdrawal in progress — You already have a withdrawal being processed. Your funds will arrive in your wallet within 30 minutes to 2 hours. You can request a new withdrawal once this one is completed.';
  end if;
  select coalesce(nullif(value,'')::numeric,5) into v_min
    from public.app_settings where key='min_withdrawal';
  v_min := coalesce(v_min,5);
  select coalesce(nullif(value,'')::numeric,1000) into v_max
    from public.app_settings where key='daily_withdrawal_max';
  v_max := coalesce(v_max,1000);
  if p_amount < v_min then
    raise exception '⚠️ Minimum withdrawal: % USDT', trim(to_char(v_min,'FM999990.00'));
  end if;
  if public.available_balance(v.id) < p_amount then
    if coalesce(v.promo_locked,0)>0 and v.first_deposit_at is null
       and v.balance < p_amount then
      raise exception '🎁 Bonus locked — Bonus and referral rewards become withdrawable after your first successful deposit of at least 5 USDT.';
    end if;
    raise exception 'Insufficient available balance.';
  end if;
  select coalesce(sum(amount),0) into v_today from public.withdrawals
   where user_id=v.id and created_at>=current_date and status<>'cancelled';
  if v_max>0 and v_today+p_amount > v_max then
    raise exception 'Daily withdrawal limit: % USDT', trim(to_char(v_max,'FM999990.00'));
  end if;
  update public.profiles set balance=balance-p_amount where id=v.id;
  insert into public.withdrawals(user_id,amount,network,address,fee,net)
  values(v.id,p_amount,p_network,trim(p_address),0,p_amount) returning * into w;
  insert into public.transactions(user_id,type,amount,network,status,address,reference)
  values(v.id,'withdrawal',-p_amount,p_network,'processing',trim(p_address),
         'WDR-'||upper(substr(w.id::text,1,8)));
  perform public.notify(v.id,'⏳ Withdrawal Processing',
    p_amount::text||' USDT — your funds will arrive in your wallet within 30 minutes to 2 hours.');
  return w;
end $$;
grant execute on function public.request_withdrawal(numeric,text,text) to authenticated;

create or replace function public.admin_cancel_withdrawal(p_id uuid,p_reason text)
returns boolean language plpgsql security definer set search_path=public as $$
declare w public.withdrawals;
begin
  if not public.is_admin() then raise exception 'Admin access required.'; end if;
  update public.withdrawals set status='cancelled',reason=nullif(trim(coalesce(p_reason,'')),'')
   where id=p_id and status='processing' returning * into w;
  if not found then return false; end if;
  update public.profiles set balance=balance+w.amount where id=w.user_id;
  update public.transactions set status='cancelled'
   where reference='WDR-'||upper(substr(w.id::text,1,8));
  perform public.notify(w.user_id,'Withdrawal cancelled',
    w.amount::text||' USDT has been refunded to your wallet.');
  return true;
end $$;
grant execute on function public.admin_cancel_withdrawal(uuid,text) to authenticated;
