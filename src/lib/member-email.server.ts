// Bulk email to members: storing an uploaded email, fixing its recipient list
// when sending starts, and sending it a small batch per call. Each address has
// one row in member_broadcast_recipients, claimed by exactly one caller, so a
// batch can be repeated, interrupted or run from two tabs without anyone
// getting a second copy. A row left "sending" (the server stopped between the
// mail service accepting it and the row being updated) is never re-sent on its
// own; an admin decides.
import { readAllRows } from "@/lib/paged-read";
import { logEmailDomain } from "@/lib/log-redact";
import { toCsv } from "@/lib/csv";
import {
  MEMBER_EMAIL_BATCH_SIZE,
  MEMBER_EMAIL_LOG_LABEL,
  MEMBER_EMAIL_MAX_TRIES,
  MEMBER_EMAIL_GROUP_MS,
  MEMBER_EMAIL_THROTTLE_WAITS_MS,
  isThrottled,
  OPTED_OUT_NOTE,
  checkEmailHtml,
  classifyFailure,
  cleanSubject,
  emptyCounts,
  failureReason,
  htmlToText,
  isSystemicRefusal,
  memberEmailRecipients,
  type BroadcastCounts,
  type BroadcastStatus,
  type MemberAccount,
  type RecipientStatus,
} from "@/lib/member-email";

const SEND_AT_ONCE = 5;
/** A row still "sending" after this long was interrupted, not in progress. */
const INTERRUPTED_AFTER_SECONDS = 120;
const LIST_PAGE = 100;

async function admin() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

/** Every member address this email may go to, as of now. */
export async function readAudience(): Promise<string[]> {
  const db = await admin();
  const closedRows = await readAllRows((from, to) =>
    db
      .from("profiles")
      .select("user_id")
      .not("deactivated_at", "is", null)
      .order("user_id")
      .range(from, to),
  );
  const closed = new Set(closedRows.map((r) => r.user_id));
  const accounts: MemberAccount[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Could not read accounts: ${error.message}`);
    for (const u of data.users) {
      accounts.push({
        email: u.email,
        confirmed: Boolean(u.email_confirmed_at),
        closed: closed.has(u.id),
      });
    }
    if (data.users.length < 1000) break;
  }
  const optedOut = await readAllRows((from, to) =>
    db.from("suppressed_emails").select("email").order("id").range(from, to),
  );
  return memberEmailRecipients(
    accounts,
    optedOut.map((r) => r.email),
  );
}

async function countsFor(ids: string[]): Promise<Map<string, BroadcastCounts>> {
  const out = new Map<string, BroadcastCounts>(ids.map((id) => [id, emptyCounts()]));
  if (!ids.length) return out;
  const db = await admin();
  const { data, error } = await db.rpc("member_broadcast_counts", { _broadcast_ids: ids });
  if (error) throw new Error(`Could not count recipients: ${error.message}`);
  for (const row of data ?? []) {
    const c = out.get(row.broadcast_id);
    if (!c) continue;
    const n = Number(row.n);
    if (row.status in c) c[row.status as RecipientStatus] = n;
    c.total += n;
  }
  return out;
}

const SUMMARY_COLUMNS = "id, subject, file_name, status, created_at, started_at, finished_at";

export async function listBroadcasts() {
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcasts")
    .select(SUMMARY_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Could not read emails: ${error.message}`);
  const counts = await countsFor((data ?? []).map((b) => b.id));
  return (data ?? []).map((b) => ({
    ...b,
    status: b.status as BroadcastStatus,
    counts: counts.get(b.id) ?? emptyCounts(),
  }));
}

export async function getBroadcast(id: string) {
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcasts")
    .select(`${SUMMARY_COLUMNS}, html`)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not read the email: ${error.message}`);
  if (!data) throw new Error("That email no longer exists.");
  const counts = (await countsFor([id])).get(id) ?? emptyCounts();
  const status = data.status as BroadcastStatus;
  // Before sending, the count is who would get it now; afterwards the list is fixed.
  const audience = status === "draft" ? (await readAudience()).length : counts.total;
  const { count: interrupted } = await db
    .from("member_broadcast_recipients")
    .select("email", { count: "exact", head: true })
    .eq("broadcast_id", id)
    .eq("status", "sending")
    .lt("claimed_at", new Date(Date.now() - INTERRUPTED_AFTER_SECONDS * 1000).toISOString());
  return {
    ...data,
    status,
    counts,
    audience,
    interrupted: interrupted ?? 0,
    report: checkEmailHtml(data.html),
  };
}

export async function createBroadcast(input: {
  subject: string;
  html: string;
  fileName: string | null;
  userId: string;
}) {
  const subject = cleanSubject(input.subject);
  if (!subject) throw new Error("Give the email a subject (up to 200 characters).");
  const report = checkEmailHtml(input.html);
  if (!report.ok) throw new Error(report.errors.join(" "));
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcasts")
    .insert({
      subject,
      html: input.html,
      text_body: htmlToText(input.html),
      file_name: input.fileName ? input.fileName.replace(/[^\w.\- ]+/g, "_").slice(0, 120) : null,
      created_by: input.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not save the email: ${error.message}`);
  return { id: data.id };
}

/** Only an email that has not been sent to anyone can be deleted. */
export async function deleteDraft(id: string) {
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcasts")
    .delete()
    .eq("id", id)
    .eq("status", "draft")
    .select("id");
  if (error) throw new Error(`Could not delete the email: ${error.message}`);
  if (!data?.length) throw new Error("Only an email that has not been sent can be deleted.");
  return { ok: true };
}

async function logSend(
  to: string,
  label: string,
  status: "sent" | "failed",
  errorMessage: string | null,
  broadcastId: string,
) {
  const db = await admin();
  const { error } = await db.from("email_send_log").insert({
    message_id: crypto.randomUUID(),
    template_name: label,
    recipient_email: to,
    status,
    error_message: errorMessage,
    metadata: { broadcast_id: broadcastId },
  });
  if (error) console.error("[member-email] send log insert failed", error.code);
}

/** One copy to the admin's own address. It is not part of the recipient list. */
export async function sendTest(id: string, to: string) {
  const db = await admin();
  const { sendSesEmail } = await import("@/lib/email/ses.server");
  const { data, error } = await db
    .from("member_broadcasts")
    .select("subject, html, text_body")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) throw new Error("That email no longer exists.");
  try {
    await sendSesEmail({
      to,
      subject: `[Test] ${data.subject}`,
      html: data.html,
      text: data.text_body,
    });
  } catch (err) {
    const message = (err instanceof Error ? err.message : "send failed").slice(0, 500);
    await logSend(to, `${MEMBER_EMAIL_LOG_LABEL}_test`, "failed", message, id);
    throw new Error(`The test could not be sent: ${failureReason(classifyFailure(message))}.`);
  }
  await logSend(to, `${MEMBER_EMAIL_LOG_LABEL}_test`, "sent", null, id);
  return { ok: true, to };
}

/**
 * Fixes the recipient list and opens the email for sending. The list is
 * written first and the status flipped last, so a start that fails part-way
 * leaves a draft that can simply be started again.
 */
export async function startBroadcast(id: string, userId: string) {
  const db = await admin();
  const { data: row, error } = await db
    .from("member_broadcasts")
    .select("status")
    .eq("id", id)
    .maybeSingle();
  if (error || !row) throw new Error("That email no longer exists.");
  if (row.status !== "draft") throw new Error("This email has already been started.");
  const audience = await readAudience();
  if (!audience.length) throw new Error("There are no members to send to.");
  for (let i = 0; i < audience.length; i += 500) {
    const { error: insertError } = await db.from("member_broadcast_recipients").upsert(
      audience.slice(i, i + 500).map((email) => ({ broadcast_id: id, email })),
      {
        onConflict: "broadcast_id,email",
        ignoreDuplicates: true,
      },
    );
    if (insertError)
      throw new Error(`Could not prepare the recipient list: ${insertError.message}`);
  }
  const { data: started, error: startError } = await db
    .from("member_broadcasts")
    .update({ status: "sending", started_by: userId, started_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "draft")
    .select("id");
  if (startError) throw new Error(`Could not start sending: ${startError.message}`);
  if (!started?.length) throw new Error("This email has already been started.");
  return { total: audience.length };
}

export interface BatchResult {
  /** What happened to each address in this batch, in order. */
  results: Array<{ email: string; status: "sent" | "failed" | "waiting"; note: string | null }>;
  counts: BroadcastCounts;
  /** Nothing is left to send. */
  done: boolean;
  /** The mail service is not accepting email right now; stop and try again later. */
  paused: string | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function finishIfDone(id: string): Promise<{ counts: BroadcastCounts; done: boolean }> {
  const db = await admin();
  const counts = (await countsFor([id])).get(id) ?? emptyCounts();
  const done = counts.queued === 0 && counts.sending === 0;
  if (done) {
    await db
      .from("member_broadcasts")
      .update({ status: "sent", finished_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "sending");
  }
  return { counts, done };
}

export async function sendBatch(id: string): Promise<BatchResult> {
  const db = await admin();
  const { sendSesEmail } = await import("@/lib/email/ses.server");
  const { data: email, error } = await db
    .from("member_broadcasts")
    .select("subject, html, text_body, status")
    .eq("id", id)
    .maybeSingle();
  if (error || !email) throw new Error("That email no longer exists.");
  if (email.status === "draft") throw new Error("Start the email before sending it.");

  const { data: claimed, error: claimError } = await db.rpc("claim_member_broadcast_batch", {
    _broadcast_id: id,
    _limit: MEMBER_EMAIL_BATCH_SIZE,
  });
  if (claimError) throw new Error(`Could not take the next addresses: ${claimError.message}`);
  const batch = (claimed ?? []).map((r) => r.email);
  const sent: string[] = [];
  const failures: Array<{ email: string; kind: ReturnType<typeof classifyFailure> }> = [];
  let serviceDown = false;

  const sendOne = async (to: string) => {
    let message: string | null = null;
    for (let attempt = 0; ; attempt++) {
      try {
        await sendSesEmail({ to, subject: email.subject, html: email.html, text: email.text_body });
        message = null;
      } catch (err) {
        message = (err instanceof Error ? err.message : "send failed").slice(0, 500);
      }
      // "Too fast" was refused before it was accepted, so trying again cannot send a second copy.
      const wait = MEMBER_EMAIL_THROTTLE_WAITS_MS[attempt];
      if (message === null || !isThrottled(message) || wait === undefined) break;
      await sleep(wait);
    }
    if (message === null) {
      // The mail service has it. If this update fails the row stays "sending" and is never re-sent on its own.
      const { error: markError } = await db
        .from("member_broadcast_recipients")
        .update({ status: "sent", sent_at: new Date().toISOString(), error: null })
        .eq("broadcast_id", id)
        .eq("email", to);
      if (markError) console.error("[member-email] could not mark sent", markError.code);
      await logSend(to, MEMBER_EMAIL_LOG_LABEL, "sent", null, id);
      sent.push(to);
      return;
    }
    const kind = classifyFailure(message);
    console.error("[member-email] send failed", {
      domain: logEmailDomain(to),
      kind,
      message: message.slice(0, 200),
    });
    await logSend(to, MEMBER_EMAIL_LOG_LABEL, "failed", message, id);
    failures.push({ email: to, kind });
    if (kind === "service") serviceDown = true;
  };

  let tried = 0;
  for (; tried < batch.length && !serviceDown; tried += SEND_AT_ONCE) {
    const groupStart = Date.now();
    await Promise.all(batch.slice(tried, tried + SEND_AT_ONCE).map(sendOne));
    // stay under the mail service's sends-per-second cap
    const left = MEMBER_EMAIL_GROUP_MS - (Date.now() - groupStart);
    if (left > 0 && !serviceDown) await sleep(left);
  }
  const untried = batch.slice(tried);

  const systemic = isSystemicRefusal(
    sent.length,
    failures.filter((f) => f.kind === "address").length,
  );
  const results: BatchResult["results"] = sent.map((to) => ({
    email: to,
    status: "sent" as const,
    note: null,
  }));
  const backToQueue = async (to: string, note: string | null) => {
    await db
      .from("member_broadcast_recipients")
      .update({ status: "queued", claimed_at: null, error: note })
      .eq("broadcast_id", id)
      .eq("email", to)
      .eq("status", "sending");
    results.push({ email: to, status: "waiting", note });
  };
  const tries = new Map<string, number>();
  let heldBack = 0;
  if (failures.length) {
    const { data: rows } = await db
      .from("member_broadcast_recipients")
      .select("email, tries")
      .eq("broadcast_id", id)
      .in(
        "email",
        failures.map((f) => f.email),
      );
    for (const r of rows ?? []) tries.set(r.email, r.tries);
  }
  for (const f of failures) {
    const note = failureReason(f.kind);
    // An opt-out is certain. A rejection is final when the rest of the batch got through, or once
    // the same address has been refused several times (so a tail of bad addresses cannot loop forever).
    const final =
      f.kind === "opted_out" ||
      (f.kind === "address" && (!systemic || (tries.get(f.email) ?? 0) >= MEMBER_EMAIL_MAX_TRIES));
    if (!final) {
      await backToQueue(f.email, note);
      heldBack++;
      continue;
    }
    await db
      .from("member_broadcast_recipients")
      .update({ status: "failed", error: note })
      .eq("broadcast_id", id)
      .eq("email", f.email);
    results.push({ email: f.email, status: "failed", note });
  }
  // Hand back what this call claimed but did not try, so nothing is left "sending".
  for (const to of untried) await backToQueue(to, null);

  const paused = serviceDown
    ? "The mail service is not accepting email right now. Nobody was skipped: press Continue sending in a few minutes."
    : systemic && heldBack > 0
      ? "The mail service refused every address in the last batch. That usually means the sending account is limited (still in test mode, or today's sending limit is used up), not that the addresses are bad. Nobody was skipped: fix the account, then press Continue sending."
      : null;
  results.sort((a, b) => a.email.localeCompare(b.email));
  const { counts, done } = await finishIfDone(id);
  return { results, counts, done: done && !paused, paused };
}

/** Puts addresses that were cut off mid-send back in the queue. They may already have received the email. */
export async function requeueInterrupted(id: string) {
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcast_recipients")
    .update({ status: "queued", claimed_at: null })
    .eq("broadcast_id", id)
    .eq("status", "sending")
    .lt("claimed_at", new Date(Date.now() - INTERRUPTED_AFTER_SECONDS * 1000).toISOString())
    .select("email");
  if (error) throw new Error(`Could not put them back: ${error.message}`);
  return { requeued: data?.length ?? 0 };
}

/** Queues failed addresses for another try. Opt-outs stay failed: those people asked not to be emailed. */
export async function retryFailed(id: string) {
  const db = await admin();
  const { data, error } = await db
    .from("member_broadcast_recipients")
    // one more try each: a second refusal is final straight away, without the "whole batch refused" pause
    .update({ status: "queued", claimed_at: null, tries: MEMBER_EMAIL_MAX_TRIES - 1 })
    .eq("broadcast_id", id)
    .eq("status", "failed")
    .neq("error", OPTED_OUT_NOTE)
    .select("email");
  if (error) throw new Error(`Could not queue them again: ${error.message}`);
  if (data?.length) {
    await db
      .from("member_broadcasts")
      .update({ status: "sending", finished_at: null })
      .eq("id", id)
      .eq("status", "sent");
  }
  return { requeued: data?.length ?? 0 };
}

export async function listRecipients(
  id: string,
  opts: { status: RecipientStatus | null; search: string; page: number },
) {
  const db = await admin();
  let q = db
    .from("member_broadcast_recipients")
    .select("email, status, error, sent_at", { count: "exact" })
    .eq("broadcast_id", id);
  if (opts.status) q = q.eq("status", opts.status);
  // Letters an address can hold; anything else (including pattern characters) is dropped.
  const term = opts.search
    .toLowerCase()
    .replace(/[^a-z0-9@.+-]/g, "")
    .slice(0, 80);
  if (term) q = q.ilike("email", `%${term}%`);
  const from = Math.max(0, opts.page) * LIST_PAGE;
  const { data, error, count } = await q.order("email").range(from, from + LIST_PAGE - 1);
  if (error) throw new Error(`Could not read the list: ${error.message}`);
  return {
    rows: (data ?? []).map((r) => ({ ...r, status: r.status as RecipientStatus })),
    total: count ?? 0,
    pageSize: LIST_PAGE,
  };
}

export async function recipientsCsv(id: string) {
  const db = await admin();
  const rows = await readAllRows((from, to) =>
    db
      .from("member_broadcast_recipients")
      .select("email, status, sent_at, error")
      .eq("broadcast_id", id)
      .order("email")
      .range(from, to),
  );
  return toCsv(
    ["email", "result", "sent_at", "note"],
    rows.map((r) => [r.email, r.status, r.sent_at ?? "", r.error ?? ""]),
  );
}
