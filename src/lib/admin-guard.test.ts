import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_SECOND_STEP_MESSAGE,
  FRESH_CODE_WINDOW_SECONDS,
  adminGuardDecision,
  hasFreshCode,
  requireAdmin,
} from "./admin-guard";

const ok = { data: true, error: null };
const no = { data: false, error: null };

describe("admin guard", () => {
  it("lets an admin through only with the second step done", () => {
    expect(adminGuardDecision(ok, ok)).toBe("ok");
    expect(adminGuardDecision(ok, no)).toBe("second-step");
    expect(adminGuardDecision(ok, null)).toBe("second-step");
  });

  it("refuses when the second-step answer is missing, odd or errored", () => {
    expect(adminGuardDecision(ok, { data: null, error: null })).toBe("second-step");
    expect(adminGuardDecision(ok, { data: "true", error: null })).toBe("second-step");
    expect(adminGuardDecision(ok, { data: true, error: { message: "x" } })).toBe("second-step");
  });

  it("refuses a non-admin whatever the second step says", () => {
    expect(adminGuardDecision(no, ok)).toBe("forbidden");
    expect(adminGuardDecision({ data: true, error: { message: "x" } }, ok)).toBe("forbidden");
    expect(adminGuardDecision({ data: null, error: null }, ok)).toBe("forbidden");
  });

  function client(answers: Record<string, { data: unknown; error: unknown }>) {
    const rpc = vi.fn(async (name: string) => answers[name] ?? { data: null, error: { message: "unknown" } });
    return { rpc };
  }

  it("asks the strict check, not the lenient one", async () => {
    const supabase = client({ has_role: ok, admin_mfa_ok: ok, mfa_ok: ok });
    await expect(requireAdmin({ supabase, userId: "u" })).resolves.toBeUndefined();
    expect(supabase.rpc.mock.calls.map((c) => c[0])).toEqual(["has_role", "admin_mfa_ok"]);
  });

  it("refuses an admin with no second step even when the lenient check would pass", async () => {
    const supabase = client({ has_role: ok, admin_mfa_ok: no, mfa_ok: ok });
    await expect(requireAdmin({ supabase, userId: "u" })).rejects.toThrow(ADMIN_SECOND_STEP_MESSAGE);
  });

  it("answers 403 to a non-admin without asking about the second step", async () => {
    const supabase = client({ has_role: no, admin_mfa_ok: ok });
    await expect(requireAdmin({ supabase, userId: "u" })).rejects.toBeInstanceOf(Response);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("fresh code for closing or reopening an account", () => {
  const now = 1_800_000_000;
  const totp = (ts: number) => ({ amr: [{ method: "otp", timestamp: now }, { method: "totp", timestamp: ts }] });

  it("accepts a code entered just now", () => {
    expect(hasFreshCode(totp(now - 10), now)).toBe(true);
    expect(hasFreshCode(totp(now - FRESH_CODE_WINDOW_SECONDS), now)).toBe(true);
  });

  it("refuses a code from earlier in the session", () => {
    expect(hasFreshCode(totp(now - FRESH_CODE_WINDOW_SECONDS - 1), now)).toBe(false);
    expect(hasFreshCode(totp(now - 3600), now)).toBe(false);
  });

  it("refuses a sign-in with no authenticator code at all", () => {
    expect(hasFreshCode({ amr: [{ method: "otp", timestamp: now }] }, now)).toBe(false);
    expect(hasFreshCode({ amr: [{ method: "password", timestamp: now }] }, now)).toBe(false);
    expect(hasFreshCode({}, now)).toBe(false);
    expect(hasFreshCode(null, now)).toBe(false);
  });

  it("refuses odd or future-dated entries", () => {
    expect(hasFreshCode({ amr: ["totp"] }, now)).toBe(false);
    expect(hasFreshCode({ amr: [{ method: "totp", timestamp: "now" }] }, now)).toBe(false);
    expect(hasFreshCode(totp(now + 3600), now)).toBe(false);
  });
});
