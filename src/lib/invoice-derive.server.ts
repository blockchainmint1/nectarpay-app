// Shared invoice-derivation helper: given a store + chain (+ optional stable
// token symbol), derive the next receiving address, fetch a USD rate, and
// compute the crypto amount. Used by the hosted checkout's chain picker and
// by the public invoice API.
//
// For stablecoins (USDC / USDT / PYUSD), the receiving address is the same
// underlying chain address — the difference is which token contract /
// SPL mint the watcher monitors. Rate is pegged at $1.

import { getNetwork, getStable, type ChainKind } from "@/lib/chains/networks";
import {
  deriveBtcLikeAddress,
  deriveEvmAddress,
  deriveTronAddress,
} from "@/lib/chains/derive.server";
import { getUsdRate } from "@/lib/rates.functions";
import { EVM_SHARED_INDEX, applyTail, pickFreeTail, tailOf } from "@/lib/evm-shared-address";
import { RECYCLE_AFTER_OPEN_MS, pickRecyclableAddress } from "./evm-address-mode";

export interface DeriveResult {
  address: string;
  cryptoAmount: number;
  rate: number;
  index: number;
  chainConfigId: string;
}

export async function deriveInvoiceAddress(
  storeId: string,
  chain: ChainKind,
  fiatAmount: number,
  tokenSymbol: string | null = null,
  invoiceId: string | null = null,
): Promise<DeriveResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { isChainRetired } = await import("@/lib/network-switch");
  if (isChainRetired(chain)) throw new Error("This network is no longer available.");

  // Lightning has no derived address — we ask the shared node for a BOLT-11
  // payment request and store that string where an address would go.
  if (chain === "lightning") {
    const { LIGHTNING_ENABLED } = await import("@/lib/lightning-switch");
    if (!LIGHTNING_ENABLED) throw new Error("Lightning payments are not available.");
    const { createLightningInvoice } = await import("@/lib/lightning.server");
    const ln = await createLightningInvoice(storeId, fiatAmount, invoiceId);
    const { data: lnCfg } = await supabaseAdmin
      .from("chain_configs")
      .select("id")
      .eq("store_id", storeId)
      .eq("chain", "lightning")
      .maybeSingle();
    return {
      address: ln.paymentRequest,
      cryptoAmount: ln.btcAmount,
      rate: ln.rate,
      index: 0,
      chainConfigId: lnCfg?.id ?? "",
    };
  }

  const net = getNetwork(chain);
  if (!net) throw new Error("Unsupported chain.");

  // Rate: stable = $1; otherwise look up the chain's native asset.
  // Run config, rate, and (for EVM) store address-mode reads in parallel
  // (at most 3 concurrent calls) to keep checkout QR generation snappy.
  const baseSymbol = tokenSymbol
    ? tokenSymbol
    : chain === "base" ? "eth"
    : chain === "tron" ? "trx"
    : chain === "sol"  ? "sol"
    : chain;

  const [cfgRes, rate, evmMode] = await Promise.all([
    supabaseAdmin
      .from("chain_configs")
      .select("id, chain, xpub_or_address, xpub, next_address_index, enabled, stables")
      .eq("store_id", storeId)
      .eq("chain", chain)
      .maybeSingle(),
    tokenSymbol ? Promise.resolve(1) : getUsdRate(baseSymbol).catch(() => 0),
    net.kind === "evm"
      ? supabaseAdmin
          .from("stores")
          .select("evm_address_rotation, evm_address_reuse")
          .eq("id", storeId)
          .maybeSingle()
          .then((r) => ({
            rotation: (r.data as { evm_address_rotation?: boolean } | null)?.evm_address_rotation !== false,
            reuse: (r.data as { evm_address_reuse?: boolean } | null)?.evm_address_reuse !== false,
          }))
      : Promise.resolve({ rotation: false, reuse: false }),
  ]);
  const cfg = cfgRes.data;
  if (!cfg || !cfg.enabled) {
    throw new Error(`Chain '${chain}' is not configured for this store.`);
  }

  // Validate stable opt-in.
  if (tokenSymbol) {
    const enabledStables = ((cfg.stables ?? []) as string[]).map((s) => s.toUpperCase());
    if (!enabledStables.includes(tokenSymbol.toUpperCase())) {
      throw new Error(`${tokenSymbol} is not enabled on ${chain} for this store.`);
    }
    if (!getStable(chain, tokenSymbol)) {
      throw new Error(`${tokenSymbol} isn't supported on ${chain}.`);
    }
  }

  // Rate first, so a failed price lookup never uses up an address number.
  if (!rate || rate <= 0) throw new Error("Could not fetch exchange rate.");
  const baseAmount = fiatAmount / rate;

  let address: string;
  // Rotating derivation starts at 1: index 0 is the account's main address,
  // used only by single-address EVM mode below (strict amount matching).
  // A fresh index is claimed atomically (claim_address_index) right before it
  // is derived, so two sales created at once never share an address.
  let index = Math.max(1, cfg.next_address_index ?? 0);
  const claimIndex = async (): Promise<number> => {
    const { data: claimed, error: claimErr } = await supabaseAdmin.rpc("claim_address_index", { _config_id: cfg.id });
    if (claimErr || typeof claimed !== "number") {
      throw new Error("Could not reserve a receiving address — please try again.");
    }
    return claimed;
  };
  let recycledEvmAddress = false;
  let evmSharedAddress = false;
  const xpub = cfg.xpub ?? cfg.xpub_or_address;

  if (net.kind === "btc-like") {
    index = await claimIndex();
    address = deriveBtcLikeAddress(xpub, net, index);
  } else if (net.kind === "evm" && !evmMode.rotation) {
    // Rotation switched off (the default for new stores): every EVM invoice is
    // paid to the wallet's main address (#0) — the one the merchant's wallet
    // shows first, so funds are never hidden past a gap limit. Concurrent
    // invoices are told apart by a unique amount tail and matched strictly
    // (src/lib/evm-shared-address.ts).
    index = EVM_SHARED_INDEX;
    address = deriveEvmAddress(xpub, net, EVM_SHARED_INDEX);
    evmSharedAddress = true;
  } else if (net.kind === "evm") {
    // EVM is account-based — each derived address must be swept individually
    // (gas per address per token). When an invoice expires unpaid, the index
    // is wasted forever unless we recycle it. "Rotate and recycle" stores may
    // reuse an idle address once no sale on it (on any EVM network) is open
    // and its last sale's late-payment hour is over; else derive a fresh one.
    // "Rotate and never reuse" stores always get a brand-new address.
    const recycled = evmMode.reuse
      ? await findRecyclableEvmAddress(supabaseAdmin, storeId, chain)
      : null;
    if (recycled) {
      address = recycled.address;
      index = recycled.address_index ?? index;
      recycledEvmAddress = true;
    } else {
      index = await claimIndex();
      address = deriveEvmAddress(xpub, net, index);
    }
  } else if (net.kind === "tron") {
    if (xpub.startsWith("T")) {
      address = xpub;
      index = 0;
    } else {
      index = await claimIndex();
      address = deriveTronAddress(xpub, index);
    }
  } else {
    address = cfg.xpub_or_address;
    index = 0;
  }



  // ---- Amount-nonce disambiguation ----
  // For chains where the receiving address is shared across invoices (Solana
  // always; Tron in static-T-address mode), we can't tell two pending invoices
  // apart by address alone. Nudge the crypto amount with a unique 3-digit nonce
  // in decimal places 3–5 (e.g. 69.65 USDT → 69.65042 USDT) so the watcher can
  // match incoming payments by (address, token, amount±tolerance).
  const isSharedAddress =
    net.kind === "solana" || (net.kind === "tron" && xpub.startsWith("T")) || evmSharedAddress;
  let cryptoAmount: number;
  let evmSharedAlreadyRegistered = false;
  if (evmSharedAddress) {
    const [tailAmount, existingDerived] = await Promise.all([
      applyEvmSharedTail(supabaseAdmin, address, tokenSymbol, baseAmount),
      supabaseAdmin
        .from("derived_addresses")
        .select("address")
        .eq("chain_config_id", cfg.id)
        .eq("address_index", index)
        .maybeSingle(),
    ]);
    cryptoAmount = tailAmount;
    evmSharedAlreadyRegistered =
      !!existingDerived.data &&
      existingDerived.data.address.toLowerCase() === address.toLowerCase();
  } else if (isSharedAddress) {
    cryptoAmount = await applyAmountNonce(
      supabaseAdmin,
      chain,
      address,
      tokenSymbol,
      baseAmount,
    );
  } else {
    cryptoAmount = Number(baseAmount.toFixed(8));
  }

  // Bump address counter + log derivation. Skip for:
  //   - shared-address chains (Solana, Tron-static)
  //   - recycled EVM addresses (derived_addresses row already exists)
  //   - already-registered single-address EVM (#0)
  const isStaticShared =
    net.kind === "solana" || (net.kind === "tron" && xpub.startsWith("T")) || evmSharedAddress;
  const needsDerivedUpsert =
    (evmSharedAddress && !evmSharedAlreadyRegistered) ||
    (!isStaticShared && !recycledEvmAddress);
  // Only register brand-new EVM addresses with Alchemy webhooks; recycled and
  // already-registered #0 addresses are already covered (and alchemy-sync cron
  // reconciles every 5 minutes as a safety net).
  const needsAlchemyRegister =
    net.kind === "evm" &&
    chain !== "zcu" &&
    !recycledEvmAddress &&
    !evmSharedAlreadyRegistered &&
    !!process.env["ALCHEMY_AUTH_TOKEN"];

  if (needsDerivedUpsert || needsAlchemyRegister) {
    const tasks: PromiseLike<unknown>[] = [];
    if (needsDerivedUpsert) {
      tasks.push(
        supabaseAdmin
          .from("derived_addresses")
          .upsert(
            {
              chain_config_id: cfg.id,
              store_id: storeId,
              address,
              address_index: index,
            },
            { onConflict: "chain_config_id,address_index" },
          )
          .then(({ error: upsertAddressError }) => {
            if (upsertAddressError) {
              console.error("[invoice-derive] failed to register derived address:", upsertAddressError);
            }
          }),
      );
    }
    if (needsAlchemyRegister) {
      tasks.push(
        (async () => {
          try {
            const { registerEvmAddressEverywhere } = await import("./alchemy-notify.server");
            await Promise.race([
              registerEvmAddressEverywhere(address),
              new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000)),
            ]);
          } catch (e) {
            console.error("[invoice-derive] EVM webhook registration failed:", e);
          }
        })(),
      );
    }
    await Promise.all(tasks);
  }


  return { address, cryptoAmount, rate, index, chainConfigId: cfg.id };
}

// 3-digit nonce in decimal places 3–5 of the crypto amount.
// final = ceil(base*100)/100 + nonce/1e5
// Picks a nonce in [1..999] that isn't already in use among currently-pending
// invoices on the same (chain, address, token_symbol). Caller invariant: the
// returned amount is >= base (we ceil cents before adding the nonce), so we
// never underbill the customer.
export const AMOUNT_NONCE_TOLERANCE = 0.000005; // half a step at 5 decimals

async function applyAmountNonce(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseAdmin: any,
  chain: string,
  address: string,
  tokenSymbol: string | null,
  baseAmount: number,
): Promise<number> {
  const { data: pend } = await supabaseAdmin
    .from("invoices")
    .select("crypto_amount, token_symbol")
    .eq("chain", chain)
    .eq("address", address)
    .in("status", ["pending", "detected", "underpaid"])
    .not("crypto_amount", "is", null);

  const used = new Set<number>();
  for (const r of (pend ?? []) as Array<{ crypto_amount: number; token_symbol: string | null }>) {
    const sameToken = (r.token_symbol ?? null) === (tokenSymbol ?? null);
    if (!sameToken) continue;
    // Extract the last 3 digits at positions 3–5 (the nonce slot).
    const milli5 = Math.round(Number(r.crypto_amount) * 1e5);
    used.add(milli5 % 1000);
  }

  // Find an unused nonce in [1..999]. 0 is reserved (means "no nonce").
  let nonce = -1;
  for (let i = 1; i < 1000; i++) {
    // Start from a pseudo-random offset so concurrent inserts spread out.
    const candidate = ((Math.floor(Math.random() * 999) + i) % 999) + 1;
    if (!used.has(candidate)) {
      nonce = candidate;
      break;
    }
  }
  if (nonce < 0) {
    // Pool exhausted (1000 pending invoices on one address+token — extremely
    // unlikely). Fall back to base amount without nonce.
    return Number(baseAmount.toFixed(8));
  }

  const centsCeil = Math.ceil(baseAmount * 100); // round up to next cent
  const adjusted = centsCeil / 100 + nonce / 1e5;
  return Number(adjusted.toFixed(8));
}

/**
 * Unique amount tail for single-address EVM invoices. Open invoices on the
 * address with the same token may pay on any EVM chain (stables share one
 * option across Ethereum/Base/BSC), so tails are reserved across all of them.
 */
async function applyEvmSharedTail(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseAdmin: any,
  address: string,
  tokenSymbol: string | null,
  baseAmount: number,
): Promise<number> {
  const isStable = tokenSymbol != null;
  const { data: pend } = await supabaseAdmin
    .from("invoices")
    .select("crypto_amount, token_symbol")
    .ilike("address", address)
    .in("status", ["pending", "detected", "underpaid"])
    .not("crypto_amount", "is", null);
  const used = new Set<number>();
  for (const r of (pend ?? []) as Array<{ crypto_amount: number; token_symbol: string | null }>) {
    if ((r.token_symbol ?? "").toUpperCase() !== (tokenSymbol ?? "").toUpperCase()) continue;
    used.add(tailOf(Number(r.crypto_amount), isStable));
  }
  const tail = pickFreeTail(used);
  if (tail < 0) {
    throw new Error("Too many open payments on this wallet right now — please try again in a few minutes.");
  }
  return applyTail(baseAmount, tail, isStable);
}

/**
 * Find an EVM address from a prior invoice on this store+chain that we can
 * safely hand to a new invoice ("rotate and recycle" stores only).
 *
 * EVM is account-based: each derived address has to be swept individually
 * (gas per address per token), so we recycle idle addresses. An address
 * qualifies only when no sale on it is open and every sale on it opened over
 * an hour ago and expired more than its late-payment hour ago
 * (addressReusable, src/lib/evm-address-mode.ts) — so a late payment for an
 * old sale can never be credited to the shopper who got the address next.
 *
 * Returns the recycled address + its original derivation index, or null.
 */
async function findRecyclableEvmAddress(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabaseAdmin: any,
  storeId: string,
  chain: string,
): Promise<{ address: string; address_index: number | null } | null> {
  const cutoffIso = new Date(Date.now() - RECYCLE_AFTER_OPEN_MS).toISOString();

  // Load candidate prior invoices and currently-valid derived addresses in parallel.
  const [{ data: candidates }, { data: validRows }] = await Promise.all([
    supabaseAdmin
      .from("invoices")
      .select("address, address_index, created_at")
      .eq("store_id", storeId)
      .eq("chain", chain)
      .not("address", "is", null)
      .gte("address_index", 1) // index 0 is never handed out
      .lt("created_at", cutoffIso)
      .order("created_at", { ascending: true })
      .limit(100),
    supabaseAdmin
      .from("derived_addresses")
      .select("address")
      .eq("store_id", storeId),
  ]);
  const validAddresses = new Set(
    ((validRows ?? []) as Array<{ address: string }>).map((r) => r.address.toLowerCase()),
  );

  const list = (candidates ?? []) as Array<{ address: string; address_index: number | null }>;
  if (list.length === 0) return null;

  // Every sale on those addresses, on ANY network: one EVM address serves
  // Ethereum, Base and BSC, so an open Base sale must block an Ethereum reuse.
  // One query for all candidates instead of one per address.
  const lookup = Array.from(new Set(list.flatMap((c) => [c.address, c.address.toLowerCase()])));
  const { data: siblings, error: sibErr } = await supabaseAdmin
    .from("invoices")
    .select("address, status, created_at, expires_at")
    .eq("store_id", storeId)
    .in("address", lookup);
  if (sibErr) {
    console.error("[invoice-derive] recycle sibling check failed:", sibErr.message);
    return null; // never recycle blind — derive a fresh address instead
  }
  return pickRecyclableAddress(list, siblings ?? [], validAddresses, Date.now());
}
