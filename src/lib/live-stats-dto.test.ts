import { describe, expect, it } from "vitest";
import { recentSaleKey, toPublicRecentSale } from "./live-stats-dto";

describe("public recent sales", () => {
  const row = {
    id: "5b0c7c2e-0000-4000-8000-000000000001",
    store_id: "7189bd32-fb81-412b-b544-e95dff1e5fcb",
    created_at: "2026-12-15T10:00:00Z",
    chain: "txc",
    token_symbol: "TSD",
    crypto_amount: "2.55",
    fiat_amount: 2.55,
    fiat_currency: "USD",
    transactions: [{ tx_hash: "abc123", first_seen_at: "2026-12-15T10:00:05Z" }],
  };

  it("never includes the sale ID or the store ID", () => {
    const dto = toPublicRecentSale(row, "US");
    expect(Object.keys(dto)).not.toContain("id");
    expect(Object.keys(dto)).not.toContain("store_id");
    expect(JSON.stringify(dto)).not.toContain(row.id);
    expect(JSON.stringify(dto)).not.toContain(row.store_id);
  });

  it("keeps the public on-chain hash and amounts", () => {
    expect(toPublicRecentSale(row, "US")).toMatchObject({ tx_hash: "abc123", crypto_amount: 2.55, fiat_amount: 2.55, country: "US" });
  });

  it("keys rows without an ID", () => {
    expect(recentSaleKey({ created_at: "t", tx_hash: "h" }, 0)).toBe("t:h");
    expect(recentSaleKey({ created_at: "t", tx_hash: null }, 3)).toBe("t:row-3");
  });
});
