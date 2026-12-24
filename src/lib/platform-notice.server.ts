// Sends the one-time "we moved" notice (src/lib/email/platform-move-notice.ts)
// to every member, a small batch per call. The send log is the memory: an
// address that already has a "sent" row is never sent again, so a batch can be
// repeated, interrupted or run twice without anyone getting two copies.
import {
  PLATFORM_MOVE_NOTICE_LABEL,
  PLATFORM_MOVE_REPLY_TO,
  PLATFORM_MOVE_SUBJECT,
  platformNoticeRecipients,
  renderPlatformMoveNoticeHtml,
  renderPlatformMoveNoticeText,
  type NoticeAccount,
} from "@/lib/email/platform-move-notice";

/** The database API returns at most 1000 rows per request; every list here is read in pages. */
const PAGE = 1000;
/** An address the email service itself keeps refusing is left alone after this many tries. */
const MAX_TRIES = 3;
/**
 * Only a refusal of that one address counts as a try (the service answers 400
 * or 409). An outage, a throttle or missing settings fails every address
 * alike and must not use up anyone's tries.
 */
export function isAddressRefusal(errorMessage: string | null | undefined): boolean {
  return /\((400|409), /.test(errorMessage ?? "");
}
export const NOTICE_BATCH_SIZE = 25;

async function allAccounts(): Promise<NoticeAccount[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const closed = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("user_id")
      .not("deactivated_at", "is", null)
      .order("user_id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read closed accounts: ${error.message}`);
    for (const row of data ?? []) closed.add(row.user_id);
    if ((data ?? []).length < PAGE) break;
  }
  const accounts: NoticeAccount[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: PAGE });
    if (error) throw new Error(`Could not read accounts: ${error.message}`);
    for (const u of data.users) {
      accounts.push({
        id: u.id,
        email: u.email,
        confirmed: Boolean(u.email_confirmed_at),
        closed: closed.has(u.id),
      });
    }
    if (data.users.length < PAGE) break;
  }
  return accounts;
}

/** Addresses to skip: already sent, opted out or bounced, or refused too often. */
async function addressesToSkip(): Promise<{
  skip: Set<string>;
  sent: number;
  undeliverable: Set<string>;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const skip = new Set<string>();
  const failures = new Map<string, number>();
  let sent = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from("email_send_log")
      .select("recipient_email, status, error_message")
      .eq("template_name", PLATFORM_MOVE_NOTICE_LABEL)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read the send log: ${error.message}`);
    for (const row of data ?? []) {
      const email = row.recipient_email.trim().toLowerCase();
      if (row.status === "sent") {
        if (!skip.has(email)) sent++;
        skip.add(email);
      } else if (isAddressRefusal(row.error_message)) {
        failures.set(email, (failures.get(email) ?? 0) + 1);
      }
    }
    if ((data ?? []).length < PAGE) break;
  }
  const undeliverable = new Set<string>();
  for (const [email, tries] of failures) {
    if (tries >= MAX_TRIES && !skip.has(email)) {
      skip.add(email);
      undeliverable.add(email);
    }
  }
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from("suppressed_emails")
      .select("email")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read opt-outs: ${error.message}`);
    for (const row of data ?? []) skip.add(row.email.trim().toLowerCase());
    if ((data ?? []).length < PAGE) break;
  }
  return { skip, sent, undeliverable };
}

export async function platformNoticeStatus(): Promise<{
  sent: number;
  remaining: number;
  undeliverable: number;
}> {
  const [accounts, { skip, sent, undeliverable }] = await Promise.all([
    allAccounts(),
    addressesToSkip(),
  ]);
  return {
    sent,
    remaining: platformNoticeRecipients(accounts, skip).length,
    undeliverable: undeliverable.size,
  };
}

async function sendOne(to: string, label: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { sendSesEmail } = await import("@/lib/email/ses.server");
  let status = "sent";
  let errorMessage: string | null = null;
  try {
    await sendSesEmail({
      to,
      subject: PLATFORM_MOVE_SUBJECT,
      html: renderPlatformMoveNoticeHtml(),
      text: renderPlatformMoveNoticeText(),
      replyTo: PLATFORM_MOVE_REPLY_TO,
    });
  } catch (err) {
    status = "failed";
    errorMessage = (err instanceof Error ? err.message : "send failed").slice(0, 500);
    console.error("[platform-notice] send failed", { message: errorMessage });
  }
  const { error } = await supabaseAdmin.from("email_send_log").insert({
    message_id: crypto.randomUUID(),
    template_name: label,
    recipient_email: to,
    status,
    error_message: errorMessage,
  });
  // Without the log row the next batch would send this address again: stop rather than risk duplicates.
  if (error)
    throw new Error(
      `The send log could not be written (${error.message}). Stopped to avoid sending anyone a second copy.`,
    );
  return status === "sent";
}

/** A copy for the admin to look at; logged under its own label so it never counts as "sent". */
export async function sendPlatformNoticeTest(to: string): Promise<boolean> {
  return sendOne(to.trim(), `${PLATFORM_MOVE_NOTICE_LABEL}_test`);
}

export async function sendPlatformNoticeBatch(): Promise<{
  sent: number;
  failed: number;
  remaining: number;
}> {
  const [accounts, { skip }] = await Promise.all([allAccounts(), addressesToSkip()]);
  const pending = platformNoticeRecipients(accounts, skip);
  const batch = pending.slice(0, NOTICE_BATCH_SIZE);
  let sent = 0;
  let failed = 0;
  for (const to of batch) {
    if (await sendOne(to, PLATFORM_MOVE_NOTICE_LABEL)) sent++;
    else failed++;
  }
  // Failed addresses stay pending until they run out of tries, so recount rather than subtract.
  const after = await platformNoticeStatus();
  return { sent, failed, remaining: after.remaining };
}
