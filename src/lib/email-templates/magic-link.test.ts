import * as React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import { MagicLinkEmail } from "./magic-link";
import { formatSignInCode } from "@/lib/sign-in-code";

const NBSP = "\u00a0";
const link = "https://app.nectar-pay.com/auth/v1/verify?token=sample&type=magiclink";
const email = (token?: string) =>
  React.createElement(MagicLinkEmail, { siteName: "NectarPay", confirmationUrl: link, token });

describe("formatSignInCode", () => {
  it("shows an 8-digit code as two groups of four", () => {
    expect(formatSignInCode("12345678")).toBe("1234 5678");
  });
  it("splits other even lengths in half, so a 6-digit code still reads cleanly", () => {
    expect(formatSignInCode("123456")).toBe("123 456");
    expect(formatSignInCode("1234567890")).toBe("12345 67890");
  });
  it("keeps leading zeros and accepts another separator", () => {
    expect(formatSignInCode("00120034", NBSP)).toBe(`0012${NBSP}0034`);
  });
  it("leaves anything that is not an even run of digits unchanged", () => {
    expect(formatSignInCode("1234567")).toBe("1234567");
    expect(formatSignInCode("12ab5678")).toBe("12ab5678");
    expect(formatSignInCode(" 12345678 ")).toBe("1234 5678");
  });
  it("gives back exactly what the sign-in screens accept once the gap is removed", () => {
    expect(formatSignInCode("48151623").replace(/\D/g, "")).toBe("48151623");
  });
});

describe("sign-in code email", () => {
  it("shows the code in two groups that cannot wrap, and never as one run", async () => {
    const html = await render(email("12345678"));
    expect(html).toMatch(/1234(&nbsp;|\u00a0|&#160;|&#xa0;)5678/i);
    expect(html).not.toContain("12345678");
    expect(html).toContain("white-space:nowrap");
  });

  it("carries the brand: wordmark, navy header with the amber rule, and footer", async () => {
    const html = await render(email("12345678"));
    expect(html).toMatch(/Nectar<span[^>]*#F6A21E[^>]*>Pay<\/span>/i);
    expect(html).toContain("#0D1B33");
    expect(html).toContain("Honest money · Real merchants");
    expect(html).toContain("honest.money");
    expect(html).toContain("Your sign-in code");
  });

  it("keeps the same-device link and the warning never to share the code", async () => {
    const html = await render(email("12345678"));
    expect(html).toContain(link.replace(/&/g, "&amp;"));
    expect(html).toContain("open this link");
    expect(html).toMatch(/never ask you for this code/i);
  });

  it("links only to NectarPay and honest.money, with no scripts or remote images", async () => {
    const html = await render(email("12345678"));
    const hosts = [...html.matchAll(/href="https?:\/\/([^/"]+)/g)].map((m) => m[1]);
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(["app.nectar-pay.com", "honest.money"]).toContain(h);
    expect(html).not.toMatch(/<script|<img/i);
  });

  it("has a plain-text version with the grouped code", async () => {
    const text = await render(email("12345678"), { plainText: true });
    expect(text.replace(/\u00a0/g, " ")).toContain("1234 5678");
    expect(text).toContain("NectarPay");
  });

  it("puts the grouped code in the inbox preview line", async () => {
    const html = await render(email("12345678"));
    expect(html).toContain("1234 5678 is your NectarPay sign-in code");
  });

  it("still renders when no code was issued", async () => {
    const html = await render(email());
    expect(html).toContain("open this link");
    expect(html).not.toContain("Sign-in code</p>");
  });
});
