// Bulk email to members (Admin -> Member emails): the rules shared by the admin
// page, the server and the tests. Pure: no server imports.

export const MEMBER_EMAIL_MAX_BYTES = 500_000;
export const MEMBER_EMAIL_BATCH_SIZE = 25;
/** An address refused this many times is given up on even when whole batches are being refused. */
/**
 * Addresses go out five at a time and each five takes at least this long, about eight a second.
 * Mail services cap sends per second; a new SES production account allows 14.
 */
export const MEMBER_EMAIL_GROUP_MS = 600;
/** How long to wait before trying an address again after "too fast", per attempt. */
export const MEMBER_EMAIL_THROTTLE_WAITS_MS = [1500, 3000];

/** True when the mail service said "too many at once", which a short wait fixes. */
export function isThrottled(message: string): boolean {
  return /\(429,|TooManyRequests|Throttl/i.test(message);
}

export const MEMBER_EMAIL_MAX_TRIES = 3;
/** A batch in which this many addresses are refused and none accepted is an account problem, not bad addresses. */
export const MEMBER_EMAIL_SYSTEMIC_REFUSALS = 5;
/** Replies go to the sending address, which nobody reads. */
export const MEMBER_EMAIL_SENDER = "noreply@nectar-pay.com";
export const MEMBER_EMAIL_LOG_LABEL = "member_broadcast";

/** Our own addresses: links anywhere else are shown to the admin as a warning before sending. */
const OWN_HOSTS = ["nectar-pay.com", "honest.money"];

export type RecipientStatus = "queued" | "sending" | "sent" | "failed";
export type BroadcastStatus = "draft" | "sending" | "sent";
export type BroadcastCounts = Record<RecipientStatus, number> & { total: number };

export function emptyCounts(): BroadcastCounts {
  return { queued: 0, sending: 0, sent: 0, failed: 0, total: 0 };
}

export interface EmailHtmlReport {
  ok: boolean;
  /** Reasons the file cannot be sent. */
  errors: string[];
  /** Things to look at before sending; they do not block. */
  warnings: string[];
  /** The file's <title>, offered as the subject. */
  title: string;
  /** Every site the email links to, most-linked first. */
  linkHosts: string[];
  bytes: number;
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isOwnHost(host: string): boolean {
  return OWN_HOSTS.some((own) => host === own || host.endsWith(`.${own}`));
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;|&#160;|&#xa0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&copy;/gi, "(c)")
    .replace(/&check;/gi, "✓")
    .replace(/&bull;/gi, "•")
    .replace(/&middot;/gi, "·")
    .replace(/&rarr;/gi, "→")
    .replace(/&mdash;/gi, "-")
    .replace(/&ndash;/gi, "-")
    .replace(/&hellip;/gi, "...")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)));
}

/**
 * Checks an uploaded email file. Mail apps ignore scripts and forms, but a file
 * carrying them is either a mistake or an attack, so it is refused outright.
 */
export function checkEmailHtml(html: string): EmailHtmlReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const bytes = new TextEncoder().encode(html).length;
  const title = decodeEntities(
    (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " "),
  ).trim();

  if (!html.trim()) errors.push("The file is empty.");
  if (bytes > MEMBER_EMAIL_MAX_BYTES) {
    errors.push(
      `The file is ${Math.round(bytes / 1000)} KB; the limit is ${MEMBER_EMAIL_MAX_BYTES / 1000} KB.`,
    );
  }
  const banned: Array<[RegExp, string]> = [
    [/<script[\s>]/i, "a script"],
    [/<iframe[\s>]/i, "an embedded frame"],
    [/<(object|embed|applet)[\s>]/i, "an embedded object"],
    [/<form[\s>]/i, "a form"],
    [/<base[\s>]/i, "a <base> tag, which redirects every link"],
    [/<meta[^>]+http-equiv\s*=\s*["']?refresh/i, "an automatic redirect"],
    [/<link[^>]+rel\s*=\s*["']?stylesheet/i, "an outside stylesheet"],
    [/<[a-z][^>]*\son[a-z]+\s*=/i, "a script attribute (such as onclick)"],
    [/(href|src|action)\s*=\s*["']?\s*(javascript|vbscript|data:text\/html)/i, "a script link"],
  ];
  for (const [pattern, what] of banned) {
    if (pattern.test(html)) errors.push(`The file contains ${what}, which an email must not have.`);
  }
  if (html.trim() && !htmlToText(html).trim()) errors.push("The file has no readable text.");

  const counts = new Map<string, number>();
  let insecure = 0;
  let unreadable = 0;
  for (const m of html.matchAll(/<a\b[^>]*\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const url = decodeEntities((m[1] ?? m[2] ?? "").trim());
    if (!url || url.startsWith("#") || /^mailto:|^tel:/i.test(url)) continue;
    const host = hostOf(url);
    if (!host) {
      unreadable++;
      continue;
    }
    if (url.toLowerCase().startsWith("http://")) insecure++;
    counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  const linkHosts = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([host]) => host);
  const outside = linkHosts.filter((h) => !isOwnHost(h));
  if (outside.length)
    warnings.push(
      `Links go to sites that are not NectarPay's: ${outside.join(", ")}. Check each one is intended.`,
    );
  if (insecure)
    warnings.push(
      `${insecure} link${insecure === 1 ? " is" : "s are"} not secure (http instead of https).`,
    );
  if (unreadable)
    warnings.push(
      `${unreadable} link${unreadable === 1 ? " has" : "s have"} an address that could not be read.`,
    );
  if (/<img\b[^>]*\ssrc\s*=\s*["']?https?:/i.test(html)) {
    warnings.push(
      "The email loads pictures from the internet. Many mail apps hide those until the reader allows them.",
    );
  }
  if (!title) warnings.push("The file has no <title>, so type the subject yourself.");

  return { ok: errors.length === 0, errors, warnings, title, linkHosts, bytes };
}

/** A plain-text version of an HTML email, for mail apps that do not show HTML. Links keep their address. */
export function htmlToText(html: string): string {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const text = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, "")
    // the hidden inbox-preview line is not part of the message
    .replace(/<(div|span|p)\b[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(
      /<a\b[^>]*\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, d: string, s: string, inner: string) => {
        const url = (d ?? s ?? "").trim();
        const label = inner
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!/^https?:/i.test(url)) return label;
        const bare = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
        return !label || label === url || label === bare ? url : `${label} (${url})`;
      },
    )
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|tr|table|h[1-6]|li|ul|ol|section|header|footer|blockquote)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");
  const lines = decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim());
  // A step number or tick that sat in its own table cell joins the text it belongs to: "1. Sign in again".
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const marker = /^(\d{1,2}|[✓✔•])$/.exec(lines[i]);
    if (marker) {
      let j = i + 1;
      while (j < lines.length && !lines[j]) j++;
      if (j < lines.length) {
        out.push(`${marker[1]}${/\d/.test(marker[1]) ? "." : ""} ${lines[j]}`);
        i = j;
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A subject line fit to send: one line, trimmed, not empty, not overlong. */
export function cleanSubject(subject: string): string | null {
  const s = subject
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length >= 1 && s.length <= 200 ? s : null;
}

export interface MemberAccount {
  email: string | null | undefined;
  confirmed: boolean;
  closed: boolean;
}

/** Wallet sign-ins carry a made-up address that no inbox owns. */
const SYNTHETIC_DOMAINS = ["wallet.payhme.local"];

/**
 * Who a member email goes to: confirmed, open accounts with a real address
 * that has not opted out, once per address, in a stable order.
 */
export function memberEmailRecipients(
  accounts: MemberAccount[],
  optedOut: Iterable<string> = [],
): string[] {
  const skip = new Set(Array.from(optedOut, (e) => e.trim().toLowerCase()));
  const out = new Set<string>();
  for (const a of accounts) {
    const email = (a.email ?? "").trim().toLowerCase();
    if (!email || !a.confirmed || a.closed) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    const domain = email.slice(email.lastIndexOf("@") + 1);
    if (
      SYNTHETIC_DOMAINS.includes(domain) ||
      domain.endsWith(".local") ||
      domain.endsWith(".invalid")
    )
      continue;
    if (skip.has(email)) continue;
    out.add(email);
  }
  return Array.from(out).sort();
}

export type FailureKind = "opted_out" | "address" | "service";

/**
 * Why a send failed. The mail service answers 400 both for one bad address and
 * for trouble with the whole account (sandbox, daily quota, sending paused),
 * so the status alone decides nothing:
 * - opted_out: our own opt-out list refused it. Certain and final.
 * - address: the service rejected this message. Final, unless the whole batch
 *   was rejected (see isSystemicRefusal).
 * - service: anything else (account limits, outage, throttling, missing
 *   settings). Never final: the address stays waiting.
 */
export function classifyFailure(errorMessage: string | null | undefined): FailureKind {
  const m = errorMessage ?? "";
  if (/recipient_suppressed/.test(m)) return "opted_out";
  if (/\((400|409), (MessageRejected|BadRequestException|send_rejected)\)/.test(m))
    return "address";
  return "service";
}

/** Every address refused and none accepted: the account is limited, the addresses are not all bad. */
export function isSystemicRefusal(accepted: number, addressRefusals: number): boolean {
  return accepted === 0 && addressRefusals >= MEMBER_EMAIL_SYSTEMIC_REFUSALS;
}

/** What the admin reads next to an address. Never includes the mail service's raw reply. */
export const OPTED_OUT_NOTE = "Opted out or bounced before";
export function failureReason(kind: FailureKind): string {
  if (kind === "opted_out") return OPTED_OUT_NOTE;
  if (kind === "address") return "Refused by the mail service";
  return "Mail service unavailable";
}

export function percentDone(c: BroadcastCounts): number {
  return c.total === 0 ? 0 : Math.floor(((c.sent + c.failed) / c.total) * 100);
}
