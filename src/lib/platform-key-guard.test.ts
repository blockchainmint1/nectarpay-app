import { describe, expect, it } from "vitest";
import {
  PLATFORM_KEY_CLASH_COLUMNS,
  buildPlatformKeyClashFilter,
  platformKeyClashes,
  PLATFORM_KEY_STORE_SAVE_ERROR,
  assertNotPlatformFeeKey,
  isPlatformFeeKey,
} from "./platform-key-guard";
import { readFileSync } from "node:fs";

describe("platform fee key guard", () => {
  it("checks every column a merchant wallet key can live in", () => {
    expect(PLATFORM_KEY_CLASH_COLUMNS).toEqual([
      "xpub",
      "xpub_or_address",
      "pending_xpub",
      "pending_xpub_or_address",
    ]);
  });

  it("matches the platform key against each merchant column", () => {
    expect(buildPlatformKeyClashFilter("xpubTESTKEY")).toBe(
      "xpub.eq.xpubTESTKEY,xpub_or_address.eq.xpubTESTKEY,pending_xpub.eq.xpubTESTKEY,pending_xpub_or_address.eq.xpubTESTKEY",
    );
  });

  it("treats any matching merchant row as a collision", () => {
    expect(platformKeyClashes([{ id: "store-1" }])).toBe(true);
    expect(platformKeyClashes([])).toBe(false);
    expect(platformKeyClashes(null)).toBe(false);
    expect(platformKeyClashes(undefined)).toBe(false);
  });
});

describe("store wallet saves refuse the platform fee key", () => {
  it("matches only the exact fee key, ignoring surrounding spaces", () => {
    expect(isPlatformFeeKey(" xpubFEE ", "xpubFEE")).toBe(true);
    expect(isPlatformFeeKey("xpubSTORE", "xpubFEE")).toBe(false);
  });

  it("never matches when the fee key is not set", () => {
    expect(isPlatformFeeKey("xpubSTORE", undefined)).toBe(false);
    expect(isPlatformFeeKey("", "")).toBe(false);
    expect(isPlatformFeeKey(null, "xpubFEE")).toBe(false);
  });

  it("refuses a save when any candidate is the fee key", () => {
    expect(() => assertNotPlatformFeeKey([null, "xpubFEE"], "xpubFEE")).toThrow(PLATFORM_KEY_STORE_SAVE_ERROR);
    expect(() => assertNotPlatformFeeKey(["xpubSTORE", null], "xpubFEE")).not.toThrow();
  });

  it("is wired into every path that saves a store wallet key", () => {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    expect(read("./chain-keys.functions.ts")).toContain("assertNotPlatformFeeKey(");
    expect(read("./vault-link.functions.ts")).toContain("assertNotPlatformFeeKey(");
    expect(read("../routes/api/public/v1/wallet-link.ts")).toContain("isPlatformFeeKey(v,");
  });

  it("the deposit-address guard fails closed when its check cannot run", () => {
    const src = readFileSync(new URL("./billing.functions.ts", import.meta.url), "utf8");
    expect(src).toContain("if (clashErr || !Array.isArray(clash))");
  });
});
