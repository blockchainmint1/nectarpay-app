import { describe, expect, it } from "vitest";
import { buildGiveSaleReport, classifyShares } from "./give-sale-report";

const recips = [
  { address: "TChurch", kind: "church", slug: "monsonchurch", name: "Monson Church" },
  { address: "TProgram", kind: "program", slug: null, name: null },
];

describe("giving sale report", () => {
  it("splits a $10 sale into 9 / 0.80 / 0.20", () => {
    const s = classifyShares([{ address: "TStore", amount: 9 }, { address: "TChurch", amount: 0.8 }, { address: "TProgram", amount: 0.2 }], recips);
    expect(s.institution).toEqual({ slug: "monsonchurch", name: "Monson Church", address: "TChurch", amount: 0.8 });
    expect(s.program).toEqual({ address: "TProgram", amount: 0.2 });
    expect(s.merchant.amount).toBe(9);
    expect(s.total).toBe(10);
  });
  it("reports no institution when none of the outputs is a registered one", () => {
    expect(classifyShares([{ address: "TStore", amount: 10 }], recips).institution).toBeNull();
  });
  it("never shares shopper details or the merchant wallet address", () => {
    const r = buildGiveSaleReport({
      invoice: { id: "inv", fiat_amount: 10, fiat_currency: "USD", discount_pct: 10, discount_usd: 1 },
      txid: "a".repeat(64), paidAt: null,
      store: { id: "st", name: "Shop", business_city: "Cave Creek", business_region: "AZ", admin_rep: "not an email" },
      shares: classifyShares([{ address: "TStore", amount: 9 }, { address: "TChurch", amount: 0.8 }], recips),
    });
    const raw = JSON.stringify(r);
    expect(raw).not.toContain("TStore");
    expect(raw).not.toMatch(/customer|buyer|signature/);
    expect(r.merchant.rep_email).toBeNull();
  });
  it("passes through a valid rep email", () => {
    const r = buildGiveSaleReport({
      invoice: { id: "inv", fiat_amount: 10, fiat_currency: "USD", discount_pct: 10, discount_usd: 1 },
      txid: "a".repeat(64), paidAt: null,
      store: { id: "st", name: "Shop", business_city: null, business_region: null, admin_rep: " Rep@Example.com " },
      shares: classifyShares([], recips),
    });
    expect(r.merchant.rep_email).toBe("rep@example.com");
  });
});
