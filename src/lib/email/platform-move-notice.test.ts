import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  PLATFORM_MOVE_HELP_URL,
  PLATFORM_MOVE_REPLY_TO,
  PLATFORM_MOVE_SUBJECT,
  platformNoticeRecipients,
  renderPlatformMoveNoticeHtml,
  renderPlatformMoveNoticeText,
  type NoticeAccount,
} from "./platform-move-notice";

const account = (email: string | null, over: Partial<NoticeAccount> = {}): NoticeAccount => ({
  id: email ?? "none",
  email,
  confirmed: true,
  closed: false,
  ...over,
});

describe("platform move notice: who receives it", () => {
  it("sends to confirmed, open accounts with a real address, once each, in a stable order", () => {
    const out = platformNoticeRecipients(
      [account("Zoe@Example.com"), account("amy@example.com"), account(" zoe@example.com ")],
      [],
    );
    expect(out).toEqual(["amy@example.com", "zoe@example.com"]);
  });

  it("skips wallet sign-ins, which have a made-up address", () => {
    expect(
      platformNoticeRecipients(
        [account("tabc123@wallet.payhme.local"), account("x@thing.local")],
        [],
      ),
    ).toEqual([]);
  });

  it("skips unconfirmed and closed accounts, and accounts with no or malformed address", () => {
    const out = platformNoticeRecipients(
      [
        account("new@example.com", { confirmed: false }),
        account("gone@example.com", { closed: true }),
        account(null),
        account("not-an-address"),
        account("ok@example.com"),
      ],
      [],
    );
    expect(out).toEqual(["ok@example.com"]);
  });

  it("never returns an address that was already sent, whatever its letter case", () => {
    const out = platformNoticeRecipients(
      [account("amy@example.com"), account("bob@example.com")],
      ["AMY@example.com "],
    );
    expect(out).toEqual(["bob@example.com"]);
  });
});

describe("platform move notice: what it says", () => {
  const html = renderPlatformMoveNoticeHtml();
  const text = renderPlatformMoveNoticeText();

  it("sends replies to the no-reply sender and points feedback at the Help page instead", () => {
    const sender = readFileSync("src/lib/email/ses.server.ts", "utf8").match(
      /const SENDER = "[^<]*<([^>]+)>"/,
    )?.[1];
    expect(PLATFORM_MOVE_REPLY_TO).toBe(sender);
    expect(PLATFORM_MOVE_HELP_URL).toBe("https://app.nectar-pay.com/help");
    for (const version of [html, text]) {
      expect(version).toContain(PLATFORM_MOVE_HELP_URL);
      expect(version).toContain("Replies to this email are not read");
      expect(version).not.toMatch(/reply to this email and tell us/i);
      expect(version).not.toContain("hello@");
    }
  });

  it("tells members the three things to do, in both versions", () => {
    for (const body of [html, text]) {
      expect(body).toContain("Sign in again");
      expect(body).toContain("Set up two-factor authentication again");
      expect(body).toContain("Check your POS terminals");
      expect(body).toContain("Enable 2FA");
    }
  });

  it("links only to NectarPay's own addresses", () => {
    const hosts = Array.from(html.matchAll(/href="https?:\/\/([^/"]+)/g), (m) => m[1]);
    expect(hosts.length).toBeGreaterThan(3);
    expect(new Set(hosts)).toEqual(new Set(["app.nectar-pay.com", "honest.money"]));
    expect(text).toContain("https://app.nectar-pay.com/auth");
  });

  it("warns against sharing secrets and names the real address", () => {
    for (const body of [html, text]) {
      expect(body).toMatch(/never ask for your recovery phrase, private keys or sign-in codes/);
      expect(body).toContain("app.nectar-pay.com");
    }
  });

  it("is a self-contained email: no scripts, no remote images, no member-specific data", () => {
    expect(html).not.toMatch(/<script|<img|<link|javascript:/i);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(PLATFORM_MOVE_SUBJECT.length).toBeLessThan(70);
  });
});

describe("platform move notice: sending rules", () => {
  const sender = readFileSync("src/lib/platform-notice.server.ts", "utf8");
  const fns = readFileSync("src/lib/platform-notice.functions.ts", "utf8");

  it("every server function checks for an admin before doing anything", () => {
    const handlers = fns.split(".handler(").slice(1);
    expect(handlers).toHaveLength(3);
    for (const h of handlers) {
      const guard = h.indexOf("await requireAdmin(context)");
      expect(guard).toBeGreaterThan(-1);
      expect(guard).toBeLessThan(h.indexOf("await import("));
    }
  });

  it("stops when the send log cannot be written, so nobody can get a second copy", () => {
    expect(sender).toMatch(/if \(error\)\s*throw new Error\(\s*`The send log could not be written/);
  });

  it("logs test copies under a different label, so they never count as sent", () => {
    expect(sender).toContain("`${PLATFORM_MOVE_NOTICE_LABEL}_test`");
  });

  it("counts only a refusal of that one address as a try, never an outage", async () => {
    const { isAddressRefusal } = await import("../platform-notice.server");
    expect(isAddressRefusal("SES rejected the email (400, MessageRejected); request abc")).toBe(
      true,
    );
    expect(
      isAddressRefusal("SES rejected the email (409, recipient_suppressed); request unavailable"),
    ).toBe(true);
    expect(isAddressRefusal("SES rejected the email (503, ServiceUnavailable); request abc")).toBe(
      false,
    );
    expect(
      isAddressRefusal("SES rejected the email (429, TooManyRequestsException); request abc"),
    ).toBe(false);
    expect(isAddressRefusal("SES email sending is not configured")).toBe(false);
    expect(isAddressRefusal("fetch failed")).toBe(false);
    expect(isAddressRefusal(null)).toBe(false);
  });

  it("reads every list in pages, past the 1000-row cap", () => {
    expect(sender.match(/\.range\(from, from \+ PAGE - 1\)/g)).toHaveLength(3);
    expect(sender).toContain("listUsers({ page, perPage: PAGE })");
  });
});
