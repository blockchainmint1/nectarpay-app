// UTXO-chain watcher client. Speaks Esplora natively (BTC via mempool.space,
// TXC via mempool.texitcoin.org, LTC via litecoinspace.org) and transparently
// falls back to the Blockbook adapter for chains with no public Esplora
// (DOGE, BCH, DASH). Both produce the same `EsploraTx` shape.

import type { BtcLikeNetwork } from "./networks";

export interface EsploraTxStatus {
  confirmed: boolean;
  block_height?: number;
  block_time?: number;
}

export interface EsploraTx {
  txid: string;
  vin: { prevout?: { scriptpubkey_address?: string; value: number } }[];
  vout: { scriptpubkey_address?: string; scriptpubkey?: string; value: number }[];
  status: EsploraTxStatus;
}


async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return (await res.json()) as T;
}

export async function getTipHeight(net: BtcLikeNetwork): Promise<number> {
  if (net.indexer === "blockbook") {
    const { getBlockbookTipHeight } = await import("./blockbook.server");
    return getBlockbookTipHeight(net);
  }
  const res = await fetch(`${net.esploraBase}/blocks/tip/height`);
  if (!res.ok) throw new Error(`tip height ${res.status}`);
  return Number(await res.text());
}

/**
 * Confirmed + unconfirmed balance of an address, in base units (sats).
 * Esplora exposes funded/spent sums; Blockbook exposes balances directly.
 */
export async function getAddressBalanceSats(
  net: BtcLikeNetwork,
  address: string,
): Promise<{ confirmed: number; unconfirmed: number }> {
  if (net.indexer === "blockbook") {
    const { getBlockbookAddressBalance } = await import("./blockbook.server");
    return getBlockbookAddressBalance(net, address);
  }
  const json = await fetchJson<{
    chain_stats: { funded_txo_sum: number; spent_txo_sum: number };
    mempool_stats: { funded_txo_sum: number; spent_txo_sum: number };
  }>(`${net.esploraBase}/address/${encodeURIComponent(address)}`);
  return {
    confirmed: (json.chain_stats?.funded_txo_sum ?? 0) - (json.chain_stats?.spent_txo_sum ?? 0),
    unconfirmed:
      (json.mempool_stats?.funded_txo_sum ?? 0) - (json.mempool_stats?.spent_txo_sum ?? 0),
  };
}

export async function getAddressTxs(net: BtcLikeNetwork, address: string): Promise<EsploraTx[]> {
  if (net.indexer === "blockbook") {
    const { getBlockbookAddressTxs } = await import("./blockbook.server");
    return getBlockbookAddressTxs(net, address);
  }
  const [confirmedOrRecent, mempool] = await Promise.allSettled([
    fetchJson<EsploraTx[]>(`${net.esploraBase}/address/${address}/txs`),
    fetchJson<EsploraTx[]>(`${net.esploraBase}/address/${address}/txs/mempool`),
  ]);
  if (confirmedOrRecent.status === "rejected" && mempool.status === "rejected") {
    throw confirmedOrRecent.reason;
  }
  const byTxid = new Map<string, EsploraTx>();
  for (const tx of confirmedOrRecent.status === "fulfilled" ? confirmedOrRecent.value : []) {
    byTxid.set(tx.txid, tx);
  }
  for (const tx of mempool.status === "fulfilled" ? mempool.value : []) {
    byTxid.set(tx.txid, tx);
  }
  return [...byTxid.values()];
}

/**
 * Full transaction history of an address (Esplora pages 25 confirmed txs at a
 * time), retrying briefly when the public indexer rate-limits. Used for token
 * balances, which have to be rebuilt from history. Capped at `maxPages`.
 */
export async function getAddressTxHistory(
  net: BtcLikeNetwork,
  address: string,
  maxPages = 8,
): Promise<EsploraTx[]> {
  if (net.indexer === "blockbook") return getAddressTxs(net, address);
  const get = async (url: string): Promise<EsploraTx[]> => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(url);
      if (res.ok) {
        const ct = res.headers.get("content-type") ?? "";
        if (ct && !ct.includes("json")) throw new Error(`${url} → non-JSON (${ct})`);
        return (await res.json()) as EsploraTx[];
      }
      if (res.status !== 429 && res.status < 500) throw new Error(`${url} → ${res.status}`);
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
    throw new Error(`${url} → unavailable`);
  };
  const base = `${net.esploraBase}/address/${encodeURIComponent(address)}`;
  const byTxid = new Map<string, EsploraTx>();
  let page = await get(`${base}/txs`);
  for (let i = 0; i < maxPages; i++) {
    for (const tx of page) byTxid.set(tx.txid, tx);
    const confirmed = page.filter((t) => t.status.confirmed);
    const last = confirmed[confirmed.length - 1];
    if (confirmed.length < 25 || !last) break;
    page = await get(`${base}/txs/chain/${last.txid}`);
  }
  return [...byTxid.values()];
}

/**
 * Address equality that tolerates CashAddr prefixes ("bitcoincash:q…" vs
 * "q…"). Base58 chains fall back to exact, case-sensitive comparison.
 */
function sameAddress(a: string | undefined, b: string): boolean {
  if (!a) return false;
  if (a === b) return true;
  if (!a.includes(":") && !b.includes(":")) return false;
  const strip = (x: string) => (x.includes(":") ? x.split(":")[1] : x).toLowerCase();
  return strip(a) === strip(b);
}

/**
 * Returns incoming credits to `address` from `txs`. Each entry is one vout
 * paying the address. `confirmations` is computed against `tipHeight`; 0 = mempool.
 */
export function extractIncoming(
  txs: EsploraTx[],
  address: string,
  tipHeight: number,
): {
  txid: string;
  vout: number;
  amountSats: number;
  confirmations: number;
  blockTime: number | null;
}[] {
  const out: ReturnType<typeof extractIncoming> = [];
  for (const tx of txs) {
    tx.vout.forEach((v, idx) => {
      if (!sameAddress(v.scriptpubkey_address, address)) return;
      const confs =
        tx.status.confirmed && tx.status.block_height
          ? Math.max(0, tipHeight - tx.status.block_height + 1)
          : 0;
      out.push({
        txid: tx.txid,
        vout: idx,
        amountSats: v.value,
        confirmations: confs,
        blockTime: tx.status.block_time ?? null,
      });
    });
  }
  return out;
}
