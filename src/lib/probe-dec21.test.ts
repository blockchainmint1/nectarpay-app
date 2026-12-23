import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  newWalletAccountAllowed,
  walletChallengeAllowed,
  walletVisitorAddress,
} from "./wallet-signin-limits";

const read = (path: string) => readFileSync(path, "utf8");

describe("wallet sign-in limits", () => {
  it("allows one new wallet account per visitor address per day, not a second", () => {
    expect(newWalletAccountAllowed(1)).toBe(true);
    expect(newWalletAccountAllowed(2)).toBe(false);
  });

  it("allows thirty sign-in starts per ten minutes, not a thirty-first", () => {
    expect(walletChallengeAllowed(30)).toBe(true);
    expect(walletChallengeAllowed(31)).toBe(false);
  });

  it("prefers the edge's visitor address, then the proxy's first forwarded hop, never a shared bucket", () => {
    const headers: Record<string, string> = { "x-forwarded-for": "203.0.113.9", "cf-connecting-ip": " 192.0.2.44 " };
    expect(walletVisitorAddress((n) => headers[n] ?? null)).toBe("192.0.2.44");
    expect(walletVisitorAddress((n) => (n === "x-forwarded-for" ? "203.0.113.9, 10.0.0.1" : null))).toBe("203.0.113.9");
    expect(walletVisitorAddress((n) => (n === "x-real-ip" ? "198.51.100.7" : null))).toBe("198.51.100.7");
    expect(walletVisitorAddress(() => null)).toBe("unknown");
  });

  it("checks the new-account cap before creating the account", () => {
    const src = read("src/routes/api/public/auth/wallet-exchange.ts");
    expect(src.indexOf('"wallet-signup"')).toBeGreaterThan(-1);
    expect(src.indexOf('"wallet-signup"')).toBeLessThan(src.indexOf("auth.admin.createUser"));
  });
});

describe("one-time codes are used once", () => {
  it("claims a pairing code atomically before creating the terminal", () => {
    const src = read("src/routes/api/public/v1/terminals/pair.ts");
    const claim = src.indexOf('.is("consumed_at", null)');
    expect(claim).toBeGreaterThan(-1);
    expect(claim).toBeLessThan(src.indexOf('.from("terminals")'));
    expect(src).toContain('.gt("expires_at", claimedAt)');
  });

  it("counts each wrong emailed-code guess in its own slot", () => {
    const src = read("src/lib/wallet-link-challenge.server.ts");
    expect(src).toContain('.eq("attempts", challenge.attempts)');
  });

  it("claims a Telegram link code in the same step that reads it", () => {
    const src = read("src/routes/api/public/telegram/webhook.ts");
    expect(src).toMatch(/telegram_bind_codes"\)\s*\.update\(\{ consumed_at: bindNow \}\)/);
    expect(src).not.toMatch(/telegram_bind_codes"\)\s*\.select/);
  });

  it("keeps merchant-made pairing codes short-lived and uneditable in the database", () => {
    const sql = read("drizzle/migrations/0088_pairing_code_guards.sql");
    expect(sql).toContain("interval '10 minutes'");
    expect(sql).toContain("REVOKE UPDATE");
    expect(sql).toContain("FROM PUBLIC, anon");
  });
});

describe("Lightning stays off", () => {
  it("refuses saving a Lightning wallet while the platform switch is off", () => {
    const src = read("src/lib/chain-keys.functions.ts");
    expect(src).toContain('data.chain === "lightning" && !LIGHTNING_ENABLED');
  });
});
