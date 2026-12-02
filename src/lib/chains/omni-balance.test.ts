import { describe, expect, it } from "vitest";

import type { EsploraTx } from "./btc-like.server";
import { omniBalanceFromTxs, parseOmniTokensResponse } from "./omni.server";
import { balancePages, firstBalanceIndex } from "../balance-pages";

const ME = "TmeAddress";
const PAYER = "TpayerAddress";

/** Omni simple send (type 0) of `amount` TSD (property 39, 8 decimals). */
function omniScript(amount: number, propertyId = 39): string {
  const amt = BigInt(Math.round(amount * 1e8)).toString(16).padStart(16, "0");
  const prop = propertyId.toString(16).padStart(8, "0");
  return `6a14` + `6f6d6e69` + `0000` + `0000` + prop + amt;
}

function tx(id: string, from: { addr: string; value: number }[], to: string, amount: number, prop = 39): EsploraTx {
  return {
    txid: id,
    vin: from.map((f) => ({ prevout: { scriptpubkey_address: f.addr, value: f.value } })),
    vout: [
      { scriptpubkey: omniScript(amount, prop), value: 0 },
      { scriptpubkey_address: to, value: 10000 },
    ],
    status: { confirmed: true, block_height: 1 },
  };
}

describe("TSD wallet balance", () => {
  it("counts a $400 TSD payment received at a sale address", () => {
    const txs = [tx("a", [{ addr: PAYER, value: 50000 }], ME, 400)];
    expect(omniBalanceFromTxs(txs, ME, 39, 8)).toBe(400);
  });

  it("subtracts TSD the merchant later sent out of that address", () => {
    const txs = [
      tx("a", [{ addr: PAYER, value: 50000 }], ME, 400),
      tx("b", [{ addr: ME, value: 10000 }, { addr: PAYER, value: 5000 }], PAYER, 150),
    ];
    expect(omniBalanceFromTxs(txs, ME, 39, 8)).toBe(250);
  });

  it("treats vin[0] as the Omni Class C sender even when vin[1] pays a larger TXC fee", () => {
    const SWEEP_DEST = "TsweepDestAddress";
    const txs = [
      tx("in", [{ addr: PAYER, value: 89999417730 }], ME, 4000),
      // Sweeping 4,000 TSD out of ME (10,000 sat dust) with SWEEP_DEST funding the fee (38,881 sats)
      tx("sweep", [{ addr: ME, value: 10000 }, { addr: SWEEP_DEST, value: 38881 }], SWEEP_DEST, 4000),
    ];
    expect(omniBalanceFromTxs(txs, ME, 39, 8)).toBe(0);
    expect(omniBalanceFromTxs([txs[1]!], SWEEP_DEST, 39, 8)).toBe(4000);
  });

  it("ignores tokens other than TSD", () => {
    const txs = [tx("a", [{ addr: PAYER, value: 50000 }], ME, 400, 7)];
    expect(omniBalanceFromTxs(txs, ME, 39, 8)).toBe(0);
  });

  it("reads authoritative TSD balances from the /tokens endpoint response", () => {
    const parsed = parseOmniTokensResponse({
      synced: true,
      tokens: [
        { property_id: 39, name: "Texas Stable Dollar", balance: "5125.28006582" },
        { property_id: 7, name: "Other", balance: "0" },
      ],
    });
    expect(parsed?.get(39)).toBe(5125.28006582);
    expect(parsed?.has(7)).toBe(false);
    expect(parseOmniTokensResponse({ synced: false, tokens: [] })).toBeNull();
    expect(parseOmniTokensResponse(null)).toBeNull();
  });
});

describe("addresses counted in the wallet balance", () => {
  it("covers every sale address from #1 to #56, not just the first 20", () => {
    const pages = balancePages({ derived: true, firstIndex: 1, lastIndex: 56 });
    const covered = pages.flatMap((p) => Array.from({ length: p.count }, (_, i) => p.start + i));
    expect(covered[0]).toBe(1);
    expect(covered[covered.length - 1]).toBe(56);
    expect(covered).toHaveLength(56);
  });

  it("includes address #0 for single-address Ethereum stores", () => {
    expect(balancePages({ derived: true, firstIndex: 0, lastIndex: 0 })).toEqual([{ start: 0, count: 1 }]);
  });

  it("always starts at the main address #0, whatever the store's sales used", () => {
    expect(firstBalanceIndex()).toBe(0);
    const pages = balancePages({ derived: true, firstIndex: firstBalanceIndex(), lastIndex: 56 });
    expect(pages[0]?.start).toBe(0);
    const covered = pages.flatMap((p) => Array.from({ length: p.count }, (_, i) => p.start + i));
    expect(covered).toHaveLength(57);
  });
});
