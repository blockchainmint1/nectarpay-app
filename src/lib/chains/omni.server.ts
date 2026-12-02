// Omni Layer (Class C / OP_RETURN) decoding for BTC-like chains.
//
// Used for Texas Stable Dollar (TSD, property #39) on TEXITcoin. There is no
// public Omni RPC we can rely on, so we decode the marker payload straight out
// of the Esplora tx data we already fetch for the native chain watcher.
//
// Class C payload layout (hex, inside the OP_RETURN script):
//   6a <len> 6f6d6e69 <version:2> <type:2> <propertyId:4> <amount:8>
//   ("6f6d6e69" = "omni")
// Transaction types we credit:
//   0x0000 (0)  simple send
//   0x0037 (55) grant tokens
//   0x0007 (7)  send-to-many: <propertyId:4> <count:1> then count x
//               (<outputIndex:1> <amount:8>). Only the outputs pointing at
//               the watched address are credited (eGiving community split).
//
// Recipient (Omni "reference address"): the receiving address we are watching
// must appear as a non-data output AND must not be one of the input addresses
// (our derived invoice addresses never spend, so this is safe and avoids
// mistaking a sender's change output for a credit).

import type { BtcLikeNetwork } from "./networks";
import type { EsploraTx } from "./btc-like.server";

const OMNI_MARKER = "6f6d6e69";
const CREDIT_TYPES = new Set([0x0000, 0x0037]);

export interface OmniPayload {
  version: number;
  type: number;
  propertyId: number;
  /** Raw integer amount in the property's smallest unit. */
  amount: bigint;
  /** Send-to-many (type 7) recipients: vout index → raw amount. */
  outputs?: Array<{ vout: number; amount: bigint }>;
}

export const SEND_TO_MANY = 0x0007;

/** Decode the Omni payload from an OP_RETURN scriptpubkey hex, if present. */
export function decodeOmniScript(scriptHex: string): OmniPayload | null {
  const hex = (scriptHex ?? "").toLowerCase();
  if (!hex.startsWith("6a")) return null;
  const idx = hex.indexOf(OMNI_MARKER);
  if (idx === -1) return null;
  const body = hex.slice(idx + OMNI_MARKER.length);
  if (body.length < 16) return null;
  const version = parseInt(body.slice(0, 4), 16);
  const type = parseInt(body.slice(4, 8), 16);
  const propertyId = parseInt(body.slice(8, 16), 16);
  if (type === SEND_TO_MANY) {
    const count = parseInt(body.slice(16, 18), 16);
    if (!Number.isFinite(count) || count < 1 || count > 255) return null;
    if (body.length < 18 + count * 18) return null;
    const outputs: Array<{ vout: number; amount: bigint }> = [];
    let total = 0n;
    for (let i = 0; i < count; i++) {
      const off = 18 + i * 18;
      const vout = parseInt(body.slice(off, off + 2), 16);
      const amount = BigInt(`0x${body.slice(off + 2, off + 18)}`);
      outputs.push({ vout, amount });
      total += amount;
    }
    if (!Number.isFinite(version) || !Number.isFinite(propertyId)) return null;
    return { version, type, propertyId, amount: total, outputs };
  }
  if (body.length < 32) return null; // 2+2+4+8 bytes
  const amount = BigInt(`0x${body.slice(16, 32)}`);
  if (!Number.isFinite(version) || !Number.isFinite(type) || !Number.isFinite(propertyId)) {
    return null;
  }
  return { version, type, propertyId, amount };
}

/** Find the Omni payload of a transaction, if any. */
export function omniPayloadOf(tx: EsploraTx): OmniPayload | null {
  for (const v of tx.vout) {
    if (!v.scriptpubkey) continue;
    const p = decodeOmniScript(v.scriptpubkey);
    if (p) return p;
  }
  return null;
}

export interface OmniCredit {
  txid: string;
  vout: number;
  /** Decimal token amount (already scaled by the property's decimals). */
  amount: number;
  confirmations: number;
  blockTime: number | null;
  /** True when this credit came from a send-to-many (split) transaction. */
  sendToMany?: boolean;
  /** Every send-to-many recipient (address + decimal amount), for split checks. */
  splitRecipients?: Array<{ address: string | null; amount: number }>;
}

/**
 * Incoming Omni credits of `propertyId` to `address` found in `txs`.
 * Mirrors extractIncoming() for the native asset.
 */
export function extractOmniIncoming(
  txs: EsploraTx[],
  address: string,
  propertyId: number,
  decimals: number,
  tipHeight: number,
): OmniCredit[] {
  const out: OmniCredit[] = [];
  for (const tx of txs) {
    const payload = omniPayloadOf(tx);
    if (!payload) continue;
    if (payload.propertyId !== propertyId) continue;
    const isMany = payload.type === SEND_TO_MANY;
    if (!isMany && !CREDIT_TYPES.has(payload.type)) continue;

    // Skip if the watched address is the Omni sender (Class C: vin[0]).
    // A consolidation/sweep address may appear in vin[1+] solely to pay the
    // TXC miner fee while receiving the swept tokens in vout.
    if (omniSenderOf(tx) === address) continue;

    let voutIdx: number;
    let raw: bigint;
    if (isMany) {
      // Only the slices addressed to us; an index may repeat, so sum them.
      const mine = (payload.outputs ?? []).filter((o) => tx.vout[o.vout]?.scriptpubkey_address === address);
      if (!mine.length) continue;
      voutIdx = mine[0].vout;
      raw = mine.reduce((a, o) => a + o.amount, 0n);
    } else {
      voutIdx = tx.vout.findIndex((v) => v.scriptpubkey_address === address);
      if (voutIdx === -1) continue;
      raw = payload.amount;
    }

    const confs =
      tx.status.confirmed && tx.status.block_height
        ? Math.max(0, tipHeight - tx.status.block_height + 1)
        : 0;
    out.push({
      txid: tx.txid,
      vout: voutIdx,
      amount: Number(raw) / 10 ** decimals,
      confirmations: confs,
      blockTime: tx.status.block_time ?? null,
      sendToMany: isMany,
      splitRecipients: isMany
        ? (payload.outputs ?? []).map((o) => ({ address: tx.vout[o.vout]?.scriptpubkey_address ?? null, amount: Number(o.amount) / 10 ** decimals }))
        : undefined,
    });
  }
  return out;
}

/** Convenience: fetch + decode Omni credits for one address. */
export async function getOmniCredits(
  net: BtcLikeNetwork,
  address: string,
  propertyId: number,
  decimals: number,
  tipHeight: number,
): Promise<OmniCredit[]> {
  const { getAddressTxs } = await import("./btc-like.server");
  const txs = await getAddressTxs(net, address).catch(() => [] as EsploraTx[]);
  return extractOmniIncoming(txs, address, propertyId, decimals, tipHeight);
}

/**
 * Omni "sender" of a Class C (OP_RETURN) transaction: the first input's
 * address (`vin[0]`), matching TEXITcoin Core's `OMNI_CLASS_C` rule in
 * `omnicore.cpp`. (Largest-input-by-sum was only the legacy Class A/B rule;
 * under Class C, fee-paying inputs in `vin[1+]` are not the token sender.)
 */
export function omniSenderOf(tx: EsploraTx): string | null {
  return tx.vin[0]?.prevout?.scriptpubkey_address ?? null;
}

/**
 * Token balance of `propertyId` held by `address`, rebuilt from its full
 * transaction history: credits received minus amounts this address sent.
 * There is no public Omni balance API for TEXITcoin, so this is the same
 * decoding the payment watcher relies on. Never negative.
 */
export function omniBalanceFromTxs(
  txs: EsploraTx[],
  address: string,
  propertyId: number,
  decimals: number,
): number {
  const credits = extractOmniIncoming(txs, address, propertyId, decimals, 0).reduce(
    (s, c) => s + c.amount,
    0,
  );
  let debits = 0;
  for (const tx of txs) {
    const p = omniPayloadOf(tx);
    if (!p || p.propertyId !== propertyId) continue;
    if (p.type !== SEND_TO_MANY && !CREDIT_TYPES.has(p.type)) continue;
    if (omniSenderOf(tx) !== address) continue;
    debits += Number(p.amount) / 10 ** decimals;
  }
  const bal = credits - debits;
  return bal > 0 ? Number(bal.toFixed(decimals)) : 0;
}

/**
 * Parse the JSON body of `GET /api/v1/address/:address/tokens` (supported by
 * api.mempool.texitcoin.org). Returns `propertyId -> balance` or `null` if the
 * response is missing, malformed, or not synced.
 */
export function parseOmniTokensResponse(json: unknown): Map<number, number> | null {
  if (!json || typeof json !== "object") return null;
  const obj = json as { synced?: unknown; tokens?: unknown };
  if (obj.synced === false || !Array.isArray(obj.tokens)) return null;
  const out = new Map<number, number>();
  for (const t of obj.tokens) {
    if (!t || typeof t !== "object") continue;
    const rec = t as { property_id?: unknown; balance?: unknown };
    const pid = Number(rec.property_id);
    const bal = Number(rec.balance);
    if (Number.isInteger(pid) && Number.isFinite(bal) && bal > 0) {
      out.set(pid, bal);
    }
  }
  return out;
}

/**
 * Read authoritative Omni token balances for `address` from the Esplora host's
 * `/v1/address/:address/tokens` endpoint when available. Returns `null` when
 * unsupported or unavailable so callers can fall back to history replay.
 */
export async function fetchOmniTokenBalances(
  net: BtcLikeNetwork,
  address: string,
): Promise<Map<number, number> | null> {
  if (!net.esploraBase) return null;
  const url = `${net.esploraBase}/v1/address/${encodeURIComponent(address)}/tokens`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const ct = res.headers.get("content-type") ?? "";
        if (ct && !ct.includes("json")) return null;
        return parseOmniTokensResponse(await res.json());
      }
      if (res.status !== 429 && res.status < 500) return null;
    } catch {
      if (attempt === 2) return null;
    }
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  return null;
}
