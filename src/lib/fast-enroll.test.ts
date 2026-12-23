import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  coinIdMatchesAddress,
  ENROLL_IP_MAX,
  ENROLL_IP_WINDOW_MIN,
  clientIpFromHeaders,
  honeypotFilled,
  ipWithinLimit,
  normalizeCoinId,
  normalizeWebsite,
  consentSummary,
  signatureOnFile,
  stickerPath,
  stickerCreditEligible,
  storeIsLive,
  welcomeEmailOutstanding,
} from "./fast-enroll";
import { fastConsentRecord, FAST_CONSENT_VERSION } from "./fast-consent";

describe("fast enrollment coin IDs", () => {
  it("keeps case and requires exactly 6 characters", () => {
    expect(normalizeCoinId(" oaRhmG ")).toBe("oaRhmG");
    expect(normalizeCoinId("12345")).toBeNull();
  });
  it("sticker code must be the 6 characters after the leading T", () => {
    expect(coinIdMatchesAddress("ocTK1P", "TocTK1PFEXcQa5tW8W2wuS1tTiAGBLWi5z")).toBe(true);
    expect(coinIdMatchesAddress("OCTK1P", "TocTK1PFEXcQa5tW8W2wuS1tTiAGBLWi5z")).toBe(false);
  });
});

describe("merchant stickers", () => {
  it("uses the exact merchant coin code in the sticker URL", () => {
    expect(stickerPath("dQdbix")).toBe("/s/dQdbix");
    expect(stickerPath("dqdbix")).not.toBe(stickerPath("dQdbix"));
  });
  const credit = { txid: "new", excluded: ["old"], amount: 5, expected: 5, blockTimeMs: null, createdAt: "2026-10-31T15:22:00Z" };
  it("does not reuse a payment already present when checkout started", () => {
    expect(stickerCreditEligible({ ...credit, txid: "old" })).toBe(false);
    expect(stickerCreditEligible(credit)).toBe(true);
  });
  it("does not guess a sale from a different amount", () => {
    expect(stickerCreditEligible({ ...credit, amount: 4.99 })).toBe(false);
  });
  it("rejects a confirmed payment from before checkout", () => {
    expect(stickerCreditEligible({ ...credit, blockTimeMs: Date.parse("2026-10-31T15:21:59Z") })).toBe(false);
  });
});

describe("public enrollment abuse controls", () => {
  it("prefers the trusted edge address over a spoofable forwarded hop", () => {
    const headers: Record<string, string> = {
      "x-forwarded-for": "203.0.113.7, 10.0.0.1, 198.51.100.9",
      "cf-connecting-ip": "192.0.2.44",
    };
    expect(clientIpFromHeaders((n) => headers[n] ?? null)).toBe("192.0.2.44");
  });
  it("falls back to the connecting address, and to nothing when no header is present", () => {
    expect(clientIpFromHeaders((n) => (n === "cf-connecting-ip" ? " 192.0.2.44 " : null))).toBe("192.0.2.44");
    expect(clientIpFromHeaders(() => null)).toBeNull();
    expect(clientIpFromHeaders(() => "")).toBeNull();
  });
  it("allows the cap and rejects one more", () => {
    expect(ipWithinLimit(ENROLL_IP_MAX - 1)).toBe(true);
    expect(ipWithinLimit(ENROLL_IP_MAX)).toBe(false);
    expect(ipWithinLimit(99)).toBe(false);
    expect(ipWithinLimit(0, 1)).toBe(true);
  });
  it("keeps the throttle window at 30 minutes", () => {
    expect(ENROLL_IP_WINDOW_MIN).toBe(30);
  });
  it("only trips the bot trap when the hidden field holds something", () => {
    expect(honeypotFilled("")).toBe(false);
    expect(honeypotFilled("   ")).toBe(false);
    expect(honeypotFilled(undefined)).toBe(false);
    expect(honeypotFilled("http://spam.example")).toBe(true);
  });
});

describe("merchant website on the enrollment form", () => {
  it("leaves the field empty when the merchant skips it", () => {
    expect(normalizeWebsite("")).toEqual({ ok: true, value: null });
    expect(normalizeWebsite("   ")).toEqual({ ok: true, value: null });
    expect(normalizeWebsite(undefined)).toEqual({ ok: true, value: null });
  });
  it("accepts a bare domain and stores one https shape", () => {
    expect(normalizeWebsite("example.com")).toEqual({ ok: true, value: "https://example.com" });
    expect(normalizeWebsite("  http://Example.com/Shop/  ")).toEqual({ ok: true, value: "https://example.com/Shop" });
    expect(normalizeWebsite("shop.example.co.uk/menu")).toEqual({ ok: true, value: "https://shop.example.co.uk/menu" });
    expect(normalizeWebsite("https://example.com:8080/x")).toEqual({ ok: true, value: "https://example.com:8080/x" });
  });
  it("refuses anything that is not a real web address", () => {
    expect(normalizeWebsite("my shop").ok).toBe(false);
    expect(normalizeWebsite("localhost").ok).toBe(false);
    expect(normalizeWebsite("javascript:alert(1)").ok).toBe(false);
    expect(normalizeWebsite("https://user:pass@example.com").ok).toBe(false);
    expect(normalizeWebsite("x".repeat(201)).ok).toBe(false);
  });
});

describe("auto go-live queue rules", () => {
  const unfinished = { status: "pending", store_id: null, welcome_sent_at: null };
  it("counts a store as live only when it is activated and linked", () => {
    expect(storeIsLive(unfinished)).toBe(false);
    expect(storeIsLive({ status: "activated", store_id: null })).toBe(false);
    expect(storeIsLive({ status: "activated", store_id: "store-1" })).toBe(true);
  });
  it("owes the welcome kit to a live store whose email never went out", () => {
    expect(welcomeEmailOutstanding({ status: "activated", store_id: "store-1", welcome_sent_at: null })).toBe(true);
    expect(welcomeEmailOutstanding({ status: "activated", store_id: "store-1", welcome_sent_at: "2026-10-31T16:00:00Z" })).toBe(false);
    expect(welcomeEmailOutstanding(unfinished)).toBe(false);
  });
});

describe("the signed enrollment record", () => {
  it("only counts a signature that was saved as a file", () => {
    expect(signatureOnFile({ signature_path: "31bad3f0-fe4f-454d-b494-78f70b448648.png" })).toBe(true);
    expect(signatureOnFile({ signature_path: null })).toBe(false);
  });

  it("states the agreement version and the merchant's directory choice", () => {
    const signed = consentSummary(fastConsentRecord(true), true);
    expect(signed).toContain(FAST_CONSENT_VERSION);
    expect(signed).toContain("directory listing: yes");
    expect(signed).not.toContain("incomplete");
    expect(consentSummary(fastConsentRecord(false), false)).toContain("directory listing: no");
  });

  it("says so when acknowledgements are missing or the record is unreadable", () => {
    expect(consentSummary({ version: "2026-11-01", directoryOptIn: true }, true)).toContain("incomplete");
    expect(consentSummary(null, false)).toBeNull();
    expect(consentSummary("not a record", false)).toBeNull();
  });
});

import { storeStickerPath as _ssp } from "./fast-enroll";
describe("store slug stickers", () => {
  it("uses the store web code", () => { expect(_ssp("limon-urban-kitchen")).toBe("/s/limon-urban-kitchen"); });
  it("rejects uppercase or junk", () => { expect(() => _ssp("Limon!")).toThrow(); });
});

describe("starter store website and description", () => {
  it("carries the merchant's approved website and description into the starter store", () => {
    const sql = readFileSync(new URL("../../drizzle/migrations/0035_fast_start_business_description.sql", import.meta.url), "utf8");
    expect(sql).toContain("f.website,f.business_description,'USD'");
    expect(sql).toContain("website,business_description,fiat_currency");
  });
});
