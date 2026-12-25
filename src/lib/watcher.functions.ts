// Main watcher orchestrator. Called by the cron route every minute.
// For each chain_config with an xpub:
//   1) Ensure the next batch of derived addresses exists
//   2) Poll the chain for incoming credits to those addresses
//   3) Match credits to open invoices, mark paid/underpaid, emit notifications & webhooks

import { BTC_NETWORK, TXC_NETWORK, ETH_NETWORK, getNetwork, isBtcLikeChain, type BtcLikeNetwork, type ChainKind, EVM_NETWORKS, TRON_NETWORK, SOL_NETWORK, ZCU_NETWORK, isFastFinality, type EvmNetwork } from "./chains/networks";
import { getZcuBlockNumber, getZcuTransfersTo } from "./chains/zcu.server";
import { deriveBtcLikeAddress, deriveEvmAddress, deriveTronAddress } from "./chains/derive.server";
import { extractIncoming, getAddressTxs, getTipHeight, type EsploraTx } from "./chains/btc-like.server";
import { extractOmniIncoming } from "./chains/omni.server";
import { getOmniToken } from "./chains/networks";
import { getBlockNumber, getTransfersTo } from "./chains/evm.server";
import { getTronBlockNumber, getTronTransfersTo } from "./chains/tron.server";
import { getSolanaSlot, getSolanaCreditsTo } from "./chains/solana.server";
import { planOpenAddressScans } from "./watcher-scan-plan";
import { notifyUser } from "./notify.server";
import { getUsdRate } from "./rates.functions";
import { identifyEvmAsset } from "./chains/evm-asset";
import { claimStickerCredit } from "./sticker-scan.server";
import { stickerPaymentInWindow } from "./sticker-settlement";
import { isSharedEvmInvoice, pickSharedInvoice } from "./evm-shared-address";
import { EVM_FINAL_CHECK_CHAINS, LATE_CHECK_DELAY_MS, LATE_CHECK_LOOKBACK_MS, confirmingExpiryCutoff, missedPaymentReason, planExpiry, saleWindow } from "./expiry-final-check";
import { BSC_NETWORK } from "./chains/networks";
import { bscScanRange, getBscStableTransfersTo, getBscTip } from "./bsc-mistake-watch.server";

const ADDRESS_WINDOW = 20; // BIP44 gap-limit-style lookahead per chain_config

/**
 * Clock-skew / propagation grace. A payment can legitimately land a couple of
 * minutes "before" the invoice row if node timestamps drift or the customer
 * pre-broadcast, but nothing older than this can belong to the invoice.
 */
const PRE_INVOICE_GRACE_MS = 10 * 60 * 1000;

/**
 * True when an on-chain credit happened BEFORE the invoice was created.
 * Addresses get reused/recycled (EVM especially), so an old transaction on the
 * same address must never settle a new invoice.
 *
 * `txTimeMs == null` means mempool / unknown time — that's a live payment, keep it.
 */
export function creditPredatesInvoice(
  txTimeMs: number | null | undefined,
  invoiceCreatedAt: string | null | undefined,
): boolean {
  if (txTimeMs == null || !Number.isFinite(txTimeMs) || txTimeMs <= 0) return false;
  if (!invoiceCreatedAt) return false;
  const created = Date.parse(invoiceCreatedAt);
  if (!Number.isFinite(created)) return false;
  return txTimeMs < created - PRE_INVOICE_GRACE_MS;
}

export interface WatcherResult {
  chain: string;
  addresses: number;
  credits: number;
  invoicesUpdated: number;
  error?: string;
}

/**
 * Effective confirmations required for this credit. The merchant can opt into
 * mempool (0-conf) acceptance per finality tier — fast (Base/BSC/Sol/Tron) or
 * slow (BTC/ETH L1/TXC) — and `mempool_max_usd` caps which invoices qualify.
 *
 * TSD on TEXITcoin is special-cased: instant (mempool) acceptance is ON by
 * default, capped by `tsd_instant_max_usd` (default $250), because it's the
 * flagship in-person rail. Merchants can turn it off per store.
 */
function effectiveConfsRequired(
  store: {
    default_confirmations_required?: number | null;
    mempool_max_usd?: number | null;
    mempool_accept_fast?: boolean | null;
    mempool_accept_slow?: boolean | null;
    tsd_instant?: boolean | null;
    tsd_instant_max_usd?: number | null;
  } | null | undefined,
  netDefault: number,
  paidUsd: number,
  chain: string,
  tokenSymbol?: string | null,
): number {
  // TSD on TXC → yolo the mempool by default.
  if (chain === "txc" && (tokenSymbol ?? "").toUpperCase() === "TSD") {
    const on = store?.tsd_instant ?? true;
    if (on) {
      const cap = store?.tsd_instant_max_usd == null ? 250 : Number(store.tsd_instant_max_usd);
      if (!Number.isFinite(cap) || cap <= 0 || paidUsd <= cap) return 0;
    }
  }
  const tierOn = isFastFinality(chain)
    ? !!store?.mempool_accept_fast
    : !!store?.mempool_accept_slow;
  if (tierOn) {
    const cap = store?.mempool_max_usd == null ? null : Number(store.mempool_max_usd);
    if (cap == null || cap <= 0 || paidUsd <= cap) return 0;
  }
  return store?.default_confirmations_required ?? netDefault;
}


async function markInvoiceDetected(invoiceId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: inv } = await supabaseAdmin
    .from("invoices")
    .select("status")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!inv || inv.status !== "pending") return false;
  const { error } = await supabaseAdmin
    .from("invoices")
    .update({ status: "detected" })
    .eq("id", invoiceId)
    .eq("status", "pending");
  return !error;
}


async function ensureAddresses(
  chainConfigId: string,
  storeId: string,
  xpub: string,
  derive: (i: number) => string,
  startIndex: number,
  endIndex: number,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: existing } = await supabaseAdmin
    .from("derived_addresses")
    .select("address_index, address")
    .eq("chain_config_id", chainConfigId);
  const have = new Map((existing ?? []).map((r) => [r.address_index, r.address]));
  const rows: { chain_config_id: string; store_id: string; address: string; address_index: number }[] =
    [];
  for (let i = startIndex; i <= endIndex; i++) {
    try {
      const address = derive(i);
      if ((have.get(i) ?? "").toLowerCase() === address.toLowerCase()) continue;
      rows.push({
        chain_config_id: chainConfigId,
        store_id: storeId,
        address,
        address_index: i,
      });
    } catch (e) {
      console.error(`derive ${i} failed`, e);
    }
  }
  if (rows.length) {
    const { error } = await supabaseAdmin
      .from("derived_addresses")
      .upsert(rows, { onConflict: "chain_config_id,address_index" });
    if (error) {
      console.error("[watcher] ensureAddresses upsert failed:", error);
    }
  }
}

export async function recordTransaction(
  invoiceId: string,
  txHash: string,
  amount: number,
  confirmations: number,
  blockHeight: number | null,
  isConfirmed: boolean,
  tokenSymbol: string | null = null,
  /** On-chain time of the credit in ms (null = mempool/unknown). */
  txTimeMs: number | null = null,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Backstop: never credit an invoice with money that moved before the invoice
  // existed. Every chain path passes the on-chain time; this is the last gate.
  if (txTimeMs != null) {
    const { data: invRow } = await supabaseAdmin
      .from("invoices")
      .select("created_at")
      .eq("id", invoiceId)
      .maybeSingle();
    if (creditPredatesInvoice(txTimeMs, invRow?.created_at ?? null)) {
      console.warn(`[watcher] tx ${txHash} predates invoice ${invoiceId}; ignoring`);
      return false;
    }
  }

  const { data: existing } = await supabaseAdmin
    .from("transactions")
    .select("id")
    .eq("invoice_id", invoiceId)
    .eq("tx_hash", txHash)
    .maybeSingle();
  const now = new Date().toISOString();

  // Cross-invoice guard: a single on-chain tx can only pay ONE invoice. EVM
  // addresses get recycled, so a later invoice on the same address can
  // re-discover an older tx — never link it to a second invoice.
  if (!existing) {
    const { data: claimed } = await supabaseAdmin
      .from("transactions")
      .select("id, invoice_id")
      .eq("tx_hash", txHash)
      .neq("invoice_id", invoiceId)
      .limit(1);
    if (claimed?.length) {
      console.warn(`[watcher] tx ${txHash} already credited to invoice ${claimed[0].invoice_id}; skipping ${invoiceId}`);
      return false;
    }
  }

  if (existing) {
    const { error } = await supabaseAdmin
      .from("transactions")
      .update({
        confirmations,
        block_height: blockHeight,
        confirmed_at: isConfirmed ? now : null,
      })
      .eq("id", existing.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseAdmin.from("transactions").insert({
      invoice_id: invoiceId,
      tx_hash: txHash,
      amount,
      confirmations,
      block_height: blockHeight,
      first_seen_at: now,
      confirmed_at: isConfirmed ? now : null,
      token_symbol: tokenSymbol,
    });
    if (error) throw new Error(error.message);
  }
  return true;
}


/**
 * Sum every CONFIRMED transaction on this invoice into a USD total. This is
 * how underpayment top-ups settle: the second tx isn't evaluated alone — we
 * add it to whatever the address already received.
 *
 * - Native invoices (token_symbol IS NULL): all credits use the invoice's
 *   locked USD rate so a small market wiggle between quote and payment
 *   doesn't show as underpaid.
 * - Stable invoices: each credit is 1 USD per token.
 */
export async function totalPaidUsdForInvoice(
  invoiceId: string,
  invoiceTokenSymbol: string | null,
  lockedRate: number | null,
): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: txs } = await supabaseAdmin
    .from("transactions")
    .select("amount, token_symbol, confirmed_at")
    .eq("invoice_id", invoiceId)
    .not("confirmed_at", "is", null);
  if (!txs?.length) return 0;
  const isStable = !!invoiceTokenSymbol;
  let total = 0;
  for (const t of txs) {
    const amt = Number(t.amount);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    total += isStable ? amt : amt * (lockedRate ?? 0);
  }
  return total;
}

/**
 * eGiving community split: when an opted-in store receives one send-to-many
 * TSD payment covering its discounted share, tag the invoice and return the
 * discounted amount due. Otherwise returns the full invoice amount.
 */
async function applyEgiving(
  invoiceId: string,
  store: { egiving_enabled?: boolean | null; egiving_discount_pct?: number | string | null } | null,
  tokenSymbol: string | null,
  credit: { sendToMany?: boolean; splitRecipients?: Array<{ address: string | null; amount: number }> },
  merchantAddress: string,
  creditUsd: number,
  invoiceUsd: number,
): Promise<number> {
  if (!credit.sendToMany || !store?.egiving_enabled) return invoiceUsd;
  const { egivingDecision } = await import("./egiving");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const addrs = (credit.splitRecipients ?? []).map((r) => r.address).filter((a): a is string => !!a && a !== merchantAddress);
  const loadReg = async () => addrs.length
    ? (await supabaseAdmin.rpc("donation_settlement_recipients", { _invoice: invoiceId, _addresses: addrs })).data
    : [] as Array<{ address: string; kind: string }>;
  let reg = await loadReg();
  // An unknown address may be a church HME Give just approved: re-check their list once.
  if ((reg ?? []).length < addrs.length) {
    const { syncHmeGive } = await import("./hme-give-registry.server");
    const s = await syncHmeGive(30);
    if (s.applied) reg = await loadReg();
  }
  const registry = new Map((reg ?? []).map((r) => [r.address, r.kind as "church" | "program"]));
  const d = egivingDecision({ store, tokenSymbol, sendToMany: true, creditUsd, invoiceUsd, merchantAddress, recipients: credit.splitRecipients, registry });
  if (!d.program) return invoiceUsd;
  await supabaseAdmin
    .from("invoices")
    .update({ payment_program: d.program, discount_usd: d.discountUsd, discount_pct: d.discountPct })
    .eq("id", invoiceId);
  return d.amountDueUsd;
}

export async function settleInvoice(
  invoiceId: string,
  _ignoredLatestCreditUsd: number,
  amountDueUsd: number,
  verifiedExpiredSticker = false,
): Promise<{ status: string; changed: boolean; paidUsd: number }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: inv } = await supabaseAdmin
    .from("invoices")
    .select("id, status, store_id, chain, address, fiat_amount, fiat_currency, external_order_id, token_symbol, rate, stores(name, owner_id, webhook_url, webhook_secret)")
    .eq("id", invoiceId)
    .single();
  if (!inv || ["confirmed", "overpaid", "cancelled", "failed"].includes(inv.status) || (inv.status === "expired" && !verifiedExpiredSticker)) {
    return { status: inv?.status ?? "unknown", changed: false, paidUsd: 0 };
  }

  const lockedRate = inv.rate == null ? null : Number(inv.rate);
  const paidAmountUsd = await totalPaidUsdForInvoice(inv.id, inv.token_symbol ?? null, lockedRate);

  // Shortfall cushion: accept a payment that lands within 1% of the invoice
  // total, capped at $25 so a large invoice can't give away a big amount.
  const shortTolerance = Math.min(amountDueUsd * 0.01, 25) + 0.005;
  // Overage flag: anything more than 1% (and at least $1) above the total is
  // still treated as paid, but recorded as an overpayment so it can be seen.
  const overTolerance = Math.max(amountDueUsd * 0.01, 1);
  const isPaid = paidAmountUsd + shortTolerance >= amountDueUsd;
  const isOverpaid = isPaid && paidAmountUsd > amountDueUsd + overTolerance;
  const shortfallUsd = Math.max(amountDueUsd - paidAmountUsd, 0);
  const overageUsd = Math.max(paidAmountUsd - amountDueUsd, 0);
  const newStatus: "confirmed" | "overpaid" | "underpaid" | typeof inv.status = isOverpaid
    ? "overpaid"
    : isPaid
      ? "confirmed"
      : paidAmountUsd > 0
        ? "underpaid"
        : inv.status;
  if (newStatus === inv.status) return { status: newStatus, changed: false, paidUsd: paidAmountUsd };


  // Atomic claim: only flip the row if it's still in a pre-settlement state.
  // Two watcher runs can race the same invoice — the loser updates 0 rows and
  // must NOT send notifications/webhooks again.
  const { data: claimedRows } = await supabaseAdmin
    .from("invoices")
    .update({ status: newStatus })
    .eq("id", invoiceId)
    .not("status", "in", verifiedExpiredSticker ? '("confirmed","overpaid","cancelled","failed")' : '("confirmed","overpaid","expired","cancelled","failed")')
    .select("id");
  if (!claimedRows?.length) {
    return { status: newStatus, changed: false, paidUsd: paidAmountUsd };
  }

  const store = inv.stores as { name: string | null; owner_id: string; webhook_url: string | null; webhook_secret: string | null } | null;
  // Store callbacks first: the status change above already saved them
  // (invoices_enqueue_webhooks), so if this run is cut short the watcher
  // sends them on its next tick. Slower emails follow.
  try {
    const { deliverInvoiceWebhooksNow } = await import("./webhook-outbox.server");
    await deliverInvoiceWebhooksNow(inv.id);
  } catch (err) {
    console.error(`webhook send failed (invoice ${inv.id}):`, err);
  }
  if (isPaid) {
    try {
      const { sendCustomerReceipt } = await import("./email/customer-receipt.server");
      await sendCustomerReceipt(invoiceId);
    } catch (error) {
      console.error("[receipt] settlement receipt failed", { invoiceId, message: error instanceof Error ? error.message : "send failed" });
    }
  }
  const ownerId = store?.owner_id;
  if (ownerId) {
    const currency = (inv.fiat_currency || "USD").toUpperCase();
    const formatMoney = (amount: number) =>
      new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
    const storeName = store.name?.trim() || "Your store";
    const chainLabel = inv.chain === "bsc" ? "BNB Chain" : inv.chain?.toUpperCase() || "Crypto";
    const paymentMethod = inv.token_symbol
      ? `${inv.token_symbol.toUpperCase()} on ${chainLabel}`
      : chainLabel;
    const shortAccepted = isPaid && !isOverpaid && shortfallUsd > 0.005;
    const event = isOverpaid ? "invoice_overpaid" : isPaid ? "invoice_paid" : "invoice_underpaid";
    const subject = isOverpaid
      ? `⚠️ ${storeName} was overpaid · ${formatMoney(overageUsd)} extra`
      : isPaid
        ? `🎉 ${storeName} made a sale · ${formatMoney(paidAmountUsd)}`
        : `${storeName} received an underpayment`;
    const text = isOverpaid
      ? `${storeName}: invoice ${invoiceId.slice(0, 8)} received ${formatMoney(paidAmountUsd)} against ${formatMoney(amountDueUsd)} via ${paymentMethod} — ${formatMoney(overageUsd)} more than expected. The sale is marked paid; the overage needs review.`
      : isPaid
        ? `${storeName} made a sale! Invoice ${invoiceId.slice(0, 8)} was paid in full (${formatMoney(paidAmountUsd)} of ${formatMoney(amountDueUsd)}) via ${paymentMethod}.${shortAccepted ? ` Accepted within tolerance — ${formatMoney(shortfallUsd)} short.` : ""}`
        : `${storeName}: invoice ${invoiceId.slice(0, 8)} received only ${formatMoney(paidAmountUsd)} of ${formatMoney(amountDueUsd)} via ${paymentMethod}.`;
    await notifyUser(ownerId, {
      event,
      subject,
      text,
      storeId: inv.store_id,
      metadata: {
        storeName,
        invoiceId: invoiceId.slice(0, 8),
        invoiceUuid: invoiceId,
        amountDue: formatMoney(amountDueUsd),
        amountReceived: formatMoney(paidAmountUsd),
        paymentMethod,
        orderId: inv.external_order_id,
        differenceLabel: isOverpaid
          ? `${formatMoney(overageUsd)} over`
          : shortAccepted
            ? `${formatMoney(shortfallUsd)} short (accepted)`
            : !isPaid
              ? `${formatMoney(shortfallUsd)} short`
              : null,
      },
    });
  }

  // If this invoice backs a Terminal Kit checkout, forward the order to
  // BlockchainMint for fulfillment as soon as it confirms.
  if (newStatus === "confirmed" || newStatus === "overpaid") {
    try {
      const { forwardKitOrderToBmForInvoice } = await import("./bm-fulfillment.server");
      await forwardKitOrderToBmForInvoice(inv.id);
    } catch (err) {
      console.error(`bm handoff failed (invoice ${inv.id}):`, err);
    }
  }

  return { status: newStatus, changed: true, paidUsd: paidAmountUsd };
}

export async function scanBtcLikeInvoiceNow(invoiceId: string, hintTxid?: string | null): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: inv } = await supabaseAdmin
    .from("invoices")
    .select("id, store_id, chain, address, token_symbol, fiat_amount, status, rate, created_at, expires_at, wallet_txid, stores!inner(default_confirmations_required, mempool_max_usd, mempool_accept_fast, mempool_accept_slow, tsd_instant, tsd_instant_max_usd, egiving_enabled, egiving_discount_pct)")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!inv || !inv.address || !isBtcLikeChain(inv.chain)) return false;
  if (["confirmed", "overpaid", "cancelled", "failed"].includes(inv.status)) return false;
  const { data: stickerGuard, error: guardError } = await supabaseAdmin.from("sticker_invoice_guards").select("invoice_id").eq("invoice_id", inv.id).maybeSingle();
  if (guardError) throw new Error("Could not verify sticker invoice type.");
  if (inv.status === "expired" && !stickerGuard) return false;

  const chainKey = inv.chain as ChainKind;
  const net = getNetwork(chainKey) as BtcLikeNetwork;
  // Omni Layer token invoice (e.g. TSD on TEXITcoin) — credits come from the
  // OP_RETURN payload, not the native value of the output.
  const omni = inv.token_symbol ? getOmniToken(chainKey, inv.token_symbol as string) : null;
  // A partner-reported txid is only a hint: we fetch that exact tx from the
  // chain ourselves and it must still pass the same address/amount checks.
  const effectiveHint = hintTxid ?? inv.wallet_txid;
  const hinted = effectiveHint && /^[0-9a-f]{64}$/i.test(effectiveHint) && net.indexer !== "blockbook"
    ? fetch(`${net.esploraBase}/tx/${effectiveHint}`).then((r) => (r.ok ? (r.json() as Promise<EsploraTx>) : null)).catch(() => null)
    : Promise.resolve(null);
  const [tip, addrTxs, hintTx] = await Promise.all([getTipHeight(net), getAddressTxs(net, inv.address), hinted]);
  const txs = hintTx && !addrTxs.some((t) => t.txid === hintTx.txid) ? [...addrTxs, hintTx] : addrTxs;
  const credits = omni
    ? extractOmniIncoming(txs, inv.address, omni.propertyId, omni.decimals, tip).map((c) => ({
        ...c,
        amountSats: Math.round(c.amount * 10 ** net.decimals),
      }))
    : extractIncoming(txs, inv.address, tip);
  let changed = false;

  for (const credit of credits) {
    const paidCrypto = credit.amountSats / 10 ** net.decimals;
    const lockedRate = inv.rate == null ? null : Number(inv.rate);
    const usdRate = omni
      ? 1
      : lockedRate && lockedRate > 0
        ? lockedRate
        : await getUsdRate(chainKey);
    const paidUsd = paidCrypto * usdRate;
    const required = effectiveConfsRequired(inv.stores ?? null, net.confirmationsRequired, paidUsd, chainKey, inv.token_symbol);
    const isConfirmed = credit.confirmations >= required;
    const creditTimeMs = credit.blockTime == null ? null : credit.blockTime * 1000;
    if (creditPredatesInvoice(creditTimeMs, inv.created_at)) continue;
    if (stickerGuard && !stickerPaymentInWindow(inv.created_at, inv.expires_at, creditTimeMs)) continue;
    if (!await claimStickerCredit({ ...credit, invoiceId: inv.id, amount: paidCrypto, invoiceAmount: Number(inv.fiat_amount), blockTimeMs: creditTimeMs, createdAt: inv.created_at })) continue;
    const recorded = await recordTransaction(inv.id, credit.txid, paidCrypto, credit.confirmations, null, isConfirmed, null, creditTimeMs);
    if (!recorded) continue;
    if (isConfirmed) {
      const due = await applyEgiving(inv.id, inv.stores ?? null, inv.token_symbol, credit as { sendToMany?: boolean; splitRecipients?: Array<{ address: string | null; amount: number }> }, inv.address, paidUsd, Number(inv.fiat_amount));
      const settled = await settleInvoice(inv.id, paidUsd, due, !!stickerGuard && inv.status === "expired");
      changed = settled.changed || changed;
    } else {
      changed = (await markInvoiceDetected(inv.id)) || changed;
    }
  }

  return changed;
}

interface AlchemyTransferWithMetadata {
  blockNum: string;
  hash: string;
  to: string;
  value: number | null;
  asset: string | null;
  category: "external" | "internal" | "erc20";
  metadata?: { blockTimestamp?: string };
  rawContract: { value?: string; rawValue?: string; address: string | null; decimal?: string | null; decimals?: number | null };
}

async function alchemyAssetTransfersForAddress(
  net: EvmNetwork,
  key: string,
  address: string,
  fromBlock: number,
): Promise<AlchemyTransferWithMetadata[]> {
  const res = await fetch(net.rpcUrl(key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "alchemy_getAssetTransfers",
      params: [{
        fromBlock: `0x${Math.max(0, fromBlock).toString(16)}`,
        toAddress: address,
        category: ["external", "internal", "erc20"],
        withMetadata: true,
        excludeZeroValue: true,
        maxCount: "0x32",
        order: "desc",
      }],
    }),
  });
  if (!res.ok) throw new Error(`alchemy_getAssetTransfers → ${res.status}`);
  const json = await res.json() as { result?: { transfers?: AlchemyTransferWithMetadata[] }, error?: { message: string } };
  if (json.error) throw new Error(`alchemy_getAssetTransfers: ${json.error.message}`);
  return json.result?.transfers ?? [];
}

/**
 * Single-address EVM mode: decide which open sale (if any) a transfer to the
 * store's main address pays. Already-credited transfers keep their sale;
 * otherwise strict tail matching (pickSharedInvoice). A transfer nobody fits
 * is parked in unmatched_payments for the merchant — never guessed.
 */
async function resolveSharedEvmTransfer(t: {
  address: string;
  storeId: string;
  chain: string;
  tokenSymbol: string | null;
  human: number;
  txHash: string;
  txTimeMs: number | null;
  confirmations: number;
  blockHeight: number | null;
}): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const isStable = t.tokenSymbol != null;

  const { data: claimed } = await supabaseAdmin
    .from("transactions").select("invoice_id").eq("tx_hash", t.txHash).limit(1);
  if (claimed?.length) return claimed[0].invoice_id as string;

  const matchChains = (isStable ? ["eth", "base", "bsc"] : [t.chain, "eth"]) as never[];
  const { data: rows } = await supabaseAdmin
    .from("invoices")
    .select("id, address_index, crypto_amount, rate, token_symbol, created_at")
    .ilike("address", t.address)
    .in("chain", matchChains)
    .in("status", ["pending", "detected", "underpaid"]);
  const eligible = (rows ?? []).filter((c) =>
    isSharedEvmInvoice(c)
    && (c.token_symbol ?? "").toUpperCase() === (t.tokenSymbol ?? "").toUpperCase()
    && !creditPredatesInvoice(t.txTimeMs, c.created_at),
  );
  const picked = pickSharedInvoice(
    eligible.map((c) => ({
      id: c.id,
      crypto_amount: c.crypto_amount,
      usdPerUnit: isStable ? 1 : Number(c.rate ?? 0),
    })),
    t.human,
    isStable,
  );
  if (picked) return picked;

  // Nothing fits: keep a record so the merchant can apply it to a sale.
  const { error } = await supabaseAdmin.from("unmatched_payments").upsert({
    store_id: t.storeId,
    chain: t.chain,
    address: t.address,
    tx_hash: t.txHash,
    token_symbol: t.tokenSymbol,
    amount: t.human,
    confirmations: t.confirmations,
    block_height: t.blockHeight,
    block_time: t.txTimeMs ? new Date(t.txTimeMs).toISOString() : null,
    reason: eligible.length ? "amount_mismatch" : "no_open_sale",
    updated_at: new Date().toISOString(),
  }, { onConflict: "chain,tx_hash,address" });
  if (error) console.error("[watcher] could not park unmatched EVM payment:", error);
  return null;
}

export async function scanEvmInvoiceNow(invoiceId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: inv } = await supabaseAdmin
    .from("invoices")
    .select("id, store_id, chain, address, address_index, fiat_amount, status, rate, token_symbol, created_at, expires_at, stores!inner(default_confirmations_required, mempool_max_usd, mempool_accept_fast, mempool_accept_slow, tsd_instant, tsd_instant_max_usd)")
    .eq("id", invoiceId)
    .maybeSingle();

  if (!inv?.address || !inv.chain || !["eth", "base", "bsc"].includes(inv.chain)) return false;
  if (["confirmed", "overpaid", "cancelled", "failed"].includes(inv.status)) return false;

  const key = process.env.ALCHEMY_API_KEY;
  if (!key) return false;

  const createdMs = Date.parse(inv.created_at);
  const expiresMs = inv.expires_at ? Date.parse(inv.expires_at) : createdMs + 15 * 60 * 1000;
  const startsAfterMs = createdMs - 5 * 60 * 1000;
  const endsBeforeMs = expiresMs + 60 * 60 * 1000;
  const token = (inv.token_symbol ?? "").toUpperCase();
  const invoiceAddress = inv.address;
  const scanNets = token
    ? EVM_NETWORKS
    : EVM_NETWORKS.filter((n) => n.symbol === inv.chain || (inv.chain === "eth" && n.symbol === "eth"));

  let changed = false;

  const scanned = await Promise.all(scanNets.map(async (net) => {
    try {
      const tip = await getBlockNumber(net, key);
      const fromBlock = Math.max(0, tip - 7200); // ~1 day on Ethereum; enough for missed webhooks/cron drift.
      const transfers = await alchemyAssetTransfersForAddress(net, key, invoiceAddress, fromBlock);
      return { net, tip, transfers };
    } catch (e) {
      console.error(`[watcher] hot EVM scan failed on ${net.symbol}:`, e);
      return { net, tip: 0, transfers: [] as AlchemyTransferWithMetadata[] };
    }
  }));

  for (const { net, tip, transfers } of scanned) {
    for (const t of transfers) {
      const blockTime = Date.parse(t.metadata?.blockTimestamp ?? "");
      if (Number.isFinite(blockTime) && (blockTime < startsAfterMs || blockTime > endsBeforeMs)) continue;

      const asset = identifyEvmAsset(net, t.category, t.rawContract.address);
      if (!asset) continue;
      if (token) {
        if (asset.isNative || asset.symbol.toUpperCase() !== token) continue;
      } else if (!asset.isNative) {
        continue;
      }

      const raw = t.rawContract.value ?? t.rawContract.rawValue ?? "0";
      const decimals = asset.decimals;
      const human = Number(BigInt(raw)) / 10 ** decimals;
      if (!Number.isFinite(human) || human <= 0) continue;

      const blockNum = parseInt(t.blockNum, 16);
      const confirmations = Math.max(0, tip - blockNum + 1);
      if (isSharedEvmInvoice(inv)) {
        // Shared main address: this transfer may belong to another sale.
        const owner = await resolveSharedEvmTransfer({
          address: invoiceAddress,
          storeId: inv.store_id,
          chain: net.symbol,
          tokenSymbol: token || null,
          human,
          txHash: t.hash,
          txTimeMs: Number.isFinite(blockTime) ? blockTime : null,
          confirmations,
          blockHeight: blockNum,
        });
        if (owner !== inv.id) continue;
      }
      const lockedRate = inv.rate == null ? null : Number(inv.rate);
      const paidUsd = token ? human : human * (lockedRate && lockedRate > 0 ? lockedRate : await getUsdRate(net.symbol));
      const required = effectiveConfsRequired(inv.stores ?? null, net.confirmationsRequired, paidUsd, net.symbol);
      const isConfirmed = confirmations >= required;

      const recorded = await recordTransaction(inv.id, t.hash, human, confirmations, blockNum, isConfirmed, token ? token : null, Number.isFinite(blockTime) ? blockTime : null);
      if (!recorded) continue;
      if (isConfirmed) {
        const settled = await settleInvoice(inv.id, paidUsd, Number(inv.fiat_amount));
        changed = settled.changed || changed;
      } else if (await markInvoiceDetected(inv.id)) {
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Mark stale unpaid invoices as `expired` so their reserved addresses are
 * released back into the recycler pool. Rules live in expiry-final-check.ts:
 * every coin we can re-read gets a last look first, and a sale whose payment
 * is already seen (`detected`) waits while it confirms instead of expiring.
 * `underpaid` invoices keep their lock for a day because real money landed.
 */
const UNDERPAID_CUTOFF_MS = 24 * 60 * 60 * 1000;

async function expireStaleInvoices(): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const nowIso = new Date().toISOString();
  const { data: due, error: dueErr } = await supabaseAdmin
    .from("invoices")
    .select("id, chain, address")
    .eq("status", "pending")
    .lt("expires_at", nowIso)
    .order("expires_at")
    .limit(200);
  if (dueErr) {
    console.error("[watcher] expireStaleInvoices failed:", dueErr);
    return 0;
  }
  const plan = planExpiry(due ?? []);
  for (let i = 0; i < plan.check.length; i += 4) {
    await Promise.all(plan.check.slice(i, i + 4).map(({ id, kind }) =>
      (kind === "evm" ? scanEvmInvoiceNow(id) : scanBtcLikeInvoiceNow(id))
        .catch((e) => console.error(`[watcher] last look at ${id} failed:`, e)),
    ));
  }
  const expireIds = [...plan.expire, ...plan.check.map((c) => c.id)];
  let data: { id: string }[] | null = [];
  if (expireIds.length) {
    const res = await supabaseAdmin
      .from("invoices")
      .update({ status: "expired" })
      .in("id", expireIds)
      .eq("status", "pending") // a sale the last look found paid or confirming stays open
      .select("id");
    if (res.error) {
      console.error("[watcher] expireStaleInvoices failed:", res.error);
      return 0;
    }
    data = res.data;
  }

  // A payment that was seen but never confirmed must not hold the address forever.
  const { data: stuck, error: stuckErr } = await supabaseAdmin
    .from("invoices")
    .update({ status: "expired" })
    .eq("status", "detected")
    .lt("expires_at", confirmingExpiryCutoff(Date.now()).toISOString())
    .select("id");
  if (stuckErr) console.error("[watcher] confirming cutoff failed:", stuckErr);

  // Hard 24h cutoff for underpaid invoices: after that they stop absorbing
  // later on-chain funds (sweeps, re-used addresses, late partial payments).
  const cutoffIso = new Date(Date.now() - UNDERPAID_CUTOFF_MS).toISOString();
  const { data: stale, error: staleErr } = await supabaseAdmin
    .from("invoices")
    .update({ status: "expired" })
    .eq("status", "underpaid")
    .lt("updated_at", cutoffIso)
    .select("id");
  if (staleErr) console.error("[watcher] underpaid cutoff failed:", staleErr);

  return (data?.length ?? 0) + (stuck?.length ?? 0) + (stale?.length ?? 0);
}

/** Approximate seconds per block, to turn a time window into a block range. */
const EVM_BLOCK_SECONDS: Record<string, number> = { eth: 12, base: 2, bsc: 3 };

/** Park a payment nobody took so the merchant can apply it (never overwrites). */
async function parkMissedPayment(row: {
  store_id: string; chain: string; address: string; tx_hash: string; token_symbol: string | null;
  amount: number; confirmations: number; block_height: number | null; paidAtMs: number | null;
  reason: "missed" | "after_expiry";
}): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: claimed } = await supabaseAdmin
    .from("transactions").select("id").eq("tx_hash", row.tx_hash).limit(1);
  if (claimed?.length) return false;
  const { paidAtMs, ...rest } = row;
  const { data, error } = await supabaseAdmin.from("unmatched_payments").upsert({
    ...rest,
    block_time: paidAtMs ? new Date(paidAtMs).toISOString() : null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "chain,tx_hash,address", ignoreDuplicates: true }).select("id");
  if (error) console.error("[watcher] could not park missed payment:", error);
  return !!data?.length;
}

/**
 * Once per expired sale, after its late window closed: find payments to its
 * address in its window that no sale took, and list them for the merchant.
 * Same coin only; nothing is credited here — the merchant decides.
 */
export async function findMissedPaymentsFor(invoiceId: string): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: inv } = await supabaseAdmin
    .from("invoices")
    .select("id, store_id, chain, address, token_symbol, status, created_at, expires_at")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!inv?.address || !inv.chain || inv.status !== "expired") return 0;
  const { data: sticker } = await supabaseAdmin
    .from("sticker_invoice_guards").select("invoice_id").eq("invoice_id", inv.id).maybeSingle();
  if (sticker) return 0; // sticker sales recover in-window payments themselves
  const { startMs } = saleWindow(inv.created_at, inv.expires_at);
  const token = (inv.token_symbol ?? "").toUpperCase();
  let parked = 0;

  if (EVM_FINAL_CHECK_CHAINS.includes(inv.chain)) {
    const key = process.env.ALCHEMY_API_KEY;
    if (!key) return 0;
    const nets = token ? EVM_NETWORKS : EVM_NETWORKS.filter((n) => n.symbol === inv.chain);
    for (const net of nets) {
      const tip = await getBlockNumber(net, key);
      const back = Math.ceil((Date.now() - startMs) / 1000 / (EVM_BLOCK_SECONDS[net.symbol] ?? 2)) + 300;
      const transfers = await alchemyAssetTransfersForAddress(net, key, inv.address, tip - back);
      for (const t of transfers) {
        const paidAt = Date.parse(t.metadata?.blockTimestamp ?? "");
        const reason = missedPaymentReason(Number.isFinite(paidAt) ? paidAt : null, inv.created_at, inv.expires_at);
        if (!reason) continue;
        const asset = identifyEvmAsset(net, t.category, t.rawContract.address);
        if (!asset) continue;
        if (token ? (asset.isNative || asset.symbol.toUpperCase() !== token) : !asset.isNative) continue;
        const human = Number(BigInt(t.rawContract.value ?? t.rawContract.rawValue ?? "0")) / 10 ** asset.decimals;
        if (!Number.isFinite(human) || human <= 0) continue;
        const blockNum = parseInt(t.blockNum, 16);
        if (await parkMissedPayment({
          store_id: inv.store_id, chain: net.symbol, address: inv.address, tx_hash: t.hash,
          token_symbol: token || null, amount: human, confirmations: Math.max(0, tip - blockNum + 1),
          block_height: blockNum, paidAtMs: Number.isFinite(paidAt) ? paidAt : null, reason,
        })) parked++;
      }
    }
  } else if (isBtcLikeChain(inv.chain)) {
    const chainKey = inv.chain as ChainKind;
    const net = getNetwork(chainKey) as BtcLikeNetwork;
    const omni = token ? getOmniToken(chainKey, token) : null;
    if (token && !omni) return 0;
    const [tip, txs] = await Promise.all([getTipHeight(net), getAddressTxs(net, inv.address)]);
    const credits = omni
      ? extractOmniIncoming(txs, inv.address, omni.propertyId, omni.decimals, tip).map((c) => ({ ...c, human: c.amount }))
      : extractIncoming(txs, inv.address, tip).map((c) => ({ ...c, human: c.amountSats / 10 ** net.decimals }));
    for (const c of credits) {
      const paidAt = c.blockTime == null ? null : c.blockTime * 1000;
      const reason = missedPaymentReason(paidAt, inv.created_at, inv.expires_at);
      if (!reason || c.human <= 0) continue;
      if (await parkMissedPayment({
        store_id: inv.store_id, chain: chainKey, address: inv.address, tx_hash: c.txid,
        token_symbol: omni ? token : null, amount: c.human, confirmations: c.confirmations,
        block_height: null, paidAtMs: paidAt, reason,
      })) parked++;
    }
  }
  return parked;
}

const LATE_CHECKS_PER_RUN = 10;

async function findMissedPayments(): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const now = Date.now();
  const { data: due, error } = await supabaseAdmin
    .from("invoices")
    .select("id")
    .eq("status", "expired")
    .is("late_checked_at", null)
    .not("address", "is", null)
    .lt("expires_at", new Date(now - LATE_CHECK_DELAY_MS).toISOString())
    .gt("expires_at", new Date(now - LATE_CHECK_LOOKBACK_MS).toISOString())
    .order("expires_at")
    .limit(LATE_CHECKS_PER_RUN);
  if (error) {
    console.error("[watcher] late-payment check failed:", error);
    return 0;
  }
  let parked = 0;
  for (const { id } of due ?? []) {
    try { parked += await findMissedPaymentsFor(id); }
    catch (e) { console.error(`[watcher] late-payment check of ${id} failed:`, e); }
    await supabaseAdmin.from("invoices").update({ late_checked_at: new Date().toISOString() }).eq("id", id);
  }
  return parked;
}

/** End of every watcher run: payment scans have just read each coin. */
async function finishWatcherTick(): Promise<void> {
  await expireStaleInvoices();
  await findMissedPayments().catch((e) => console.error("[watcher] late-payment check failed:", e));
}

export async function runWatcherTick(): Promise<WatcherResult[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const results: WatcherResult[] = [];

  // Static cold-coin wallets have no xpub. Scan their guarded invoices independently,
  // before expiry, plus a day of expired bills to recover missed in-window payments.
  const stickerResult: WatcherResult = { chain: "txc-stickers", addresses: 0, credits: 0, invoicesUpdated: 0 };
  try {
    const stickerIds: string[] = [];
    for (let offset = 0; ; offset += 100) {
      const { data: stickers, error } = await supabaseAdmin.from("invoices")
        .select("id, sticker_invoice_guards!inner(invoice_id)")
        .eq("chain", "txc").eq("token_symbol", "TSD")
        .or(`status.in.(pending,detected,underpaid),and(status.eq.expired,expires_at.gte.${new Date(Date.now() - 86400000).toISOString()})`)
        .order("created_at").order("id").range(offset, offset + 99);
      if (error) throw new Error(error.message);
      stickerIds.push(...(stickers ?? []).map((invoice) => invoice.id));
      if (!stickers || stickers.length < 100) break;
    }
    for (const id of stickerIds) {
      stickerResult.addresses++;
      try { if (await scanBtcLikeInvoiceNow(id)) stickerResult.invoicesUpdated++; }
      catch (error) { stickerResult.error = error instanceof Error ? error.message : "Sticker scan failed"; }
    }
  } catch (error) { stickerResult.error = error instanceof Error ? error.message : "Sticker scan failed"; }
  results.push(stickerResult);

  // Expiry runs at the end of the run (finishWatcherTick), after every coin's
  // payment scan, so a payment from the last minute is never cut off.

  // Wallet keys whose 4-hour wait is over take over now (audit + alert follow).
  try {
    const { error: donationErr } = await supabaseAdmin.rpc("promote_due_donation_addresses");
    if (donationErr) console.error("[watcher] donation promotion failed:", donationErr.message);
    const { error: promoteErr } = await supabaseAdmin.rpc("promote_due_chain_keys");
    if (promoteErr) console.error("[watcher] key promotion failed:", promoteErr.message);
  } catch (e) {
    console.error("[watcher] key promotion failed:", (e as Error).message);
  }

  // Store callbacks that are due: retries, and first sends a cut-off run missed.
  try {
    const { deliverDueWebhooks, retryInterruptedReceipts } = await import("./webhook-outbox.server");
    await deliverDueWebhooks();
    await retryInterruptedReceipts();
  } catch (e) {
    console.error("[watcher] webhook retry failed:", (e as Error).message);
  }

  // Signed giving-sale reports to NectarGive (queued by a trigger, retried here).
  try {
    const { deliverDueGiveReports } = await import("./give-sale-report.server");
    await deliverDueGiveReports();
  } catch (e) {
    console.error("[watcher] give report failed:", (e as Error).message);
  }

  // Where each paid Give sale's money went, read from the chain for the
  // merchant Give page (queued by a trigger, each sale retried on its own).
  try {
    const { processGiveShares } = await import("./give-shares.server");
    await processGiveShares({ deadlineMs: 20_000 });
  } catch (e) {
    console.error("[watcher] give shares failed:", (e as Error).message);
  }

  // Risky-change alerts (webhooks, admins, API keys, terminals, code lockouts).
  try {
    const { dispatchSecurityEvents } = await import("./security-events.server");
    await dispatchSecurityEvents();
  } catch (e) {
    console.error("[watcher] security-event dispatch failed:", (e as Error).message);
  }

  // Fire Telegram alerts for any chain_config xpub/address changes since last tick.
  try {
    const { dispatchXpubChangeAlerts } = await import("./xpub-alerts.server");
    await dispatchXpubChangeAlerts();
  } catch (e) {
    console.error("[watcher] xpub-alert dispatch failed:", (e as Error).message);
  }





  // Every store's wallets, read in pages: one request stops at 1000 rows, and
  // a wallet that is not in this list is not watched at all.
  const { readAllRows, readAllRowsIn } = await import("./paged-read");
  const readConfigs = () => readAllRows((from, to) => supabaseAdmin
    .from("chain_configs")
    .select("*, stores!inner(id, owner_id, default_confirmations_required, mempool_max_usd, mempool_accept_fast, mempool_accept_slow, tsd_instant, tsd_instant_max_usd, egiving_enabled, egiving_discount_pct)")
    .not("xpub", "is", null)
    .eq("enabled", true)
    .order("id")
    .range(from, to));
  let configs: Awaited<ReturnType<typeof readConfigs>>;
  try {
    configs = await readConfigs();
  } catch (e) {
    // As before a failed read ends this tick quietly; the next one retries.
    console.error("[watcher] could not read wallets:", e instanceof Error ? e.message : e);
    await finishWatcherTick();
    return results;
  }

  if (!configs.length) {
    await finishWatcherTick();
    return results;
  }

  // Group by chain
  const byChain = new Map<string, typeof configs>();
  for (const c of configs) {
    const arr = byChain.get(c.chain) ?? [];
    arr.push(c);
    byChain.set(c.chain, arr);
  }

  for (const [chain, configList] of byChain.entries()) {
    const r: WatcherResult = { chain, addresses: 0, credits: 0, invoicesUpdated: 0 };
    try {
      if (isBtcLikeChain(chain)) {
        const cfgByStoreId = new Map(configList.map((c) => [c.store_id, c]));
        // Open sales on this network, kept to stores with a watched wallet. The
        // store list is checked here, not sent in the request: a request listing
        // more than about 430 stores is refused, and that would stop detection.
        const openInvoices = (await readAllRows((from, to) => supabaseAdmin
          .from("invoices")
          .select("id, store_id, address, token_symbol, fiat_amount, status, rate, crypto_amount, created_at")
          .eq("chain", chain as ChainKind)
          .in("status", ["pending", "detected", "underpaid"])
          .not("address", "is", null)
          .order("id")
          .range(from, to))).filter((i) => cfgByStoreId.has(i.store_id));
        r.addresses = openInvoices?.length ?? 0;

        if (!openInvoices?.length) {
          results.push(r);
          continue;
        }

        const net = getNetwork(chain as ChainKind) as BtcLikeNetwork;
        const tip = await getTipHeight(net);

        for (const cfg of configList) {
          if (!cfg.xpub) continue;
          await ensureAddresses(
            cfg.id,
            cfg.store_id,
            cfg.xpub,
            (i) => deriveBtcLikeAddress(cfg.xpub!, net, i),
            1,
            (cfg.next_address_index ?? 0) + ADDRESS_WINDOW,
          );
        }

        for (const inv of openInvoices ?? []) {
          if (!inv.address) continue;
          const omni = inv.token_symbol ? getOmniToken(chain, inv.token_symbol as string) : null;
          const txs = await getAddressTxs(net, inv.address).catch(() => []);
          const credits = omni
            ? extractOmniIncoming(txs, inv.address, omni.propertyId, omni.decimals, tip).map((c) => ({
                ...c,
                amountSats: Math.round(c.amount * 10 ** net.decimals),
              }))
            : extractIncoming(txs, inv.address, tip);
          r.credits += credits.length;
          const cfg = cfgByStoreId.get(inv.store_id);
          for (const credit of credits) {
            const paidCrypto = credit.amountSats / 10 ** net.decimals;
            // Settle against the rate locked at invoice creation. Otherwise a
            // tiny market move between quoting and payment makes an exact-
            // amount payment look "underpaid" forever.
            const lockedRate = inv.rate == null ? null : Number(inv.rate);
            const usdRate = omni
              ? 1
              : lockedRate && lockedRate > 0
                ? lockedRate
                : await getUsdRate(chain);
            const paidUsd = paidCrypto * usdRate;
            const required = effectiveConfsRequired(cfg?.stores ?? null, net.confirmationsRequired, paidUsd, chain, inv.token_symbol);
            const isConfirmed = credit.confirmations >= required;
            const creditTimeMs = credit.blockTime == null ? null : credit.blockTime * 1000;
            if (creditPredatesInvoice(creditTimeMs, inv.created_at)) continue;
            if (!await claimStickerCredit({ ...credit, invoiceId: inv.id, amount: paidCrypto, invoiceAmount: Number(inv.fiat_amount), blockTimeMs: creditTimeMs, createdAt: inv.created_at })) continue;
            const recorded = await recordTransaction(
              inv.id,
              credit.txid,
              paidCrypto,
              credit.confirmations,
              null,
              isConfirmed,
              null,
              creditTimeMs,
            );
            if (!recorded) continue;
            if (isConfirmed) {
              const due = await applyEgiving(inv.id, cfg?.stores ?? null, inv.token_symbol, credit as { sendToMany?: boolean; splitRecipients?: Array<{ address: string | null; amount: number }> }, inv.address, paidUsd, Number(inv.fiat_amount));
              const settled = await settleInvoice(inv.id, paidUsd, due);
              if (settled.changed) r.invoicesUpdated++;
            } else if (await markInvoiceDetected(inv.id)) {
              r.invoicesUpdated++;
            }
          }

        }


        await supabaseAdmin
          .from("watcher_cursors")
          .update({
            last_height: tip,
            last_run_at: new Date().toISOString(),
            last_status: "ok",
            last_error: null,
          })
          .eq("chain", chain);
      } else if (chain === "eth") {
        // One EVM xpub covers Ethereum, Base, BSC, etc. — same derivation, same addresses.
        // Scan every EVM network we support against the same derived address set.
        const key = process.env.ALCHEMY_API_KEY;
        if (!key) throw new Error("ALCHEMY_API_KEY not configured");

        const evmStoreIds = new Set(configList.map((c) => c.store_id));
        const openInvoices = (await readAllRows((from, to) => supabaseAdmin
          .from("invoices")
          .select("store_id, address, token_symbol")
          .in("chain", ["eth", "base", "bsc"])
          .in("status", ["pending", "detected", "underpaid"])
          .not("address", "is", null)
          .order("id")
          .range(from, to))).filter((i) => evmStoreIds.has(i.store_id));
        const addrList = Array.from(
          new Set(openInvoices.map((a) => a.address).filter((a): a is string => Boolean(a))),
        );
        // Addresses with an open stablecoin sale — the only ones the BNB Chain mistake watch reads.
        const stableAddrList = Array.from(new Set(
          (openInvoices ?? []).filter((a) => a.token_symbol && a.address).map((a) => a.address as string),
        ));
        r.addresses = addrList.length;

        if (!addrList.length) {
          results.push(r);
          continue;
        }

        // Derive addresses once (EVM derivation is network-agnostic).
        for (const cfg of configList) {
          if (!cfg.xpub) continue;
          await ensureAddresses(
            cfg.id,
            cfg.store_id,
            cfg.xpub,
            (i) => deriveEvmAddress(cfg.xpub!, ETH_NETWORK, i),
            1,
            (cfg.next_address_index ?? 0) + ADDRESS_WINDOW,
          );
        }

        // BNB Chain is retired for new sales but still watched (free public node,
        // stablecoins only) so a shopper's wrong-network payment isn't lost.
        const evmSources: { net: EvmNetwork; mistake: boolean }[] = [
          ...EVM_NETWORKS.map((net) => ({ net, mistake: false })),
          ...(stableAddrList.length ? [{ net: BSC_NETWORK, mistake: true }] : []),
        ];
        for (const { net, mistake } of evmSources) {
          try {
            const tip = mistake ? await getBscTip() : await getBlockNumber(net, key);
            const { data: cursor } = await supabaseAdmin
              .from("watcher_cursors")
              .select("last_height")
              .eq("chain", net.symbol)
              .maybeSingle();
            const fromBlock = Math.max(0, Number(cursor?.last_height ?? 0) - 5);

            const transfers = mistake
              ? await (() => {
                  const range = bscScanRange(cursor?.last_height == null ? null : Number(cursor.last_height), tip);
                  return getBscStableTransfersTo(stableAddrList, range.from, range.to);
                })()
              : await getTransfersTo(net, key, addrList, fromBlock);
            r.credits += transfers.length;

            for (const t of transfers) {
              // Match invoice on (address, chain, token_symbol).
              // Native transfer → invoice.token_symbol IS NULL; chain must be
              //   the specific EVM network (or "eth" as a generic catch-all).
              // Stable transfer → invoice.token_symbol must equal t.asset and
              //   chain may be any EVM key, because stables enabled on the
              //   shared EVM xpub list a single combined option ("USDC on
              //   Ethereum, Base or BSC") backed by one address — wherever
              //   the customer sends it, we settle the same invoice.
              const matchChains = (
                t.isNative ? [net.symbol, "eth"] : ["eth", "base", "bsc"]
              ) as never[];
              const invQuery = supabaseAdmin
                .from("invoices")
                .select("id, store_id, fiat_amount, status, chain, token_symbol, created_at, address, address_index")
                .ilike("address", t.to) // EVM addresses are stored checksum-cased; match case-insensitively
                .in("chain", matchChains)
                .in("status", ["pending", "detected", "underpaid"]);
              const { data: candidates } = await invQuery;
              const sameToken = (candidates ?? []).filter((c) =>
                t.isNative ? c.token_symbol == null : (c.token_symbol ?? "").toUpperCase() === t.asset.toUpperCase(),
              );
              let inv = sameToken[0];
              if (!inv) continue;

              const rawAmount = BigInt(t.rawValue);
              const human = Number(rawAmount) / 10 ** t.decimals;

              if (sameToken.some((c) => isSharedEvmInvoice(c))) {
                // Shared main address: strict amount-tail matching, never "first open sale".
                const owner = await resolveSharedEvmTransfer({
                  address: inv.address ?? t.to,
                  storeId: inv.store_id,
                  chain: net.symbol,
                  tokenSymbol: t.isNative ? null : t.asset,
                  human,
                  txHash: t.txHash,
                  txTimeMs: t.blockTimeMs ?? null,
                  confirmations: tip - t.blockNum + 1,
                  blockHeight: t.blockNum,
                });
                const owned = owner ? sameToken.find((c) => c.id === owner) : undefined;
                if (!owned) continue;
                inv = owned;
              }
              // Stables = $1; native uses live rate.
              const usd = t.isNative ? human * (await getUsdRate(net.symbol)) : human;
              const confirmations = tip - t.blockNum + 1;
              const cfg = configList[0];
              const required = effectiveConfsRequired(cfg?.stores ?? null, net.confirmationsRequired, usd, net.symbol);
              const isConfirmed = confirmations >= required;
              if (creditPredatesInvoice(t.blockTimeMs ?? null, inv.created_at)) continue;
              if (mistake && inv.chain !== "bsc") {
                // Label the sale with the network the money actually arrived on,
                // so alerts, receipts and reports say BNB Chain, not Ethereum.
                await supabaseAdmin.from("invoices").update({ chain: "bsc" }).eq("id", inv.id);
              }
              await recordTransaction(inv.id, t.txHash, human, confirmations, t.blockNum, isConfirmed, t.asset, t.blockTimeMs ?? null);
              if (isConfirmed) {
                const settled = await settleInvoice(inv.id, usd, Number(inv.fiat_amount));
                if (settled.changed) r.invoicesUpdated++;
              } else if (await markInvoiceDetected(inv.id)) {
                r.invoicesUpdated++;
              }
            }


            await supabaseAdmin
              .from("watcher_cursors")
              .update({
                last_height: tip,
                last_run_at: new Date().toISOString(),
                last_status: "ok",
                last_error: null,
              })
              .eq("chain", net.symbol);
          } catch (e) {
            console.error(`EVM scan failed on ${net.symbol}`, e);
            await supabaseAdmin
              .from("watcher_cursors")
              .update({
                last_run_at: new Date().toISOString(),
                last_status: "error",
                last_error: (e as Error).message,
              })
              .eq("chain", net.symbol);
          }
        }
      } else if (chain === "tron") {
        const net = TRON_NETWORK;
        const key = process.env.ALCHEMY_API_KEY;
        if (!key) throw new Error("ALCHEMY_API_KEY not configured");
        const tip = await getTronBlockNumber(net, key);

        // Tron: support both xpub (derive 0/i) and single static address (xpub_or_address).
        for (const cfg of configList) {
          if (cfg.xpub) {
            await ensureAddresses(
              cfg.id,
              cfg.store_id,
              cfg.xpub,
              (i) => deriveTronAddress(cfg.xpub!, i),
              1,
              (cfg.next_address_index ?? 0) + ADDRESS_WINDOW,
            );
          } else if (cfg.xpub_or_address) {
            // single-address mode
            const { supabaseAdmin: sb2 } = await import("@/integrations/supabase/client.server");
            await sb2
              .from("derived_addresses")
              .upsert(
                { chain_config_id: cfg.id, store_id: cfg.store_id, address: cfg.xpub_or_address, address_index: 0 },
                { onConflict: "address" },
              );
          }
        }

        const addrs = await readAllRowsIn(configList.map((c) => c.id), (ids, from, to) => supabaseAdmin
          .from("derived_addresses")
          .select("address")
          .in("chain_config_id", ids)
          .order("id")
          .range(from, to));
        // Only wallets with an open Tron sale can be paid; skip the rest.
        const tronStoreIds = new Set(configList.map((c) => c.store_id));
        const tronOpen = (await readAllRows((from, to) => supabaseAdmin
          .from("invoices")
          .select("store_id, address, created_at")
          .eq("chain", "tron")
          .in("status", ["pending", "detected", "underpaid"])
          .not("address", "is", null)
          .order("id")
          .range(from, to))).filter((i) => tronStoreIds.has(i.store_id));
        const tronPlan = planOpenAddressScans((addrs ?? []).map((a) => a.address), tronOpen ?? [], PRE_INVOICE_GRACE_MS);
        r.addresses = tronPlan.size;

        for (const a of (addrs ?? []).filter((x) => tronPlan.has(x.address))) {
          const credits = await getTronTransfersTo(net, key, a.address).catch(() => []);
          r.credits += credits.length;
          for (const t of credits) {
            const { data: candidates } = await supabaseAdmin
              .from("invoices")
              .select("id, fiat_amount, status, token_symbol, crypto_amount, created_at")
              .eq("address", a.address)
              .eq("chain", "tron")
              .in("status", ["pending", "detected", "underpaid"]);
            const human = Number(BigInt(t.rawValue)) / 10 ** t.decimals;
            // Match by token + amount-within-tolerance. The 5th-decimal nonce
            // applied at invoice creation makes the expected amount unique
            // across concurrent pending invoices on this shared address.
            const inv = (candidates ?? []).find((c) => {
              const tokOk = t.isNative
                ? c.token_symbol == null
                : (c.token_symbol ?? "").toUpperCase() === t.asset.toUpperCase();
              if (!tokOk) return false;
              if (c.crypto_amount == null) return false;
              return Math.abs(human - Number(c.crypto_amount)) <= 0.000005;
            });
            if (!inv) continue;
            const usd = t.isNative ? human * (await getUsdRate("TRX")) : human;
            if (creditPredatesInvoice(t.blockTime ?? null, inv.created_at)) continue;
            await recordTransaction(inv.id, t.txHash, human, net.confirmationsRequired, null, true, t.asset, t.blockTime ?? null);
            const settled = await settleInvoice(inv.id, usd, Number(inv.fiat_amount));
            if (settled.changed) r.invoicesUpdated++;
          }

        }


        await supabaseAdmin
          .from("watcher_cursors")
          .update({ last_height: tip, last_run_at: new Date().toISOString(), last_status: "ok", last_error: null })
          .eq("chain", "tron");
      } else if (chain === "zcu") {
        // ZCU: native coin only, scanned block-by-block over the public node.
        const net = ZCU_NETWORK;
        const tip = await getZcuBlockNumber(net);
        const zcuStoreIds = new Set(configList.map((c) => c.store_id));
        const openInvoices = (await readAllRows((from, to) => supabaseAdmin
          .from("invoices")
          .select("store_id, address")
          .eq("chain", "zcu")
          .in("status", ["pending", "detected", "underpaid"])
          .not("address", "is", null)
          .order("id")
          .range(from, to))).filter((i) => zcuStoreIds.has(i.store_id));
        const addrList = Array.from(new Set((openInvoices ?? []).map((a) => a.address as string).filter(Boolean)));
        r.addresses = addrList.length;

        const { data: cursor } = await supabaseAdmin
          .from("watcher_cursors").select("last_height").eq("chain", "zcu").maybeSingle();
        // Re-scan a small overlap so confirmation counts keep advancing; cap
        // per tick so a long gap catches up over several runs.
        const MAX_BLOCKS = 300;
        let fromBlock = cursor?.last_height ? Number(cursor.last_height) - 12 : tip - 50;
        fromBlock = Math.max(0, Math.max(fromBlock, tip - 2000));
        const toBlock = Math.min(tip, fromBlock + MAX_BLOCKS);

        if (addrList.length) {
          const transfers = await getZcuTransfersTo(net, addrList, fromBlock, toBlock);
          r.credits += transfers.length;
          for (const t of transfers) {
            const { data: candidates } = await supabaseAdmin
              .from("invoices")
              .select("id, fiat_amount, status, created_at, token_symbol")
              .ilike("address", t.to)
              .eq("chain", "zcu")
              .in("status", ["pending", "detected", "underpaid"]);
            const inv = (candidates ?? []).find((c) => c.token_symbol == null);
            if (!inv) continue;
            if (creditPredatesInvoice(t.blockTimeMs, inv.created_at)) continue;
            const human = Number(BigInt(t.rawValue)) / 1e18;
            const usd = human * (await getUsdRate("zcu"));
            const confirmations = tip - t.blockNum + 1;
            const cfg = configList[0];
            const required = effectiveConfsRequired(cfg?.stores ?? null, net.confirmationsRequired, usd, "zcu");
            const isConfirmed = confirmations >= required;
            await recordTransaction(inv.id, t.txHash, human, confirmations, t.blockNum, isConfirmed, "ZCU", t.blockTimeMs);
            if (isConfirmed) {
              const settled = await settleInvoice(inv.id, usd, Number(inv.fiat_amount));
              if (settled.changed) r.invoicesUpdated++;
            } else if (await markInvoiceDetected(inv.id)) {
              r.invoicesUpdated++;
            }
          }
        }

        await supabaseAdmin.from("watcher_cursors").upsert(
          { chain: "zcu", last_height: addrList.length ? toBlock : tip, last_run_at: new Date().toISOString(), last_status: "ok", last_error: null },
          { onConflict: "chain" },
        );
      } else if (chain === "sol") {
        // Solana: single-address mode only (no xpub derivation for ed25519 keys).
        // Invoices are matched by memo containing the invoice id prefix (first 8 chars).
        const net = SOL_NETWORK;
        const key = process.env.ALCHEMY_API_KEY;
        if (!key) throw new Error("ALCHEMY_API_KEY not configured");
        const tip = await getSolanaSlot(net, key);

        for (const cfg of configList) {
          if (!cfg.xpub_or_address) continue;
          const { supabaseAdmin: sb2 } = await import("@/integrations/supabase/client.server");
          await sb2
            .from("derived_addresses")
            .upsert(
              { chain_config_id: cfg.id, store_id: cfg.store_id, address: cfg.xpub_or_address, address_index: 0 },
              { onConflict: "address" },
            );
        }

        const addrs = await readAllRowsIn(configList.map((c) => c.id), (ids, from, to) => supabaseAdmin
          .from("derived_addresses")
          .select("address, store_id")
          .in("chain_config_id", ids)
          .order("id")
          .range(from, to));
        // Only wallets with an open Solana sale can be paid; each scan costs
        // one getSignaturesForAddress plus a getTransaction per signature.
        const solStoreIds = new Set(configList.map((c) => c.store_id));
        const solOpen = (await readAllRows((from, to) => supabaseAdmin
          .from("invoices")
          .select("store_id, address, created_at")
          .eq("chain", "sol")
          .in("status", ["pending", "detected", "underpaid"])
          .not("address", "is", null)
          .order("id")
          .range(from, to))).filter((i) => solStoreIds.has(i.store_id));
        const solPlan = planOpenAddressScans((addrs ?? []).map((a) => a.address), solOpen ?? [], PRE_INVOICE_GRACE_MS);
        r.addresses = solPlan.size;

        for (const a of (addrs ?? []).filter((x) => solPlan.has(x.address))) {
          const credits = await getSolanaCreditsTo(net, key, a.address, solPlan.get(a.address) ?? 0).catch(() => []);
          r.credits += credits.length;
          for (const c of credits) {
            // Match priority: memo (invoice id prefix) within this store, then
            // address + token + amount-within-tolerance. The amount nonce
            // (5th decimal) is the fallback fingerprint when no memo is set.
            type InvMatch = {
              id: string;
              fiat_amount: number;
              status: string;
              token_symbol: string | null;
              crypto_amount: number | null;
              created_at: string;
            };
            const human = Number(BigInt(c.rawValue)) / 10 ** c.decimals;
            const matchToken = (row: InvMatch) =>
              c.isNative ? row.token_symbol == null : (row.token_symbol ?? "").toUpperCase() === c.asset.toUpperCase();
            const matchAmount = (row: InvMatch) =>
              row.crypto_amount != null && Math.abs(human - Number(row.crypto_amount)) <= 0.000005;
            let inv: InvMatch | null = null;
            if (c.memo) {
              const prefix = c.memo.trim().slice(0, 8);
              const { data } = await supabaseAdmin
                .from("invoices")
                .select("id, fiat_amount, status, token_symbol, crypto_amount, created_at")
                .eq("store_id", a.store_id)
                .eq("chain", "sol")
                .ilike("id", `${prefix}%`);
              inv = ((data ?? []) as InvMatch[]).find(matchToken) ?? null;
            }
            if (!inv) {
              const { data } = await supabaseAdmin
                .from("invoices")
                .select("id, fiat_amount, status, token_symbol, crypto_amount, created_at")
                .eq("address", a.address)
                .eq("chain", "sol")
                .in("status", ["pending", "detected", "underpaid"])
                .order("created_at", { ascending: false })
                .limit(50);
              inv = ((data ?? []) as InvMatch[]).find((row) => matchToken(row) && matchAmount(row)) ?? null;
            }
            if (!inv) continue;
            const usd = c.isNative ? human * (await getUsdRate("SOL")) : human;
            const isConfirmed = c.confirmations >= net.confirmationsRequired;
            const solTimeMs = c.blockTime == null ? null : c.blockTime * 1000;
            if (creditPredatesInvoice(solTimeMs, inv.created_at)) continue;
            await recordTransaction(inv.id, c.signature, human, c.confirmations, c.slot, isConfirmed, c.asset, solTimeMs);
            const settled = await settleInvoice(inv.id, usd, Number(inv.fiat_amount));
            if (settled.changed) r.invoicesUpdated++;
          }

        }


        await supabaseAdmin
          .from("watcher_cursors")
          .update({ last_height: tip, last_run_at: new Date().toISOString(), last_status: "ok", last_error: null })
          .eq("chain", "sol");
      }
    } catch (e) {
      r.error = (e as Error).message;
      await supabaseAdmin
        .from("watcher_cursors")
        .update({
          last_run_at: new Date().toISOString(),
          last_status: "error",
          last_error: r.error,
        })
        .eq("chain", chain);
    }
    results.push(r);
  }

  await finishWatcherTick();
  return results;
}
