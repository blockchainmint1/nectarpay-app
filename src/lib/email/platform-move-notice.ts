// One-time notice to every member after NectarPay moved to its own servers:
// sign-in sessions and authenticator (2FA) enrolments did not come across, so
// members sign in again and set 2FA up again. Pure: no server imports, so the
// admin preview, the sender and the tests all render the same email.

export const PLATFORM_MOVE_NOTICE_LABEL = "platform_move_notice";
export const PLATFORM_MOVE_SUBJECT = "NectarPay has moved to a new home: two quick steps for you";
// Replies go to the sending address, which nobody reads; the email sends people to the Help page instead.
export const PLATFORM_MOVE_REPLY_TO = "noreply@nectar-pay.com";
export const PLATFORM_MOVE_HELP_URL = "https://app.nectar-pay.com/help";

const APP = "https://app.nectar-pay.com";
const NAVY = "#0D1B33";
const AMBER = "#F6A21E";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface Step {
  title: string;
  body: string;
}

const STEPS: Step[] = [
  {
    title: "Sign in again",
    body: "Everyone was signed out during the move. Sign in on each phone, tablet and computer you use, the same way you always have: emailed code, Google or your wallet.",
  },
  {
    title: "Set up two-factor authentication again",
    body: "If you protected your account with an authenticator app, that link did not come across. Open Account, choose Two-factor authentication and press Enable 2FA, then delete the old NectarPay entry from your authenticator app.",
  },
  {
    title: "Check your POS terminals",
    body: "Paired terminals should keep taking payments. If one shows a sign-in or pairing screen, sign in or pair it again from Terminals in your dashboard.",
  },
];

const UNCHANGED: string[] = [
  "Your stores, sales history, customers and settings",
  "Where your money goes: payments still land directly in your own wallets",
  "Your API keys, webhooks and shop plugins",
];

function stepRow(n: number, step: Step): string {
  return `<tr>
          <td valign="top" width="44" style="padding:0 0 22px;">
            <div style="width:32px;height:32px;border-radius:16px;background:${AMBER};color:${NAVY};font-size:15px;line-height:32px;font-weight:900;text-align:center;">${n}</div>
          </td>
          <td valign="top" style="padding:0 0 22px;">
            <div style="font-size:16px;line-height:1.35;font-weight:800;color:${NAVY};">${escapeHtml(step.title)}</div>
            <div style="margin-top:5px;font-size:14px;line-height:1.6;color:#4B5563;">${escapeHtml(step.body)}</div>
          </td>
        </tr>`;
}

function unchangedRow(text: string): string {
  return `<tr>
              <td valign="top" width="26" style="padding:5px 0;font-size:14px;line-height:1.5;font-weight:900;color:#B96A00;">&#10003;</td>
              <td valign="top" style="padding:5px 0;font-size:14px;line-height:1.5;color:#3F4656;">${escapeHtml(text)}</td>
            </tr>`;
}

export function renderPlatformMoveNoticeHtml(): string {
  const preheader =
    "Your stores, sales and settings are safe. Please sign in again and set up two-factor authentication once more.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escapeHtml(PLATFORM_MOVE_SUBJECT)}</title></head>
<body style="margin:0;padding:0;background:#F4F1EA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#2B3242;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#F4F1EA;"><tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #E7E1D2;border-radius:12px;overflow:hidden;">
      <tr><td style="background:${NAVY};padding:26px 32px;border-bottom:4px solid ${AMBER};">
        <div style="font-size:24px;line-height:1;font-weight:900;color:#ffffff;">Nectar<span style="color:${AMBER};">Pay</span></div>
        <div style="margin-top:8px;font-size:12px;line-height:1.4;color:#B7C0D4;">Honest money &middot; Real merchants</div>
      </td></tr>
      <tr><td style="background:${NAVY};padding:34px 32px 38px;">
        <div style="font-size:12px;line-height:1.4;font-weight:800;letter-spacing:1.5px;color:${AMBER};">PLATFORM UPDATE</div>
        <h1 style="margin:10px 0 12px;font-size:32px;line-height:1.15;font-weight:900;color:#ffffff;">We&rsquo;ve moved to a new home</h1>
        <p style="margin:0;font-size:16px;line-height:1.6;color:#D5DBE8;">NectarPay now runs on our own, faster and more secure servers. Everything you built came with us. Two things did not make the trip, and they take a minute to put back.</p>
      </td></tr>
      <tr><td style="padding:34px 32px 8px;background:#ffffff;">
        <div style="font-size:12px;line-height:1.4;font-weight:800;letter-spacing:1.5px;color:#B96A00;">WHAT YOU NEED TO DO</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin-top:18px;">
        ${STEPS.map((s, i) => stepRow(i + 1, s)).join("\n        ")}
        </table>
        <div style="margin:6px 0 0;text-align:center;">
          <a href="${APP}/auth" style="display:inline-block;padding:15px 30px;border-radius:8px;background:${AMBER};color:${NAVY};font-size:16px;font-weight:800;text-decoration:none;">Sign in to NectarPay</a>
        </div>
        <p style="margin:12px 0 0;text-align:center;font-size:12px;line-height:1.5;color:#6A7182;">Or go to <a href="${APP}" style="color:#B96A00;text-decoration:none;">app.nectar-pay.com</a> in your browser.</p>
      </td></tr>
      <tr><td style="padding:26px 32px 6px;background:#ffffff;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#FFF8E8;border:1px solid #F2D7A3;border-radius:10px;">
          <tr><td style="padding:20px 22px;">
            <div style="font-size:12px;line-height:1.4;font-weight:800;letter-spacing:1.5px;color:#B96A00;">WHAT STAYED EXACTLY THE SAME</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin-top:10px;">
            ${UNCHANGED.map(unchangedRow).join("\n            ")}
            </table>
          </td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:20px 32px 6px;background:#ffffff;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#F3F5F9;border-left:4px solid ${NAVY};">
          <tr><td style="padding:16px 18px;font-size:13px;line-height:1.6;color:#3F4656;"><strong style="color:${NAVY};">Stay safe.</strong> We will never ask for your recovery phrase, private keys or sign-in codes, by email, text or chat. Always check that the address bar says <strong style="color:${NAVY};">app.nectar-pay.com</strong> before you sign in.</td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:22px 32px 34px;background:#ffffff;">
        <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#4B5563;">If anything looks different or does not work the way it used to, please tell us at <a href="${PLATFORM_MOVE_HELP_URL}" style="color:#B45309;font-weight:700;text-decoration:underline;">app.nectar-pay.com/help</a>. Every report helps, and a real person reads each one. Replies to this email are not read.</p>
        <p style="margin:0;font-size:14px;line-height:1.6;color:#4B5563;">Thank you for your patience, and for building honest payments with us.</p>
        <p style="margin:14px 0 0;font-size:14px;line-height:1.6;font-weight:800;color:${NAVY};">The NectarPay team</p>
      </td></tr>
      <tr><td style="padding:20px 28px;background:#FAF8F3;border-top:1px solid #E7E1D2;text-align:center;">
        <p style="margin:0 0 7px;font-size:12px;line-height:1.5;color:#6A7182;">You are receiving this service notice because you have a NectarPay account.</p>
        <p style="margin:0 0 7px;font-size:12px;color:#6A7182;">Part of the <a href="https://honest.money" style="color:#B96A00;text-decoration:none;">honest.money ecosystem</a></p>
        <p style="margin:0;font-size:11px;color:#6A7182;"><a href="${APP}/terms" style="color:#6A7182;">Terms</a> &nbsp;&middot;&nbsp; <a href="${APP}/privacy" style="color:#6A7182;">Privacy</a> &nbsp;&middot;&nbsp; <a href="${APP}/help" style="color:#6A7182;">Help</a></p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

export function renderPlatformMoveNoticeText(): string {
  return [
    "NectarPay has moved to a new home",
    "",
    "NectarPay now runs on our own, faster and more secure servers. Everything you built came with us. Two things did not make the trip, and they take a minute to put back.",
    "",
    "WHAT YOU NEED TO DO",
    ...STEPS.flatMap((s, i) => ["", `${i + 1}. ${s.title}`, `   ${s.body}`]),
    "",
    `Sign in: ${APP}/auth`,
    "",
    "WHAT STAYED EXACTLY THE SAME",
    ...UNCHANGED.map((u) => `- ${u}`),
    "",
    "STAY SAFE",
    "We will never ask for your recovery phrase, private keys or sign-in codes, by email, text or chat. Always check that the address bar says app.nectar-pay.com before you sign in.",
    "",
    `If anything looks different or does not work the way it used to, please tell us at ${PLATFORM_MOVE_HELP_URL}. A real person reads each one. Replies to this email are not read.`,
    "",
    "Thank you for your patience, and for building honest payments with us.",
    "The NectarPay team",
    "",
    "You are receiving this service notice because you have a NectarPay account.",
  ].join("\n");
}

/** Addresses that are not a real inbox: wallet sign-ins get a made-up one. */
const SYNTHETIC_DOMAINS = ["wallet.payhme.local"];

export interface NoticeAccount {
  id: string;
  email: string | null | undefined;
  confirmed: boolean;
  closed: boolean;
}

/**
 * Who gets the notice: confirmed, open accounts with a real address, once per
 * address, skipping anyone it already reached. Order is stable (by address)
 * so batches resume where the last one stopped.
 */
export function platformNoticeRecipients(
  accounts: NoticeAccount[],
  alreadySent: Iterable<string>,
): string[] {
  const done = new Set(Array.from(alreadySent, (e) => e.trim().toLowerCase()));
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
    if (done.has(email)) continue;
    out.add(email);
  }
  return Array.from(out).sort();
}
