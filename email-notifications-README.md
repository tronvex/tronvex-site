# TRONVEX email notifications — setup (one time)

Events emailed (dark TRONVEX template, amount + UID, from
`noreply@tronvex.site`): deposit completed, deposit expired,
withdrawal processing, withdrawal completed, withdrawal cancelled,
investment started, investment completed, daily bonus.
Users can turn them off in Profile → Settings → Email notifications
(default on) and send themselves a test email there.

## Steps

1. **SQL** — Supabase Dashboard → SQL Editor → run
   `email-notifications.sql` (queue table, trigger on
   `notifications`, claim RPC, toggle/test RPCs, per-minute cron).
   Safe to re-run.

2. **Edge Function** — Dashboard → Edge Functions → Deploy new
   function, name `email-notify`, paste
   `supabase/functions/email-notify/index.ts`, **Verify JWT: OFF**
   (the function itself only accepts the service_role key).

3. **Resend secret** — Edge Functions → Secrets → add
   `RESEND_API_KEY` = a Resend API key with sending access
   (tronvex.site domain is already verified in Resend).
   Optional: `EMAIL_FROM` (default `TRONVEX <noreply@tronvex.site>`).

4. **Cron key in Vault** — SQL Editor, replace the placeholder with
   the project's `service_role` key (Dashboard → Settings → API).
   Never commit or chat this key:

   ```sql
   select vault.create_secret('PASTE_SERVICE_ROLE_KEY_HERE', 'tronvex_service_role_key');
   ```

   (If it already exists, update it in Dashboard → Vault instead.)
   pg_cron job `tronvex-email-notify` then calls the function every
   minute; it no-ops while the queue is empty.

5. **Test** — open tronvex.site/wallet → Profile → Settings →
   Email notifications → **Send test email**. Within ~1 minute the
   email should arrive. Check `email_queue` in Table Editor:
   `status='sent'` + `resend_id`, or `last_error` if something failed
   (rows retry up to 5 times).

Notes: the trigger runs inside the same transaction as the
notification, so email can never block a deposit/withdrawal credit —
a queue failure is swallowed. One email per notification
(unique `notification_id`), Resend idempotency key per queue row.
