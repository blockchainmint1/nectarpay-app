import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  MEMBER_EMAIL_GROUP_MS,
  MEMBER_EMAIL_MAX_BYTES,
  MEMBER_EMAIL_SENDER,
  OPTED_OUT_NOTE,
  checkEmailHtml,
  classifyFailure,
  cleanSubject,
  failureReason,
  htmlToText,
  isThrottled,
  isSystemicRefusal,
  memberEmailRecipients,
  percentDone,
  type MemberAccount,
} from "./member-email";

const doc = (body: string, head = "<title>Hello members</title>") =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe("member email: checking an uploaded file", () => {
  it("accepts a plain HTML email and offers its title as the subject", () => {
    const r = checkEmailHtml(doc('<p>Hi</p><a href="https://app.nectar-pay.com/auth">Sign in</a>'));
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.title).toBe("Hello members");
    expect(r.linkHosts).toEqual(["app.nectar-pay.com"]);
  });

  it.each([
    ["a script", "<script>alert(1)</script><p>x</p>"],
    ["a script", '<SCRIPT src="https://evil.example/x.js"></SCRIPT><p>x</p>'],
    ["an embedded frame", '<iframe src="https://evil.example"></iframe><p>x</p>'],
    ["an embedded object", '<object data="x"></object><p>x</p>'],
    ["a form", '<form action="https://evil.example"><input name="code"></form><p>x</p>'],
    ["a <base> tag", '<base href="https://evil.example/"><p>x</p>'],
    [
      "an automatic redirect",
      '<meta http-equiv="refresh" content="0;url=https://evil.example"><p>x</p>',
    ],
    ["an outside stylesheet", '<link rel="stylesheet" href="https://evil.example/a.css"><p>x</p>'],
    ["a script attribute", '<p onclick="steal()">x</p>'],
    ["a script attribute", '<img src="x" onerror=steal()>text'],
    ["a script link", '<a href="javascript:steal()">x</a>'],
    ["a script link", "<a href='  JavaScript:steal()'>x</a>"],
    ["a script link", '<a href="data:text/html,<b>x</b>">x</a>'],
  ])("refuses a file with %s", (what, body) => {
    const r = checkEmailHtml(doc(body));
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toContain(what);
  });

  it("refuses an empty file, one with no readable text, and one over the size limit", () => {
    expect(checkEmailHtml("  ").ok).toBe(false);
    expect(checkEmailHtml(doc("<div><img src='cid:a'></div>")).errors.join(" ")).toContain(
      "no readable text",
    );
    const big = checkEmailHtml(doc("<p>" + "x".repeat(MEMBER_EMAIL_MAX_BYTES) + "</p>"));
    expect(big.ok).toBe(false);
    expect(big.errors.join(" ")).toContain("limit is 500 KB");
  });

  it("does not mistake ordinary words and styles for script attributes", () => {
    const r = checkEmailHtml(
      doc(
        '<p style="color:red">Sign in once = done. Turn on 2FA; one=two</p><a href="https://honest.money">x</a>',
      ),
    );
    expect(r.errors).toEqual([]);
  });

  it("warns, without blocking, about outside links, insecure links, remote pictures and a missing title", () => {
    const r = checkEmailHtml(
      doc(
        '<p>x</p><a href="https://bit.ly/abc">a</a><a href="http://app.nectar-pay.com/x">b</a><img src="https://cdn.example/p.png">',
        "",
      ),
    );
    expect(r.ok).toBe(true);
    const all = r.warnings.join(" | ");
    expect(all).toContain("bit.ly");
    expect(all).not.toContain("nectar-pay.com.");
    expect(all).toContain("not secure");
    expect(all).toContain("pictures from the internet");
    expect(all).toContain("no <title>");
  });

  it("treats look-alike domains as outside sites", () => {
    const r = checkEmailHtml(
      doc(
        '<p>x</p><a href="https://nectar-pay.com.evil.example/a">a</a><a href="https://evilnectar-pay.com">b</a>',
      ),
    );
    const w = r.warnings.join(" ");
    expect(w).toContain("nectar-pay.com.evil.example");
    expect(w).toContain("evilnectar-pay.com");
  });

  it("lists every site linked, most-linked first, ignoring mail and page-anchor links", () => {
    const r = checkEmailHtml(
      doc(
        '<a href="https://honest.money">1</a><a href="https://app.nectar-pay.com/a">2</a><a href="https://app.nectar-pay.com/b">3</a><a href="mailto:x@y.z">4</a><a href="#top">5</a>',
      ),
    );
    expect(r.linkHosts).toEqual(["app.nectar-pay.com", "honest.money"]);
  });
});

describe("member email: the plain-text version", () => {
  it("keeps the words and the link addresses, and drops styles, scripts and hidden preview text", () => {
    const text = htmlToText(
      doc(
        '<style>p{color:red}</style><div style="display:none">hidden preview</div><h1>We&rsquo;ve moved</h1><p>Please <a href="https://app.nectar-pay.com/auth">sign in</a> again &amp; relax.</p>',
      ),
    );
    expect(text).toContain("We've moved");
    expect(text).toContain("sign in (https://app.nectar-pay.com/auth) again & relax.");
    expect(text).not.toContain("hidden preview");
    expect(text).not.toContain("color:red");
    expect(text).not.toContain("Hello members");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("does not repeat an address that is its own label", () => {
    expect(htmlToText('<a href="https://app.nectar-pay.com">app.nectar-pay.com</a>')).toBe(
      "https://app.nectar-pay.com",
    );
  });

  it("joins a step number or tick in its own cell to its text", () => {
    const text = htmlToText(
      "<table><tr><td><div>1</div></td><td><p>Sign in again</p></td></tr><tr><td>&#10003;</td><td><div>Your stores</div></td></tr></table>",
    );
    expect(text).toContain("1. Sign in again");
    expect(text).toContain("✓ Your stores");
  });
});

describe("member email: subject", () => {
  it("is one trimmed line of 1 to 200 characters", () => {
    expect(cleanSubject("  Hello\n  there ")).toBe("Hello there");
    expect(cleanSubject("   ")).toBeNull();
    expect(cleanSubject("x".repeat(201))).toBeNull();
  });
});

const account = (email: string | null, over: Partial<MemberAccount> = {}): MemberAccount => ({
  email,
  confirmed: true,
  closed: false,
  ...over,
});

describe("member email: who receives it", () => {
  it("sends to confirmed, open accounts with a real address, once each, in a stable order", () => {
    expect(
      memberEmailRecipients([
        account("Zed@Example.com"),
        account("amy@example.com"),
        account("zed@example.com "),
      ]),
    ).toEqual(["amy@example.com", "zed@example.com"]);
  });
  it("skips wallet sign-ins, unconfirmed and closed accounts, and missing or malformed addresses", () => {
    expect(
      memberEmailRecipients([
        account("0xabc@wallet.payhme.local"),
        account("x@thing.local"),
        account("x@test.invalid"),
        account("new@example.com", { confirmed: false }),
        account("gone@example.com", { closed: true }),
        account(null),
        account("not-an-address"),
        account("ok@example.com"),
      ]),
    ).toEqual(["ok@example.com"]);
  });
  it("skips anyone who opted out, whatever the letter case", () => {
    expect(
      memberEmailRecipients(
        [account("a@example.com"), account("b@example.com")],
        ["A@Example.com "],
      ),
    ).toEqual(["b@example.com"]);
  });
});

describe("member email: what a failed send means", () => {
  const ses = (status: number, code: string) =>
    `SES rejected the email (${status}, ${code}); request abc`;

  it("our own opt-out list is certain and final", () => {
    expect(classifyFailure(ses(409, "recipient_suppressed"))).toBe("opted_out");
    expect(failureReason("opted_out")).toBe(OPTED_OUT_NOTE);
  });
  it("a rejected message counts against the address", () => {
    expect(classifyFailure(ses(400, "MessageRejected"))).toBe("address");
    expect(classifyFailure(ses(400, "BadRequestException"))).toBe("address");
  });
  it.each([
    ses(400, "AccountSuspendedException"),
    ses(400, "SendingPausedException"),
    ses(400, "LimitExceededException"),
    ses(400, "MailFromDomainNotVerifiedException"),
    ses(429, "TooManyRequestsException"),
    ses(403, "AccessDeniedException"),
    ses(500, "InternalFailure"),
    ses(503, "ServiceUnavailable"),
    "SES email sending is not configured",
    "Email opt-out status could not be checked",
    "fetch failed",
    "",
  ])("account limits, outages and missing settings never count against an address: %s", (m) => {
    expect(classifyFailure(m)).toBe("service");
  });
  it('"too fast" is recognised, so the address is tried again after a short wait instead of pausing the send', () => {
    expect(isThrottled(ses(429, "TooManyRequestsException"))).toBe(true);
    expect(isThrottled(ses(400, "ThrottlingException"))).toBe(true);
    expect(isThrottled(ses(400, "MessageRejected"))).toBe(false);
    expect(isThrottled(ses(503, "ServiceUnavailable"))).toBe(false);
    expect(isThrottled(ses(409, "recipient_suppressed"))).toBe(false);
    // still not the address's fault if it keeps happening
    expect(classifyFailure(ses(429, "TooManyRequestsException"))).toBe("service");
  });
  it("paces sending below a new SES account's 14 a second", () => {
    expect((5 / MEMBER_EMAIL_GROUP_MS) * 1000).toBeLessThan(10);
    const server = readFileSync("src/lib/member-email.server.ts", "utf8");
    expect(server).toMatch(/const SEND_AT_ONCE = 5;/);
    expect(server).toContain("MEMBER_EMAIL_GROUP_MS - (Date.now() - groupStart)");
  });
  it("a batch refused in full is an account problem; one that mostly got through is not", () => {
    expect(isSystemicRefusal(0, 25)).toBe(true);
    expect(isSystemicRefusal(0, 5)).toBe(true);
    expect(isSystemicRefusal(0, 4)).toBe(false);
    expect(isSystemicRefusal(1, 24)).toBe(false);
    expect(isSystemicRefusal(20, 5)).toBe(false);
  });
  it("never shows the mail service's raw reply", () => {
    for (const k of ["opted_out", "address", "service"] as const)
      expect(failureReason(k)).not.toMatch(/SES|request|\(/);
  });
});

describe("member email: progress", () => {
  it("counts sent and failed as finished", () => {
    expect(percentDone({ queued: 50, sending: 0, sent: 45, failed: 5, total: 100 })).toBe(50);
    expect(percentDone({ queued: 0, sending: 0, sent: 0, failed: 0, total: 0 })).toBe(0);
    expect(percentDone({ queued: 1, sending: 0, sent: 998, failed: 1, total: 1000 })).toBe(99);
  });
});

describe("member email: safety rules in the code", () => {
  const fns = readFileSync("src/lib/member-email.functions.ts", "utf8");
  const server = readFileSync("src/lib/member-email.server.ts", "utf8");
  const page = readFileSync("src/routes/_authenticated.admin.emails.tsx", "utf8");
  const migration = readFileSync("drizzle/migrations/0090_member_broadcasts.sql", "utf8");

  it("every server function checks for an admin before anything else", () => {
    const handlers = fns.split(".handler(").slice(1);
    expect(handlers.length).toBe(11);
    for (const h of handlers) {
      const first = h.slice(h.indexOf("=> {") + 4).trim();
      expect(first.startsWith("await requireAdmin(context);")).toBe(true);
    }
  });

  it("starting a send to everyone also needs a just-entered authenticator code", () => {
    const start = fns.slice(fns.indexOf("export const startMemberEmail"));
    const body = start.slice(0, start.indexOf("});"));
    expect(body).toMatch(
      /await requireAdmin\(context\);\s*requireFreshAdminCode\(context\.claims\);\s*const \{ startBroadcast \}/,
    );
    expect(page).toContain("challengeAndVerify");
  });

  it("addresses are handed out by the database, one caller each", () => {
    expect(server).toContain('db.rpc("claim_member_broadcast_batch"');
    expect(migration).toMatch(/FOR UPDATE OF q SKIP LOCKED/);
    expect(migration).toMatch(/PRIMARY KEY \(broadcast_id, email\)/);
  });

  it("an address left mid-send is never re-sent on its own", () => {
    // only the two admin actions put rows back, and the claim takes waiting rows only
    expect(migration).toMatch(/q\.status = 'queued'/);
    expect(server.match(/status: "queued"/g)?.length).toBe(3);
  });

  it("an opt-out is never retried", () => {
    const retry = server.slice(server.indexOf("export async function retryFailed"));
    expect(retry.slice(0, retry.indexOf("\n}\n"))).toContain('.neq("error", OPTED_OUT_NOTE)');
  });

  it("the tables and functions are for the server only", () => {
    for (const t of ["member_broadcasts", "member_broadcast_recipients"]) {
      expect(migration).toContain(
        `REVOKE ALL ON TABLE public.${t} FROM PUBLIC, anon, authenticated;`,
      );
      expect(migration).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    }
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.claim_member_broadcast_batch(uuid, integer) FROM PUBLIC, anon, authenticated;",
    );
    expect(migration.trimEnd().endsWith(";")).toBe(true);
  });

  it("the preview cannot run anything, and addresses are never logged", () => {
    expect(page).toMatch(/<iframe[^>]*\n?\s*title="Email preview"\s*\n?\s*sandbox=""/);
    const logged = [...server.matchAll(/console\.(log|error|warn)\(([^;]*);/g)].map((m) =>
      m[2].replace(/logEmailDomain\(to\)/g, "").replace(/"[^"]*"/g, ""),
    );
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) expect(line).not.toMatch(/\b(to|email)\b/);
    expect(server).toContain("logEmailDomain(to)");
  });

  it("replies go to the sending address", () => {
    const sender = readFileSync("src/lib/email/ses.server.ts", "utf8").match(
      /const SENDER = "[^<]*<([^>]+)>"/,
    )?.[1];
    expect(MEMBER_EMAIL_SENDER).toBe(sender);
    expect(server).not.toContain("replyTo");
  });
});

describe("the platform-move notice file", () => {
  const html = readFileSync("emails/platform-move-notice.html", "utf8");
  const report = checkEmailHtml(html);
  const text = htmlToText(html);

  it("passes the upload checks with no warnings and links only to NectarPay and honest.money", () => {
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([]);
    expect(report.linkHosts).toEqual(["app.nectar-pay.com", "honest.money"]);
    expect(report.title).toBe("NectarPay has moved to a new home: two quick steps for you");
  });

  it("tells members the three things to do, in both versions", () => {
    for (const version of [html, text]) {
      expect(version).toContain("Sign in again");
      expect(version).toContain("Set up two-factor authentication again");
      expect(version).toContain("Check your POS terminals");
      expect(version).toContain("https://app.nectar-pay.com/auth");
    }
  });

  it("points feedback at the Help page, since replies are not read", () => {
    for (const version of [html, text]) {
      expect(version).toContain("https://app.nectar-pay.com/help");
      expect(version).toContain("Replies to this email are not read");
      expect(version).not.toMatch(/reply to this email and tell us/i);
      expect(version).not.toContain("hello@");
    }
  });

  it("warns against sharing secrets, and carries no pictures or member-specific data", () => {
    expect(text).toMatch(/never ask for your recovery phrase, private keys or sign-in codes/);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/\{\{|\$\{/);
  });
});
