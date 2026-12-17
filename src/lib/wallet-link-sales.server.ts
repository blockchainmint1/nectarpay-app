// Server-only sales locator for the BeeKeeper wallet. The route authenticates
// the TXC identity signature and claims the nonce before calling this module.
import { createHash } from "crypto";
import {
  deriveBtcLikeAddress,
  deriveEvmAddress,
  deriveTronAddress,
  isXpubLike,
} from "@/lib/chains/derive.server";
import { getNetwork, type ChainKind } from "@/lib/chains/networks";
import {
  emptyWalletSalesAggregate,
  mergeWalletSalesAggregate,
  WALLET_SALES_DB_CHAINS,
  WALLET_SALES_WIRE_ORDER,
  walletSalesWireChain,
  type WalletSalesAggregate,
  type WalletSalesReply,
  type WalletSalesWireChain,
} from "./wallet-link-sales";

const NONCE_WINDOW_MS = 5 * 60_000;
// A corrupt counter must not turn a signed read into unbounded CPU work. This
// is far above any real merchant history and above BeeKeeper's own scan cap.
const MAX_LOCATOR_INDEX = 100_000;

export interface WalletSalesConfig {
  store_id: string;
  chain: string;
  xpub: string | null;
  xpub_or_address: string | null;
  next_address_index: number | null;
}

export interface WalletSalesAddressPlan {
  storeId: string;
  wire: WalletSalesWireChain;
  chains: string[];
  addresses: string[];
  evm: boolean;
}

function lastConfiguredIndex(config: WalletSalesConfig): number {
  const next = config.next_address_index ?? 1;
  if (!Number.isSafeInteger(next) || next < 0 || next - 1 > MAX_LOCATOR_INDEX) {
    throw new Error("A linked wallet address counter is outside the supported range.");
  }
  return Math.max(0, next - 1);
}

/** Build allowlists from current keys, never from stale derivation history. */
export function buildWalletSalesAddressPlans(
  configs: WalletSalesConfig[],
): WalletSalesAddressPlan[] {
  const plans = new Map<
    string,
    {
      storeId: string;
      wire: WalletSalesWireChain;
      chains: Set<string>;
      addresses: Set<string>;
    }
  >();

  for (const config of configs) {
    const wire = walletSalesWireChain(config.chain);
    if (!wire) continue;
    const key = (config.xpub ?? config.xpub_or_address ?? "").trim();
    if (!key) continue;
    const network = getNetwork(config.chain as ChainKind);
    // ISK is reserved in the chain enum but is not a NectarPay checkout network
    // yet. Never invent derivation parameters for an unknown configured key.
    if (!network || network.kind === "lightning") continue;

    const planKey = `${config.store_id}:${wire}`;
    const plan = plans.get(planKey) ?? {
      storeId: config.store_id,
      wire,
      chains: new Set<string>(),
      addresses: new Set<string>(),
    };
    for (const chain of WALLET_SALES_DB_CHAINS[wire]) plan.chains.add(chain);

    if (network.kind === "solana" || !isXpubLike(key)) {
      // Static-address mode also covers legacy saved Tron public keys and
      // raw EVM receive addresses. They cannot be derived, but historical
      // sales still match the exact address currently on file at index zero.
      plan.addresses.add(key);
    } else {
      const lastIndex = lastConfiguredIndex(config);
      for (let index = 0; index <= lastIndex; index++) {
        if (network.kind === "btc-like") {
          plan.addresses.add(deriveBtcLikeAddress(key, network, index));
        } else if (network.kind === "evm") {
          plan.addresses.add(deriveEvmAddress(key, network, index));
        } else if (network.kind === "tron") {
          plan.addresses.add(deriveTronAddress(key, index));
        }
      }
    }
    plans.set(planKey, plan);
  }

  return Array.from(plans.values()).map((plan) => ({
    storeId: plan.storeId,
    wire: plan.wire,
    chains: Array.from(plan.chains),
    addresses: Array.from(plan.addresses),
    evm: plan.wire === "EVM",
  }));
}

export async function claimWalletLinkSalesNonce(
  nonce: string,
  issuedAtMs: number,
): Promise<boolean> {
  const nonceHash = createHash("sha256")
    .update(`hm-link-sales:${nonce.toLowerCase()}`)
    .digest("hex");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("claim_wallet_link_sales_nonce", {
    _nonce_hash: nonceHash,
    _expires_at: new Date(issuedAtMs + NONCE_WINDOW_MS).toISOString(),
  });
  if (error) throw new Error("Could not validate the request nonce.");
  return data === true;
}

export async function locateWalletLinkSales(
  identityAddress: string,
): Promise<WalletSalesReply> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: account, error: accountError } = await supabaseAdmin
    .from("wallet_accounts")
    .select("user_id")
    .eq("wallet_address", identityAddress)
    .order("first_seen_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (accountError) throw new Error("Could not read the wallet registration.");
  if (!account) return { linked: false, chains: [] };

  const { data: codes, error: codesError } = await supabaseAdmin
    .from("wallet_link_codes")
    .select("store_id")
    .eq("created_by", account.user_id)
    .not("used_at", "is", null)
    .order("used_at", { ascending: true });
  if (codesError) throw new Error("Could not read the wallet links.");
  const storeIds = Array.from(new Set((codes ?? []).map((code) => code.store_id)));
  if (storeIds.length === 0) return { linked: false, chains: [] };

  const { data: configs, error: configsError } = await supabaseAdmin
    .from("chain_configs")
    .select("store_id, chain, xpub, xpub_or_address, next_address_index")
    .in("store_id", storeIds)
    .order("store_id", { ascending: true })
    .order("chain", { ascending: true });
  if (configsError) throw new Error("Could not read the linked wallet keys.");

  const totals = new Map<WalletSalesWireChain, WalletSalesAggregate>();
  for (const plan of buildWalletSalesAddressPlans(configs ?? [])) {
    if (plan.addresses.length === 0) continue;
    const { data, error } = await supabaseAdmin.rpc("wallet_link_sales_for_addresses", {
      _store_id: plan.storeId,
      _chains: plan.chains,
      _addresses: plan.addresses,
      _evm: plan.evm,
    });
    if (error) throw new Error("Could not total the linked wallet sales.");
    const row = data?.[0];
    const aggregate: WalletSalesAggregate = {
      paid_count: Number(row?.paid_count ?? 0),
      highest_paid_index: row?.highest_paid_index ?? null,
      highest_paid_address: row?.highest_paid_address ?? null,
    };
    totals.set(
      plan.wire,
      mergeWalletSalesAggregate(totals.get(plan.wire) ?? emptyWalletSalesAggregate(), aggregate),
    );
  }

  return {
    linked: true,
    chains: WALLET_SALES_WIRE_ORDER.filter((wire) => totals.has(wire)).map((wire) => {
      const total = totals.get(wire) ?? emptyWalletSalesAggregate();
      return { chain: wire, ...total };
    }),
  };
}
