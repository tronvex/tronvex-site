-- ============================================================
-- TRONVEX EMAIL NOTIFICATIONS — run ONCE in Supabase Dashboard >
-- SQL Editor (project qufhwukquejtkcmnuumu). Idempotent, safe to
-- re-run, non-destructive.
--
-- How it works:
--   1. Every in-app notification is created through
--      public.notify(...) (or a direct insert into notifications).
--   2. A trigger on public.notifications queues an email in
--      public.email_queue for these events only:
--        deposit completed / deposit expired
--        withdrawal processing / completed / cancelled
--        investment started / investment completed
--        daily bonus
--   3. pg_cron runs every minute and calls the `email-notify`
--      Edge Function, which sends queued mail through Resend
--      (secret RESEND_API_KEY) from noreply@tronvex.site.
--
-- One-time setup still needed outside this file (see
-- email-notifications-README.md):
--   * Deploy Edge Function `email-notify` (Verify JWT: OFF).
--   * Add Edge secret RESEND_API_KEY (Resend API key, sending).
--   * Store the service_role key in Vault so cron can call the
--     function (SQL in the README; never commit the key).
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- per-user opt-out (default ON) ----------
alter table public.profiles
  add column if not exists email_notifications boolean not null default true;

-- ---------- email queue ----------
create table if not exists public.email_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  email text not null,
  uid text,
  name text,
  event text not null check (event in (
    'deposit_completed','deposit_expired',
    'withdrawal_processing','withdrawal_completed','withdrawal_cancelled',
    'invest_started','invest_completed','bonus','test'
  )),
  title text not null,
  body text not null,
  amount numeric(18,6),
  status text not null default 'pending'
    check (status in ('pending','sending','sent','failed')),
  attempts int not null default 0,
  last_error text,
  resend_id text,
  notification_id uuid,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz
);
create index if not exists email_queue_pending_idx
  on public.email_queue (status, created_at)
  where status in ('pending','sending');
-- One queued email per in-app notification, ever.
create unique index if not exists email_queue_notification_idx
  on public.email_queue (notification_id)
  where notification_id is not null;

alter table public.email_queue enable row level security;
-- No policies: only service_role (Edge Function) and the
-- security-definer functions below can touch the queue.
revoke all on table public.email_queue from public, anon, authenticated;

-- ---------- classify a notification title into an email event ----------
create or replace function public.email_event_for(p_title text)
returns text language sql immutable as $$
  select case
    when p_title ilike '%successful deposit%'        then 'deposit_completed'
    when p_title ilike '%deposit expired%'           then 'deposit_expired'
    when p_title ilike '%withdrawal processing%'     then 'withdrawal_processing'
    when p_title ilike '%withdrawal successful%'     then 'withdrawal_completed'
    when p_title ilike '%withdrawal cancelled%'      then 'withdrawal_cancelled'
    when p_title ilike '%investment started%'        then 'invest_started'
    when p_title ilike '%investment completed%'      then 'invest_completed'
    when p_title ilike '%daily bonus%'               then 'bonus'
    else null
  end
$$;
revoke all on function public.email_event_for(text) from public, anon, authenticated;

-- ---------- trigger: notify() -> notifications -> email_queue ----------
-- Fires for every notification insert, so all existing notify()
-- call sites (deposit credit, expiry, withdrawal, invest, bonus)
-- get email with no changes to those functions.
create or replace function public.queue_email_notification()
returns trigger language plpgsql security definer set search_path=public as $$
declare
  v_event text := public.email_event_for(new.title);
  v_prof public.profiles;
  v_amount numeric;
  v_match text;
begin
  if v_event is null then
    return new;
  end if;

  select * into v_prof from public.profiles where id = new.user_id;
  if not found
     or coalesce(v_prof.email,'') = ''
     or coalesce(v_prof.email_notifications, true) = false then
    return new;
  end if;

  -- Amount from the notification body, e.g. "+10.0742 USDT ...".
  v_match := (regexp_match(coalesce(new.body,''), '([0-9]+(?:\.[0-9]+)?)\s*USDT'))[1];
  if v_match is not null then
    v_amount := v_match::numeric;
  elsif v_event = 'deposit_expired' then
    -- Expiry body carries no amount; use the order that just expired.
    select exact_amount into v_amount
      from public.deposit_orders
     where user_id = new.user_id and status = 'expired'
     order by created_at desc
     limit 1;
  end if;

  insert into public.email_queue
    (user_id, email, uid, name, event, title, body, amount, notification_id)
  values
    (new.user_id, v_prof.email, v_prof.uid, v_prof.name,
     v_event, new.title, new.body, v_amount, new.id)
  on conflict (notification_id) where notification_id is not null
  do nothing;

  return new;
exception when others then
  -- Email must never break the money movement that notified.
  return new;
end $$;
revoke all on function public.queue_email_notification() from public, anon, authenticated;

drop trigger if exists notifications_queue_email on public.notifications;
create trigger notifications_queue_email
  after insert on public.notifications
  for each row execute function public.queue_email_notification();

-- ---------- claim queued mail (Edge Function, service_role only) ----------
create or replace function public.claim_email_queue(p_limit int default 20)
returns setof public.email_queue
language plpgsql security definer set search_path=public as $$
begin
  -- Recover rows stuck in 'sending' (function died mid-send).
  update public.email_queue
     set status = 'pending', claimed_at = null
   where status = 'sending'
     and claimed_at is not null
     and claimed_at < now() - interval '10 minutes';

  return query
  update public.email_queue q
     set status = 'sending', claimed_at = now()
   where q.id in (
     select id from public.email_queue
      where status = 'pending' and attempts < 5
      order by created_at asc
      limit greatest(1, least(coalesce(p_limit,20), 50))
      for update skip locked
   )
  returning q.*;
end $$;
revoke all on function public.claim_email_queue(int) from public, anon, authenticated;
grant execute on function public.claim_email_queue(int) to service_role;

-- ---------- Profile toggle + test email (signed-in user) ----------
create or replace function public.set_email_notifications(p_enabled boolean)
returns boolean language plpgsql security definer set search_path=public as $$
declare v boolean;
begin
  update public.profiles
     set email_notifications = coalesce(p_enabled, true)
   where id = auth.uid()
  returning email_notifications into v;
  if not found then
    raise exception 'Profile not found. Please log in again.';
  end if;
  return v;
end $$;
grant execute on function public.set_email_notifications(boolean) to authenticated;

create or replace function public.send_test_email_notification()
returns boolean language plpgsql security definer set search_path=public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if not found or coalesce(v.email,'') = '' then
    raise exception 'Profile not found. Please log in again.';
  end if;
  -- One test per user per 5 minutes.
  if exists (
    select 1 from public.email_queue
     where user_id = v.id and event = 'test'
       and created_at > now() - interval '5 minutes'
  ) then
    raise exception 'A test email was just sent. Please wait a few minutes.';
  end if;
  insert into public.email_queue (user_id, email, uid, name, event, title, body)
  values (v.id, v.email, v.uid, v.name, 'test',
          '✅ Email notifications are on',
          'Deposit, withdrawal, investment and bonus updates will be sent to this email address.');
  return true;
end $$;
grant execute on function public.send_test_email_notification() to authenticated;

-- ---------- cron: call email-notify every minute ----------
-- The service_role key is read from Vault (secret name
-- 'tronvex_service_role_key'); see README for the one-time
-- vault.create_secret step. Without it this is a safe no-op.
create or replace function public.invoke_email_notify()
returns void language plpgsql security definer set search_path=public as $$
declare v_key text;
begin
  begin
    select decrypted_secret into v_key
      from vault.decrypted_secrets
     where name = 'tronvex_service_role_key'
     limit 1;
  exception when others then
    v_key := null;
  end;
  if coalesce(v_key,'') = '' then
    return;
  end if;
  if not exists (select 1 from public.email_queue
                  where status = 'pending' and attempts < 5) then
    return;
  end if;
  perform net.http_post(
    url := 'https://qufhwukquejtkcmnuumu.supabase.co/functions/v1/email-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body := '{}'::jsonb
  );
exception when others then
  -- pg_net missing / vault missing: queue simply waits.
  return;
end $$;
revoke all on function public.invoke_email_notify() from public, anon, authenticated;
grant execute on function public.invoke_email_notify() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('tronvex-email-notify')
      where exists (select 1 from cron.job where jobname = 'tronvex-email-notify');
    perform cron.schedule('tronvex-email-notify', '* * * * *',
      'select public.invoke_email_notify()');
  end if;
exception when others then null;
end $$;
