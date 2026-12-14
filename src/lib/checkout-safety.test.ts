import { describe, expect, it } from "vitest";
import { assertCheckoutContactAllowed, basicScreeningStatus, effectiveScreeningLevel, publicAmountAllowed } from "./checkout-safety";
import { assertNoInvoicePayments } from "./invoice-payment-safety";

const fixed = { allow_custom_amount: false, preset_amounts: [100, "150"], min_amount: 1, max_amount: 10000 };
describe("public payment preset rules", () => {
  it("refuses a cheaper nonpreset amount", () => expect(publicAmountAllowed(1, fixed)).toBe(false));
  it("allows configured numeric and stored-string presets", () => { expect(publicAmountAllowed(100, fixed)).toBe(true); expect(publicAmountAllowed(150, fixed)).toBe(true); });
  it("preserves custom amounts within merchant bounds", () => expect(publicAmountAllowed(1, { ...fixed, allow_custom_amount: true })).toBe(true));
  it("refuses an empty preset-only configuration", () => expect(publicAmountAllowed(100, { ...fixed, preset_amounts: [] })).toBe(false));
  it("refuses zero, nonfinite and out-of-bounds amounts", () => { for (const value of [0, NaN, Infinity, 20000]) expect(publicAmountAllowed(value, fixed)).toBe(false); });
});
const sale = { status: "confirmed", expires_at: "2026-12-14T12:00:00Z", customer_email: null, buyer_email: null };
describe("receipt privacy", () => {
  it("refuses first receipt email claim on a paid sale", () => expect(() => assertCheckoutContactAllowed(sale, "other@example.com")).toThrow("before payment"));
  it("allows a paid receipt to its existing address even after expiration", () => expect(assertCheckoutContactAllowed({ ...sale, buyer_email: "Buyer@Example.com" }, "buyer@example.com")).toBe(true));
  it("does not replace another shopper's email", () => expect(() => assertCheckoutContactAllowed({ ...sale, customer_email: "buyer@example.com" }, "other@example.com")).toThrow("already been saved"));
  it("allows capture before payment", () => expect(assertCheckoutContactAllowed({ ...sale, status: "pending", expires_at: "2099-01-01T00:00:00Z" }, "buyer@example.com")).toBe(false));
});
const screen = { checks: ["sanctions", "risk", "geo"], walletAddress: "0x1111111111111111111111111111111111111111", requireEmail: true, email: "buyer@example.com", sanctionsFlag: false, riskScore: 0, countryCode: "US", ipBlocked: false };
describe("screening correctness", () => {
  it("keeps advanced policy advanced", () => expect(effectiveScreeningLevel({ kyc_level_override: null, fiat_amount: 100 }, { kyc_level: "advanced", kyc_threshold_usd: null })).toBe("advanced"));
  it("honors invoice override", () => expect(effectiveScreeningLevel({ kyc_level_override: "advanced", fiat_amount: 100 }, { kyc_level: "basic", kyc_threshold_usd: null })).toBe("advanced"));
  it("lifts no screening to basic at the threshold", () => expect(effectiveScreeningLevel({ kyc_level_override: null, fiat_amount: 100 }, { kyc_level: "none", kyc_threshold_usd: 100 })).toBe("basic"));
  it("passes only conclusive configured checks", () => expect(basicScreeningStatus(screen)).toBe("passed"));
  it("does not pass missing wallet", () => expect(basicScreeningStatus({ ...screen, walletAddress: undefined })).toBe("pending"));
  it("does not pass missing required email", () => expect(basicScreeningStatus({ ...screen, email: undefined })).toBe("pending"));
  it("does not pass unavailable sanctions, risk or location", () => { expect(basicScreeningStatus({ ...screen, sanctionsFlag: null })).toBe("pending"); expect(basicScreeningStatus({ ...screen, riskScore: null })).toBe("pending"); expect(basicScreeningStatus({ ...screen, countryCode: null })).toBe("pending"); });
  it("does not pass an unknown proxy country", () => expect(basicScreeningStatus({ ...screen, countryCode: "XX" })).toBe("pending"));
  it("refuses a known sanctions or high-risk result", () => { expect(basicScreeningStatus({ ...screen, sanctionsFlag: true })).toBe("failed"); expect(basicScreeningStatus({ ...screen, riskScore: 60 })).toBe("failed"); expect(basicScreeningStatus({ ...screen, ipBlocked: true })).toBe("failed"); });
});
describe("payment activity checks", () => {
  it("fails closed on query errors", () => expect(() => assertNoInvoicePayments({ count: 0, error: new Error("unavailable") })).toThrow("Could not verify"));
  it("fails closed on missing counts", () => expect(() => assertNoInvoicePayments({ count: null, error: null })).toThrow("Could not verify"));
  it("refuses observed payments", () => expect(() => assertNoInvoicePayments({ count: 1, error: null })).toThrow("already been detected"));
  it("allows positively verified absence of payments", () => expect(() => assertNoInvoicePayments({ count: 0, error: null })).not.toThrow());
});
