-- TRONVEX bonus & referral withdrawal lock.
-- Run once in Supabase Dashboard > SQL Editor (project
-- qufhwukquejtkcmnuumu). Idempotent, non-destructive.
--
-- Rule: bonus, referral (and promo) rewards are credited to the main
-- balance but stay LOCKED — not withdrawable, transferable or
-- investable — until BOTH requirements are completed:
--   (1) one successful deposit of at least 10 USDT (base amount;
--       the exact-amount suffix does not count), and
--   (2) one investment of at least 5 USDT.
-- Locked rewards are released automatically once both are met.
-- profiles.promo_locked becomes the locked portion INSIDE balance
-- (reward_lock_v2 = true); legacy promo_locked that sat outside the
-- balance is moved into balance once, so users see their bonus in
-- their total balance while it stays locked.

alter table public.profiles
  add column if not exists promo_locked numeric(18,6) not null default 0;
alter table public.profiles
  add column if not exists first_deposit_at timestamptz;
alter table public.profiles
  add column if not exists referral_paid boolean not null default false;
alter table public.profiles
  add column if not exists bonus_streak int not null default 0;
alter table public.profiles
  add column if not exists last_bonus_date date;
alter table public.profiles
  add column if not exists reward_lock_v2 boolean not null default false;

-- ---------- eligibility helpers ----------

create or replace function public.reward_deposit_done(p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.deposit_orders
     where user_id = p_user and status = 'completed' and base_amount >= 10
  ) or exists (
    select 1 from public.transactions
     where user_id = p_user and type = 'deposit' and status = 'completed'
       and amount >= 10.0999
  )
$$;

create or replace function public.reward_investment_done(p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.investments
     where user_id = p_user and amount >= 5
  ) or exists (
    select 1 from public.transactions
     where user_id = p_user and type in ('investment','invest')
       and status = 'completed' and abs(amount) >= 5
  )
$$;

create or replace function public.rewards_unlocked(p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select public.reward_deposit_done(p_user)
     and public.reward_investment_done(p_user)
$$;

create or replace function public.reward_locked_amount(p_user uuid)
returns numeric language sql stable security definer set search_path=public as $$
  select case
    when public.rewards_unlocked(p_user) then 0
    else least(
      greatest(coalesce((select balance from public.profiles where id = p_user), 0), 0),
      greatest(coalesce((select promo_locked from public.profiles where id = p_user), 0), 0)
    )
  end
$$;

-- Available = main balance minus locked rewards. Invested principal
-- is already deducted from balance at invest time.
create or replace function public.available_balance(p_user uuid)
returns numeric language sql stable security definer set search_path=public as $$
  select greatest(0,
    coalesce((select balance from public.profiles where id = p_user), 0)
    - public.reward_locked_amount(p_user))
$$;

create or replace function public.maybe_unlock_rewards(p_user uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if public.rewards_unlocked(p_user) then
    update public.profiles
       set promo_locked = 0, reward_lock_v2 = true
     where id = p_user and (coalesce(promo_locked, 0) <> 0 or not reward_lock_v2);
    return true;
  end if;
  return false;
end $$;

revoke all on function public.reward_deposit_done(uuid) from public, anon, authenticated;
revoke all on function public.reward_investment_done(uuid) from public, anon, authenticated;
revoke all on function public.rewards_unlocked(uuid) from public, anon, authenticated;
revoke all on function public.reward_locked_amount(uuid) from public, anon, authenticated;
revoke all on function public.available_balance(uuid) from public, anon, authenticated;
revoke all on function public.maybe_unlock_rewards(uuid) from public, anon, authenticated;

-- ---------- one-time migration + backfill ----------

-- Unspent locked rewards from history: debits consume free
-- (deposited) funds first, so rewards already spent under older
-- rules are never locked twice.
create or replace function public.reward_locked_from_history(p_user uuid)
returns numeric language plpgsql stable security definer set search_path=public as $$
declare
  tx record;
  v_free numeric := 0;
  v_locked numeric := 0;
  v_from_free numeric;
begin
  for tx in
    select type, amount, status
      from public.transactions
     where user_id = p_user
     order by created_at asc
  loop
    if tx.status = 'completed' then
      if tx.type in ('bonus','referral','promo') then
        v_locked := v_locked + abs(tx.amount);
      elsif tx.type in ('deposit','transfer_in','investment_payout',
                        'investment_profit','profit','return') then
        v_free := v_free + abs(tx.amount);
      elsif tx.type = 'adjustment' then
        if tx.amount >= 0 then
          v_free := v_free + tx.amount;
        else
          v_from_free := least(greatest(v_free, 0), abs(tx.amount));
          v_free := v_free - v_from_free;
          v_locked := greatest(v_locked - (abs(tx.amount) - v_from_free), 0);
        end if;
      elsif tx.type in ('investment','invest','transfer_out') then
        v_from_free := least(greatest(v_free, 0), abs(tx.amount));
        v_free := v_free - v_from_free;
        v_locked := greatest(v_locked - (abs(tx.amount) - v_from_free), 0);
      elsif tx.amount > 0 then
        v_free := v_free + tx.amount;
      else
        v_from_free := least(greatest(v_free, 0), abs(tx.amount));
        v_free := v_free - v_from_free;
        v_locked := greatest(v_locked - (abs(tx.amount) - v_from_free), 0);
      end if;
    end if;
    if tx.type = 'withdrawal' and tx.status in ('processing','completed') then
      v_from_free := least(greatest(v_free, 0), abs(tx.amount));
      v_free := v_free - v_from_free;
      v_locked := greatest(v_locked - (abs(tx.amount) - v_from_free), 0);
    end if;
  end loop;
  return greatest(v_locked, 0);
end $$;
revoke all on function public.reward_locked_from_history(uuid) from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from public.app_settings where key = 'reward_lock_v2_migrated'
  ) then
    -- Legacy promo_locked sat OUTSIDE balance: move it in once so the
    -- bonus shows in the total balance, still locked.
    update public.profiles
       set balance = balance + coalesce(promo_locked, 0),
           reward_lock_v2 = true;
    -- Backfill the locked portion from history (covers bonus/referral
    -- already credited to the main balance).
    update public.profiles p
       set promo_locked = case
             when public.rewards_unlocked(p.id) then 0
             else least(greatest(p.balance, 0),
                        public.reward_locked_from_history(p.id))
           end;
    insert into public.app_settings(key, value)
    values ('reward_lock_v2_migrated', '1')
    on conflict (key) do nothing;
  end if;
end $$;

-- ---------- daily bonus: credited to balance, locked until unlocked ----------

create or replace function public.claim_bonus() returns numeric
language plpgsql security definer set search_path=public as $$
declare v public.profiles; v_day int; v_amt numeric; v_amounts jsonb;
begin
  perform public.ensure_profile(null, null);
  select * into v from public.profiles where id = auth.uid() for update;
  if v.id is null then
    raise exception 'Your account is still being set up. Please wait a moment and try again.';
  end if;
  if coalesce(v.frozen, false) then
    raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.';
  end if;
  if v.last_bonus_date = current_date then
    raise exception 'Daily bonus already claimed today.';
  end if;
  v_day := case
    when v.last_bonus_date = current_date - 1
    then (coalesce(v.bonus_streak, 0) % 7) + 1 else 1 end;
  select value into v_amounts from public.app_settings where key = 'bonus_amounts';
  v_amt := coalesce((v_amounts->>(v_day - 1))::numeric,
                    (array[0.05,0.10,0.15,0.20,0.30,0.40,1.00])[v_day]);
  insert into public.bonus_claims(user_id, day, amount)
  values (v.id, v_day, v_amt);
  update public.profiles
     set bonus_streak = v_day,
         last_bonus_date = current_date,
         balance = balance + v_amt,
         promo_locked = coalesce(promo_locked, 0)
           + case when public.rewards_unlocked(v.id) then 0 else v_amt end,
         reward_lock_v2 = true
   where id = v.id;
  insert into public.transactions(user_id, type, amount, status, reference)
  values (v.id, 'bonus', v_amt, 'completed',
          'BON-' || upper(substr(md5(random()::text), 1, 8)));
  perform public.notify(v.id, '🎁 Daily bonus',
    '+' || v_amt::text || ' USDT daily bonus credited to your balance.'
    || case when public.rewards_unlocked(v.id) then ''
       else ' It stays locked until both a successful deposit of at least 10 USDT and an investment of at least 5 USDT are completed.' end);
  return v_amt;
end $$;
grant execute on function public.claim_bonus() to authenticated;

-- ---------- promo: credited to balance, locked until unlocked ----------

create or replace function public.redeem_promo(p_code text) returns numeric
language plpgsql security definer set search_path=public as $$
declare v public.profiles; c public.promo_codes;
begin
  select * into v from public.profiles where id = auth.uid() for update;
  if v.id is null then
    raise exception 'Your account is still being set up. Please wait a moment and try again.';
  end if;
  if coalesce(v.frozen, false) then
    raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.';
  end if;
  select * into c from public.promo_codes
   where upper(code) = upper(trim(p_code)) for update;
  if not found or not c.active
     or (c.expires_at is not null and c.expires_at < now())
     or (c.max_uses > 0 and c.used_count >= c.max_uses) then
    raise exception '🎟️ Invalid promo code';
  end if;
  insert into public.promo_redemptions(user_id, code, amount)
  values (v.id, c.code, c.reward);
  update public.promo_codes set used_count = used_count + 1 where code = c.code;
  update public.profiles
     set balance = balance + c.reward,
         promo_locked = coalesce(promo_locked, 0)
           + case when public.rewards_unlocked(v.id) then 0 else c.reward end,
         reward_lock_v2 = true
   where id = v.id;
  insert into public.transactions(user_id, type, amount, status, reference)
  values (v.id, 'promo', c.reward, 'completed',
          'PRM-' || upper(substr(md5(random()::text), 1, 8)));
  perform public.notify(v.id, '🎟️ Promo redeemed',
    '+' || c.reward::text || ' USDT credited to your balance.'
    || case when public.rewards_unlocked(v.id) then ''
       else ' It stays locked until both a successful deposit of at least 10 USDT and an investment of at least 5 USDT are completed.' end);
  return c.reward;
exception when unique_violation then
  raise exception '🎟️ Promo code already redeemed';
end $$;
grant execute on function public.redeem_promo(text) to authenticated;

-- ---------- deposit credit: referral reward + unlock check ----------

create or replace function public.credit_deposit(p_order uuid, p_tx text)
returns boolean language plpgsql security definer set search_path=public as $$
declare
  v_order public.deposit_orders%rowtype;
  v_prof public.profiles;
  v_ref public.profiles;
  v_reward numeric;
  v_was_unlocked boolean;
  v_had_locked boolean;
begin
  update public.deposit_orders
     set status = 'completed', tx_id = p_tx, completed_at = now()
   where id = p_order and status = 'pending'
   returning * into v_order;
  if not found then return false; end if;
  select * into v_prof from public.profiles where id = v_order.user_id for update;
  v_was_unlocked := public.rewards_unlocked(v_order.user_id);
  v_had_locked := coalesce(v_prof.promo_locked, 0) > 0;
  update public.profiles
     set balance = balance + v_order.exact_amount,
         first_deposit_at = coalesce(first_deposit_at,
           case when v_order.base_amount >= 5 then now() end),
         reward_lock_v2 = true
   where id = v_order.user_id;
  insert into public.transactions(user_id, type, amount, network, status, txid, reference)
  values (v_order.user_id, 'deposit', v_order.exact_amount, v_order.network,
          'completed', p_tx, 'DEP-' || upper(substr(v_order.id::text, 1, 8)));
  perform public.notify(v_order.user_id, '✅ Successful deposit',
    '+' || v_order.exact_amount::text || ' USDT has been credited to your balance.');
  -- Referral reward on the referred user's first deposit of 5+ USDT,
  -- paid once into the referrer's balance (locked until the referrer
  -- completes a 10+ USDT deposit and a 5+ USDT investment).
  if v_prof.first_deposit_at is null and v_order.base_amount >= 5 then
    if v_prof.referred_by is not null and not coalesce(v_prof.referral_paid, false) then
      select * into v_ref from public.profiles
       where referral_code = v_prof.referred_by or uid = v_prof.referred_by
       limit 1;
      if found and v_ref.id <> v_prof.id then
        select coalesce(nullif(value, '')::numeric, 3) into v_reward
          from public.app_settings where key = 'referral_reward';
        v_reward := coalesce(v_reward, 3);
        update public.profiles
           set balance = balance + v_reward,
               promo_locked = coalesce(promo_locked, 0)
                 + case when public.rewards_unlocked(v_ref.id) then 0 else v_reward end,
               reward_lock_v2 = true
         where id = v_ref.id;
        update public.profiles set referral_paid = true where id = v_prof.id;
        insert into public.transactions(user_id, type, amount, status, reference)
        values (v_ref.id, 'referral', v_reward, 'completed',
                'REF-' || upper(substr(md5(random()::text), 1, 8)));
        perform public.notify(v_ref.id, '🎁 Referral reward',
          '+' || v_reward::text || ' USDT referral reward credited to your balance.'
          || case when public.rewards_unlocked(v_ref.id) then ''
             else ' It stays locked until both a successful deposit of at least 10 USDT and an investment of at least 5 USDT are completed.' end);
      end if;
    end if;
  end if;
  if not v_was_unlocked and v_had_locked
     and public.maybe_unlock_rewards(v_order.user_id) then
    perform public.notify(v_order.user_id, '🔓 Bonus & referral unlocked',
      'Both requirements are complete. Your bonus and referral rewards are now available to withdraw.');
  end if;
  return true;
end $$;
revoke all on function public.credit_deposit(uuid, text) from public, anon, authenticated;

-- ---------- withdrawal: locked rewards cannot be withdrawn ----------

create or replace function public.request_withdrawal(
  p_amount numeric, p_network text, p_address text)
returns public.withdrawals language plpgsql security definer set search_path=public as $$
declare
  v public.profiles; w public.withdrawals; v_today numeric;
  v_min numeric; v_max numeric;
begin
  select * into v from public.profiles where id = auth.uid() for update;
  if not found then raise exception 'Please log in to continue.'; end if;
  if coalesce(v.frozen, false) then
    raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.';
  end if;
  if exists (select 1 from public.withdrawals
              where user_id = v.id and status = 'processing') then
    raise exception '⏳ Withdrawal in progress — You already have a withdrawal being processed. Your funds will arrive in your wallet within 30 minutes to 2 hours. You can request a new withdrawal once this one is completed.';
  end if;
  select coalesce(nullif(value, '')::numeric, 5) into v_min
    from public.app_settings where key = 'min_withdrawal';
  v_min := coalesce(v_min, 5);
  select coalesce(nullif(value, '')::numeric, 1000) into v_max
    from public.app_settings where key = 'daily_withdrawal_max';
  v_max := coalesce(v_max, 1000);
  if p_amount < v_min then
    raise exception '⚠️ Minimum withdrawal: % USDT', trim(to_char(v_min, 'FM999990.00'));
  end if;
  perform public.maybe_unlock_rewards(v.id);
  if public.available_balance(v.id) < p_amount then
    if public.reward_locked_amount(v.id) > 0
       and v.balance >= p_amount then
      raise exception '🔒 Rewards Locked — Bonus and referral rewards will be available for withdrawal after you complete a minimum 10 USDT deposit and a minimum 5 USDT investment.';
    end if;
    raise exception 'Insufficient available balance.';
  end if;
  select coalesce(sum(amount), 0) into v_today from public.withdrawals
   where user_id = v.id and created_at >= current_date and status <> 'cancelled';
  if v_max > 0 and v_today + p_amount > v_max then
    raise exception 'Daily withdrawal limit: % USDT', trim(to_char(v_max, 'FM999990.00'));
  end if;
  update public.profiles set balance = balance - p_amount where id = v.id;
  insert into public.withdrawals(user_id, amount, network, address, fee, net)
  values (v.id, p_amount, p_network, trim(p_address), 0, p_amount)
  returning * into w;
  insert into public.transactions(user_id, type, amount, network, status, address, reference)
  values (v.id, 'withdrawal', -p_amount, p_network, 'processing',
          trim(p_address), 'WDR-' || upper(substr(w.id::text, 1, 8)));
  perform public.notify(v.id, '⏳ Withdrawal Processing',
    p_amount::text || ' USDT — your funds will arrive in your wallet within 30 minutes to 2 hours.');
  return w;
end $$;
grant execute on function public.request_withdrawal(numeric, text, text) to authenticated;

-- ---------- internal transfer: locked rewards cannot be transferred ----------

create or replace function public.transfer_by_uid(p_uid text, p_amount numeric)
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.profiles; r public.profiles;
begin
  if p_amount < 1 then raise exception 'Minimum transfer: 1 USDT'; end if;
  select * into v from public.profiles where id = auth.uid() for update;
  if v.id is null then raise exception 'Please log in to continue.'; end if;
  select * into r from public.profiles
   where upper(uid) = upper(trim(p_uid)) for update;
  if not found or r.id = v.id then
    raise exception 'User not found — check the User ID and try again.';
  end if;
  if coalesce(v.frozen, false) then
    raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.';
  end if;
  perform public.maybe_unlock_rewards(v.id);
  if public.available_balance(v.id) < p_amount then
    if public.reward_locked_amount(v.id) > 0
       and v.balance >= p_amount then
      raise exception '🔒 Rewards Locked — Bonus and referral rewards will be available for withdrawal after you complete a minimum 10 USDT deposit and a minimum 5 USDT investment.';
    end if;
    raise exception 'Insufficient available balance.';
  end if;
  update public.profiles set balance = balance - p_amount where id = v.id;
  update public.profiles set balance = balance + p_amount where id = r.id;
  insert into public.transactions(user_id, type, amount, status, reference) values
    (v.id, 'transfer_out', -p_amount, 'completed',
     'TRF-' || upper(substr(md5(random()::text), 1, 8))),
    (r.id, 'transfer_in', p_amount, 'completed',
     'TRF-' || upper(substr(md5(random()::text), 1, 8)));
  perform public.notify(v.id, '✅ Transfer sent',
    p_amount::text || ' USDT sent to ' || r.uid || '.');
  perform public.notify(r.id, '✅ Transfer received',
    '+' || p_amount::text || ' USDT received from ' || v.uid || '.');
  return true;
end $$;
grant execute on function public.transfer_by_uid(text, numeric) to authenticated;

-- ---------- invest: locked rewards cannot be invested; investing
-- 5+ USDT completes requirement (2) and unlocks when (1) is done ----

create or replace function public.invest(p_plan text, p_amount numeric)
returns public.investments language plpgsql security definer set search_path=public as $$
declare
  v public.profiles; inv public.investments;
  v_pct numeric; v_min numeric; v_max numeric;
  v_plan text; v_cfg jsonb; v_row jsonb;
  v_was_unlocked boolean; v_had_locked boolean;
begin
  perform public.ensure_profile(null, null);
  v_plan := initcap(trim(p_plan));
  select * into v from public.profiles where id = auth.uid() for update;
  if v.id is null then
    raise exception 'Your account is still being set up. Please wait a moment and try again.';
  end if;
  if coalesce(v.frozen, false) then
    raise exception 'Your account is temporarily restricted. Please contact TRONVEX Support.';
  end if;
  select value into v_cfg from public.app_settings where key = 'plans';
  if v_cfg is not null and jsonb_typeof(v_cfg) = 'array' then
    select e into v_row from jsonb_array_elements(v_cfg) e
     where lower(e->>'id') = lower(v_plan) limit 1;
  end if;
  if v_row is not null then
    v_pct := (v_row->>'pct')::numeric;
    v_min := (v_row->>'min')::numeric;
    v_max := (v_row->>'max')::numeric;
  else
    select case v_plan when 'Starter' then 4 when 'Growth' then 6
                       when 'Pro' then 8 when 'Elite' then 12 end,
           case v_plan when 'Starter' then 5 when 'Growth' then 150
                       when 'Pro' then 500 when 'Elite' then 1500 end,
           case v_plan when 'Starter' then 150 when 'Growth' then 500
                       when 'Pro' then 1500 when 'Elite' then 5000 end
      into v_pct, v_min, v_max;
  end if;
  if v_pct is null or p_amount < v_min or p_amount > v_max then
    raise exception 'Amount is outside this plan range.';
  end if;
  v_was_unlocked := public.rewards_unlocked(v.id);
  v_had_locked := coalesce(v.promo_locked, 0) > 0;
  perform public.maybe_unlock_rewards(v.id);
  if public.available_balance(v.id) < p_amount then
    if public.reward_locked_amount(v.id) > 0
       and v.balance >= p_amount then
      raise exception '🔒 Rewards Locked — Bonus and referral rewards will be available for withdrawal after you complete a minimum 10 USDT deposit and a minimum 5 USDT investment.';
    end if;
    raise exception 'Insufficient available balance.';
  end if;
  update public.profiles
     set balance = balance - p_amount, reward_lock_v2 = true
   where id = v.id;
  insert into public.investments(user_id, plan, amount, percent, matures_at)
  values (v.id, v_plan, p_amount, v_pct, now() + interval '7 days')
  returning * into inv;
  insert into public.transactions(user_id, type, amount, status, reference)
  values (v.id, 'investment', -p_amount, 'completed',
          'INV-' || upper(substr(inv.id::text, 1, 8)));
  perform public.notify(v.id, '📈 Investment started',
    p_amount::text || ' USDT in ' || v_plan || ' plan for 7 days at '
    || v_pct::text || '%. Principal plus profit return to your balance at maturity.');
  -- This investment may complete both unlock requirements.
  if not v_was_unlocked and v_had_locked
     and public.maybe_unlock_rewards(v.id) then
    perform public.notify(v.id, '🔓 Bonus & referral unlocked',
      'Both requirements are complete. Your bonus and referral rewards are now available to withdraw.');
  end if;
  return inv;
end $$;
grant execute on function public.invest(text, numeric) to authenticated;
