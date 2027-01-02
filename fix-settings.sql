-- TRONVEX correct Settings values. Run once in Supabase SQL Editor.
-- Idempotent. Intended: min deposit 5, min withdraw 5, fees 0,
-- daily withdrawal max 1000, referral 3, plans Starter 150% / Growth 150% /
-- Pro 150% / Elite 150%, all 7 days.
insert into public.app_settings(key,value) values
  ('min_deposit','5'),
  ('min_withdrawal','5'),
  ('min_withdraw','5'),
  ('daily_withdrawal_max','1000'),
  ('withdraw_fee_pct','0'),
  ('deposit_fee_pct','0'),
  ('referral_reward','3'),
  ('bonus_amounts','[0.05,0.1,0.15,0.2,0.3,0.4,1]'),
  ('networks','{"TRC20":{"deposit":true,"withdraw":true},"BEP20":{"deposit":true,"withdraw":true},"ERC20":{"deposit":true,"withdraw":true}}'),
  ('plans','[{"id":"starter","pct":4,"min":5,"max":150},{"id":"growth","pct":6,"min":150,"max":500},{"id":"pro","pct":8,"min":500,"max":1500},{"id":"elite","pct":12,"min":1500,"max":5000}]'),
  ('maintenance','false')
on conflict (key) do update set value=excluded.value;
-- TRONVEX: main balance is withdrawable.
-- Available = profiles.balance
--   - unmatured active investment principal
-- promo_locked (bonus/referral before first >=5 deposit) sits OUTSIDE
-- balance, so it never reduces the withdrawable main balance.
-- Minimum withdrawal 5 USDT, daily limit 1,000 USDT (app_settings
-- min_withdrawal / daily_withdrawal_max override when set).
-- Run once in Supabase SQL Editor. Idempotent, non-destructive.
insert into public.app_settings(key,value) values
  ('min_withdrawal','5'),('daily_withdrawal_max','1000')
on conflict (key) do update set value=excluded.value
  where public.app_settings.value in ('10','10.00');

create or replace function public.available_balance(p_user uuid) returns numeric
language sql stable security definer set search_path=public as $$
  select greatest(0,
    coalesce((select balance from public.profiles where id=p_user),0)
    - coalesce((select sum(amount) from public.investments
                 where user_id=p_user and status='active'
                   and (matures_at is null or matures_at>now())),0)
    )
$$;

create or replace function public.request_withdrawal(p_amount numeric,p_network text,p_address text)
returns public.withdrawals language plpgsql security definer set search_path=public as $$
declare v public.profiles; w public.withdrawals; v_today numeric;
        v_min numeric; v_max numeric;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if not found then raise exception 'Please log in to continue.'; end if;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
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

-- Invest: enforce Starter 4% / Growth 6% / Pro 8% / Elite 12%, 7 days.
create or replace function public.invest(p_plan text,p_amount numeric)
returns public.investments language plpgsql security definer set search_path=public as $$
declare v public.profiles; inv public.investments; v_pct numeric; v_min numeric; v_max numeric;
begin
  select * into v from public.profiles where id=auth.uid() for update;
  if not found then raise exception 'Please log in to continue.'; end if;
  if v.frozen then raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.'; end if;
  select case lower(p_plan) when 'starter' then 4 when 'growth' then 6 when 'pro' then 8 when 'elite' then 12 end,
         case lower(p_plan) when 'starter' then 5 when 'growth' then 150 when 'pro' then 500 when 'elite' then 1500 end,
         case lower(p_plan) when 'starter' then 150 when 'growth' then 500 when 'pro' then 1500 when 'elite' then 5000 end
    into v_pct,v_min,v_max;
  if v_pct is null or p_amount<v_min or p_amount>v_max then
    raise exception 'Amount is outside this plan range.'; end if;
  if public.available_balance(v.id) < p_amount then raise exception 'Insufficient available balance.'; end if;
  insert into public.investments(user_id,plan,amount,percent,matures_at)
  values(v.id,initcap(lower(p_plan)),p_amount,v_pct,now()+interval '7 days') returning * into inv;
  insert into public.transactions(user_id,type,amount,status,reference)
  values(v.id,'investment',-p_amount,'completed','INV-'||upper(substr(inv.id::text,1,8)));
  perform public.notify(v.id,'📈 Investment started',
    p_amount::text||' USDT in '||initcap(lower(p_plan))||' plan for 7 days.');
  return inv;
end $$;
grant execute on function public.invest(text,numeric) to authenticated;
