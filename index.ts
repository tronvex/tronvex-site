// TRONVEX email notifications (Supabase Edge Function: email-notify)
//
// Sends queued mail from public.email_queue through Resend.
// Queue rows are created by the notifications trigger in
// email-notifications.sql (deposit completed/expired, withdrawal
// processing/completed/cancelled, investment started/completed,
// daily bonus). pg_cron calls this function every minute.
//
// Deploy: Supabase Dashboard > Edge Functions > email-notify,
// paste this file, Verify JWT: OFF (the function itself only
// accepts the service_role key, which cron sends from Vault).
// Secrets (Dashboard > Edge Functions > Secrets, never in code):
//   RESEND_API_KEY   Resend API key with sending access
//   EMAIL_FROM       optional, default "TRONVEX <noreply@tronvex.site>"
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";

type QueueRow = {
  id: string;
  user_id: string;
  email: string;
  uid: string | null;
  name: string | null;
  event: string;
  title: string;
  body: string;
  amount: number | string | null;
  attempts: number;
  created_at: string;
};

const EVENT_META: Record<
  string,
  { emoji: string; heading: string; subject: string; sign: string }
> = {
  deposit_completed: {
    emoji: "✅",
    heading: "Deposit successful",
    subject: "✅ Deposit successful",
    sign: "+",
  },
  deposit_expired: {
    emoji: "⏰",
    heading: "Deposit expired",
    subject: "⏰ Deposit expired — create a new order",
    sign: "",
  },
  withdrawal_processing: {
    emoji: "⏳",
    heading: "Withdrawal processing",
    subject: "⏳ Withdrawal processing",
    sign: "",
  },
  withdrawal_completed: {
    emoji: "✅",
    heading: "Withdrawal successful",
    subject: "✅ Withdrawal successful",
    sign: "",
  },
  withdrawal_cancelled: {
    emoji: "↩️",
    heading: "Withdrawal cancelled",
    subject: "↩️ Withdrawal cancelled — refunded",
    sign: "+",
  },
  invest_started: {
    emoji: "📈",
    heading: "Investment started",
    subject: "📈 Investment started",
    sign: "",
  },
  invest_completed: {
    emoji: "✅",
    heading: "Investment completed",
    subject: "✅ Investment completed",
    sign: "+",
  },
  bonus: {
    emoji: "🎁",
    heading: "Daily bonus",
    subject: "🎁 Daily bonus credited",
    sign: "+",
  },
  test: {
    emoji: "✅",
    heading: "Email notifications are on",
    subject: "✅ TRONVEX email notifications are on",
    sign: "",
  },
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtAmount(amount: number | string | null): string | null {
  if (amount === null || amount === undefined || amount === "") return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  // Trim trailing zeros: 10.074200 -> 10.0742, 5.000000 -> 5
  return n.toFixed(6).replace(/\.?0+$/, "");
}

function renderEmail(row: QueueRow): { subject: string; html: string; text: string } {
  const meta = EVENT_META[row.event] ?? {
    emoji: "🔔",
    heading: row.title.replace(/^[^\p{L}\p{N}]+/u, "").trim() || "TRONVEX update",
    subject: row.title,
    sign: "",
  };
  const amount = fmtAmount(row.amount);
  const amountLine = amount ? `${meta.sign}${amount} USDT` : null;
  const subject = amountLine && row.event !== "deposit_expired"
    ? `${meta.subject} — ${amountLine}`
    : meta.subject;
  const name = (row.name ?? "").trim();
  const greeting = name ? `Hello ${name},` : "Hello,";
  const uidLine = row.uid ? `UID: ${row.uid}` : null;

  const text = [
    "TRONVEX",
    "",
    `${meta.emoji} ${meta.heading}`,
    ...(amountLine ? [amountLine] : []),
    "",
    greeting,
    row.body,
    ...(uidLine ? ["", uidLine] : []),
    "",
    "Open TRONVEX: https://tronvex.site/wallet/",
    "",
    "TRONVEX will never ask for your password or verification code.",
    "© TRONVEX. Secure by design.",
  ].join("\n");

  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:32px 16px;background:#07110e;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:440px;margin:0 auto;background:#0e1b16;border:1px solid #1e3329;border-radius:24px;padding:36px 28px;text-align:center">
<div style="font-size:15px;font-weight:800;letter-spacing:4px;color:#2fbf93">TRONVEX</div>
<div style="font-size:40px;margin:22px 0 6px">${meta.emoji}</div>
<h1 style="margin:0 0 8px;font-size:24px;color:#ffffff">${escapeHtml(meta.heading)}</h1>
${amountLine ? `<div style="font-size:30px;font-weight:800;color:#2fbf93;margin:10px 0 4px">${escapeHtml(amountLine)}</div>` : ""}
<p style="margin:14px 0 0;font-size:15px;line-height:1.6;color:#9db8ab">${escapeHtml(greeting)}<br>${escapeHtml(row.body)}</p>
${uidLine ? `<div style="margin:22px auto 0;padding:12px 16px;background:#123528;border:1px solid #1e4a38;border-radius:14px;font-size:14px;font-weight:700;letter-spacing:1px;color:#ffffff">${escapeHtml(uidLine)}</div>` : ""}
<a href="https://tronvex.site/wallet/" style="display:block;margin:24px auto 0;padding:15px 20px;background:#26a17b;border-radius:14px;color:#ffffff;font-size:16px;font-weight:800;text-decoration:none">Open TRONVEX</a>
<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#7d968a">TRONVEX will never ask for your password or verification code.<br>Turn email updates off anytime in Profile &rarr; Settings.</p>
</div>
<p style="text-align:center;font-size:12px;color:#5c7266;margin:18px 0 0">&copy; TRONVEX. Secure by design.</p>
</body></html>`;

  return { subject, html, text };
}

Deno.serve(async (req: Request) => {
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const auth = req.headers.get("Authorization") ?? "";
  if (!serviceKey || auth !== `Bearer ${serviceKey}`) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const resendKey = Deno.env.get("RESEND_API_KEY");
  if (!resendKey) {
    // Leave rows queued; they send once the secret is added.
    return Response.json(
      { ok: false, error: "RESEND_API_KEY secret not set" },
      { status: 500 },
    );
  }
  const from = Deno.env.get("EMAIL_FROM") ?? "TRONVEX <noreply@tronvex.site>";

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey);

  const { data: claimed, error: claimError } = await supabase.rpc(
    "claim_email_queue",
    { p_limit: 20 },
  );
  if (claimError) {
    return Response.json(
      { ok: false, error: `claim failed: ${claimError.message}` },
      { status: 500 },
    );
  }

  const rows = (claimed ?? []) as QueueRow[];
  let sent = 0;
  let failed = 0;

  for (const row of rows) {
    const { subject, html, text } = renderEmail(row);
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
          // Same queue row retried = same key, Resend dedupes.
          "Idempotency-Key": `tronvex-email-${row.id}`,
        },
        body: JSON.stringify({ from, to: [row.email], subject, html, text }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          `Resend ${res.status}: ${payload?.message ?? JSON.stringify(payload).slice(0, 200)}`,
        );
      }
      await supabase
        .from("email_queue")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          resend_id: payload?.id ?? null,
          last_error: null,
        })
        .eq("id", row.id);
      sent++;
    } catch (error) {
      const attempts = (row.attempts ?? 0) + 1;
      await supabase
        .from("email_queue")
        .update({
          status: attempts >= 5 ? "failed" : "pending",
          attempts,
          claimed_at: null,
          last_error: error instanceof Error ? error.message : String(error),
        })
        .eq("id", row.id);
      failed++;
    }
  }

  return Response.json({ ok: true, claimed: rows.length, sent, failed });
});
