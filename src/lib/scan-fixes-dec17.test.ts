import { describe, expect, it } from "vitest";
import { freeTierMetricChangeAllowed } from "./free-tier";
import { affiliateClickCounts, isCurrentStoreLogo, leadAllowed, LEAD_LIMITS, POS_RELEASE_MAX_BYTES, posReleaseFileProblem } from "./public-file-rules";
import { PAYHME_SDK_SOURCE as SDK_SOURCE } from "./sdk-source";

describe("free allowance measure", () => {
  it("can be picked the first time and re-picked while the allowance is open", () => {
    expect(freeTierMetricChangeAllowed(null, "invoices", false)).toBe(true);
    expect(freeTierMetricChangeAllowed("invoices", "volume", true)).toBe(true);
  });
  it("cannot be switched once the allowance is used up", () => {
    expect(freeTierMetricChangeAllowed("invoices", "volume", false)).toBe(false);
    expect(freeTierMetricChangeAllowed("days", "invoices", false)).toBe(false);
  });
  it("re-saving the same measure is harmless", () => {
    expect(freeTierMetricChangeAllowed("days", "days", false)).toBe(true);
  });
});

describe("store logo files", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  it("serves the logo a store currently uses", () => {
    expect(isCurrentStoreLogo(`${id}/logo.png`, [`https://app.nectar-pay.com/api/public/store-logo/${id}/logo.png?v=2`, null])).toBe(true);
  });
  it("refuses an old or unrelated file in the same folder", () => {
    expect(isCurrentStoreLogo(`${id}/old.png`, [`https://app.nectar-pay.com/api/public/store-logo/${id}/logo.png`])).toBe(false);
    expect(isCurrentStoreLogo(`${id}/logo.png`, [null, "https://example.com/logo.png"])).toBe(false);
  });
});

describe("terminal app upload", () => {
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  it("accepts an Android app file within the size limit", () => {
    expect(posReleaseFileProblem(30_000_000, zip)).toBeNull();
  });
  it("refuses other file types, empty files and oversized files", () => {
    expect(posReleaseFileProblem(30_000_000, new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0, 0, 0]))).not.toBeNull();
    expect(posReleaseFileProblem(0, zip)).not.toBeNull();
    expect(posReleaseFileProblem(POS_RELEASE_MAX_BYTES + 1, zip)).not.toBeNull();
  });
});

describe("public counters", () => {
  it("contact form: 5 per visitor and 100 site-wide per hour", () => {
    expect(leadAllowed(LEAD_LIMITS.perVisitor, 1)).toBe(true);
    expect(leadAllowed(LEAD_LIMITS.perVisitor + 1, 1)).toBe(false);
    expect(leadAllowed(1, LEAD_LIMITS.site + 1)).toBe(false);
  });
  it("referral click: a visitor counts once per code per hour", () => {
    expect(affiliateClickCounts(1)).toBe(true);
    expect(affiliateClickCounts(2)).toBe(false);
  });
});

describe("checkout widget", () => {
  it("never writes the checkout address into markup", () => {
    expect(SDK_SOURCE).not.toContain('<iframe src="');
    expect(SDK_SOURCE).toContain('setAttribute("src"');
    expect(SDK_SOURCE).toContain("invalid invoiceId");
  });
});
