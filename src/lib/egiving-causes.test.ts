import { describe, expect, it } from "vitest";
import { buildSignedList, filterCauses, giveListSecret, signerAddress, signerKey, type Cause } from "./egiving-causes";
import { EGIVING_PROGRAM_ADDRESS } from "./egiving";
import { verifyTxcSignature } from "./wallet-signature.server";

const causes: Cause[] = [
  { code: "CCV", name: "Christ Church of the Valley", city: "Peoria, AZ", blurb: null, address: "Tst3dVnJbFrnx5ChmK6qj9F3M8YNsHWR44", featured: true },
  { code: "GRC", name: "Grace Chapel", city: "Austin, TX", blurb: null, address: "TxAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", featured: false },
];

describe("eGiving cause list", () => {
  it("code lookup is case-insensitive", () => {
    expect(filterCauses(causes, { code: "ccv" }).map((c) => c.code)).toEqual(["CCV"]);
  });
  it("search matches city", () => {
    expect(filterCauses(causes, { q: "austin" }).map((c) => c.code)).toEqual(["GRC"]);
  });
  it("signature verifies against the published signer address", () => {
    const list = buildSignedList(causes, signerKey("test-secret"), "2026-10-30T00:00:00.000Z");
    expect(list.signer.startsWith("T")).toBe(true);
    expect(list.program_address).toBe(EGIVING_PROGRAM_ADDRESS);
    expect(JSON.parse(list.signed_payload).program_address).toBe(EGIVING_PROGRAM_ADDRESS);
    expect(verifyTxcSignature({ address: list.signer, message: list.signed_payload, signature: list.signature })).toBe(true);
  });
  it("an altered address fails verification", () => {
    const list = buildSignedList(causes, signerKey("test-secret"));
    const tampered = list.signed_payload.replace("Tst3dVnJ", "Tattack1");
    expect(verifyTxcSignature({ address: list.signer, message: tampered, signature: list.signature })).toBe(false);
  });
  it("an altered program_address fails verification", () => {
    const list = buildSignedList(causes, signerKey("test-secret"));
    const tampered = list.signed_payload.replace(EGIVING_PROGRAM_ADDRESS, "ToaRhmGqAW7PyvPJvbLJo69mnZwhaaA1vu");
    expect(verifyTxcSignature({ address: list.signer, message: tampered, signature: list.signature })).toBe(false);
  });
});

describe("Give list signing secret", () => {
  it("prefers GIVE_LIST_KEY over the older name", () => {
    expect(giveListSecret("new-value", "old-value")).toBe("new-value");
  });

  it("falls back to the older name and signs with the same address as before", () => {
    const picked = giveListSecret(undefined, "old-value");
    expect(picked).toBe("old-value");
    expect(signerAddress(signerKey(picked!))).toBe(signerAddress(signerKey("old-value")));
  });

  it("treats blank values as not set and trims stray whitespace", () => {
    expect(giveListSecret("", "")).toBeUndefined();
    expect(giveListSecret("   ", undefined)).toBeUndefined();
    expect(giveListSecret("  ", "old-value")).toBe("old-value");
    expect(giveListSecret(" new-value\n", "old-value")).toBe("new-value");
  });

  it("the route reads only these names from the server settings", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/routes/api/public/v1/egiving.causes.ts", "utf8");
    expect([...new Set(src.match(/process\.env\.[A-Z_]+/g))].sort()).toEqual([
      "process.env.EGIVING_LIST_SIGNING_KEY",
      "process.env.GIVE_LIST_KEY",
      "process.env.SUPABASE_PUBLISHABLE_KEY",
      "process.env.SUPABASE_URL",
    ]);
  });
});
