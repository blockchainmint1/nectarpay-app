import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { HDKey } from "@scure/bip32";
import { deriveBtcLikeAddress, deriveEvmAddress } from "./chains/derive.server";
import { ETH_NETWORK, TXC_NETWORK } from "./chains/networks";
import { canonicalizeWalletLinkPayload } from "./wallet-link-protocol";
import {
  emptyWalletSalesAggregate,
  mergeWalletSalesAggregate,
  walletSalesWireChain,
} from "./wallet-link-sales";
import { buildWalletSalesAddressPlans } from "./wallet-link-sales.server";

const root = HDKey.fromMasterSeed(new Uint8Array(32).fill(7));
const txc = root.derive("m/44'/696969'/0'").publicExtendedKey;
const eth = root.derive("m/44'/60'/0'").publicExtendedKey;

describe("wallet-link sales protocol", () => {
  it("canonicalizes signed JSON exactly like the existing wallet link", () => {
    expect(
      canonicalizeWalletLinkPayload({ z: "last", a: [1, { z: true, a: null }] }),
    ).toBe('{"a":[1,{"a":null,"z":true}],"z":"last"}');
  });

  it("uses one EVM row for every network sharing the ETH account", () => {
    expect([
      walletSalesWireChain("eth"),
      walletSalesWireChain("base"),
      walletSalesWireChain("bsc"),
      walletSalesWireChain("zcu"),
    ]).toEqual(["EVM", "EVM", "EVM", "EVM"]);
  });

  it("combines stores and keeps the address at the highest paid index", () => {
    const first = mergeWalletSalesAggregate(emptyWalletSalesAggregate(), {
      paid_count: 2,
      highest_paid_index: 8,
      highest_paid_address: "address-eight",
    });
    const combined = mergeWalletSalesAggregate(first, {
      paid_count: 3,
      highest_paid_index: 5,
      highest_paid_address: "address-five",
    });
    expect(combined).toEqual({
      paid_count: 5,
      highest_paid_index: 8,
      highest_paid_address: "address-eight",
    });
  });

  it("derives the complete current-key allowlist, including main address zero", () => {
    const plans = buildWalletSalesAddressPlans([
      {
        store_id: "store-txc",
        chain: "txc",
        xpub: txc,
        xpub_or_address: txc,
        next_address_index: 4,
      },
    ]);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.addresses).toHaveLength(4);
    expect(plans[0]?.addresses[0]).toBe(deriveBtcLikeAddress(txc, TXC_NETWORK, 0));
    expect(plans[0]?.addresses[3]).toBe(deriveBtcLikeAddress(txc, TXC_NETWORK, 3));
  });

  it("combines EVM configs into one query plan and de-duplicates addresses", () => {
    const config = {
      store_id: "store-evm",
      xpub: eth,
      xpub_or_address: eth,
      next_address_index: 3,
    };
    const plans = buildWalletSalesAddressPlans([
      { ...config, chain: "eth" },
      { ...config, chain: "base" },
    ]);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.wire).toBe("EVM");
    expect(plans[0]?.chains).toEqual(["eth", "base", "bsc", "zcu"]);
    expect(plans[0]?.addresses).toHaveLength(3);
    expect(plans[0]?.addresses[2]).toBe(deriveEvmAddress(eth, ETH_NETWORK, 2));
  });

  it("uses static and legacy shared addresses at index zero without derivation", () => {
    const legacyTronPublicKey = "04" + "a".repeat(128);
    const legacyEvmAddress = "0x" + "b".repeat(40);
    const sol = "So1" + "a".repeat(30);
    const plans = buildWalletSalesAddressPlans([
      {
        store_id: "store-static",
        chain: "tron",
        xpub: null,
        xpub_or_address: legacyTronPublicKey,
        next_address_index: 50,
      },
      {
        store_id: "store-static",
        chain: "eth",
        xpub: null,
        xpub_or_address: legacyEvmAddress,
        next_address_index: 50,
      },
      {
        store_id: "store-static",
        chain: "sol",
        xpub: null,
        xpub_or_address: sol,
        next_address_index: null,
      },
    ]);
    expect(plans.map((plan) => plan.addresses)).toEqual([
      [legacyTronPublicKey],
      [legacyEvmAddress],
      [sol],
    ]);
  });

  it("counts detected and partial payments and late payments with a transaction", () => {
    const sql = readFileSync(
      new URL("../../drizzle/migrations/0087_wallet_link_sales_locator.sql", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("i.status IN ('detected', 'underpaid', 'confirmed', 'overpaid')");
    expect(sql).toContain(
      "EXISTS (SELECT 1 FROM public.transactions t WHERE t.invoice_id = i.id)",
    );
  });

  it("claims each nonce atomically instead of checking then inserting", () => {
    const sql = readFileSync(
      new URL("../../drizzle/migrations/0087_wallet_link_sales_locator.sql", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("ON CONFLICT (nonce_hash) DO NOTHING");
  });
});
