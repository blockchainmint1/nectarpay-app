// Background reader for the merchant Give page. For each paid Give sale
// queued in give_sale_shares it finds the sale's Give payment on the
// TEXITcoin chain, checks that it adds up, and saves the split.
//
// Runs with the service role, so it trusts nothing it is handed: it claims
// rows through claim_give_sale_shares (each sale goes to one worker only),
// re-reads each sale itself, and only finishes paid Give sales. A resolved
// row is final and is never rewritten. A sale that cannot be read is given
// its own retry time, so it cannot hold up the sales behind it.
import {
  giveSplitProblem,
  nextGiveTry,
  splitGiveOutputs,
  type GiveOutput,
  type GiveReadFailure,
  type GiveRegistryRow,
  type GiveSplit,
} from "./give-shares";

/** The most sales one run will claim. */
export const GIVE_RUN_MAX = 25;
/** Sales read at the same time. */
const AT_ONCE = 5;
/** Payments looked at per sale before giving up for this try. */
const MAX_PAYMENTS_PER_SALE = 5;
const EXPLORER_TIMEOUT_MS = 8000;
const PAID = ["confirmed", "overpaid"];
const TXID = /^[0-9a-f]{64}$/;

export type GiveRunResult = { claimed: number; resolved: number; waiting: number; review: number };

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

type ChainRead =
  | { kind: "unavailable" }
  | { kind: "not_a_split" }
  | { kind: "ok"; outputs: GiveOutput[] };

/** One confirmed TSD send-to-many payment from the explorer, or why it could not be used. */
async function readPayment(txid: string): Promise<ChainRead> {
  const { TXC_NETWORK } = await import("./chains/networks");
  const { omniPayloadOf } = await import("./chains/omni.server");
  let tx: { vout?: Array<{ scriptpubkey_address?: string }>; status?: { confirmed?: boolean } };
  try {
    const res = await fetch(`${TXC_NETWORK.esploraBase}/tx/${txid}`, {
      signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS),
    });
    if (!res.ok) return { kind: "unavailable" };
    tx = await res.json();
  } catch {
    return { kind: "unavailable" };
  }
  // Our records say confirmed; if the explorer does not agree yet, wait for it.
  if (!tx || !Array.isArray(tx.vout) || tx.status?.confirmed !== true)
    return { kind: "unavailable" };
  const payload = omniPayloadOf(tx as never);
  if (!payload || payload.propertyId !== 39 || !payload.outputs?.length)
    return { kind: "not_a_split" };
  return {
    kind: "ok",
    outputs: payload.outputs.map((o) => ({
      address: tx.vout![o.vout]?.scriptpubkey_address ?? null,
      amount: Number(o.amount) / 1e8,
    })),
  };
}

type Outcome =
  | { ok: true; txid: string; split: GiveSplit }
  | { ok: false; failure: GiveReadFailure };

async function readSale(
  db: Awaited<ReturnType<typeof admin>>,
  inv: { id: string; address: string; fiat_amount: number },
  txids: string[],
  fallbackNames: Record<string, string>,
  programAddress: string,
): Promise<Outcome> {
  if (!txids.length) return { ok: false, failure: "no confirmed payment on record yet" };
  let unavailable = false;
  // Oldest payment first; the first one that is a Give split and adds up is the sale's.
  for (const txid of txids.slice(0, MAX_PAYMENTS_PER_SALE)) {
    const chain = await readPayment(txid);
    if (chain.kind === "unavailable") {
      unavailable = true;
      continue;
    }
    if (chain.kind === "not_a_split") continue;
    const addrs = [
      ...new Set(
        chain.outputs.map((o) => o.address).filter((a): a is string => !!a && a !== inv.address),
      ),
    ];
    const { data: reg, error } = addrs.length
      ? await db.from("egiving_recipients").select("address, kind, name, city").in("address", addrs)
      : { data: [] as GiveRegistryRow[], error: null };
    if (error) {
      unavailable = true;
      continue;
    }
    const registry = (reg ?? []) as GiveRegistryRow[];
    if (giveSplitProblem(chain.outputs, inv.address, registry, [programAddress], inv.fiat_amount))
      continue;
    return {
      ok: true,
      txid,
      split: splitGiveOutputs(
        chain.outputs,
        inv.address,
        registry,
        [programAddress],
        fallbackNames,
      ),
    };
  }
  // If any payment could not be read, the answer may still be there: try again later.
  return {
    ok: false,
    failure: unavailable
      ? "the blockchain explorer could not be reached"
      : "no payment on this sale is a Give split that adds up",
  };
}

/**
 * Read up to `limit` due sales. With `invoiceIds`, only those sales (still
 * only when due). Stops claiming new sales once `deadlineMs` has passed.
 */
export async function processGiveShares(
  opts: { limit?: number; invoiceIds?: string[]; deadlineMs?: number } = {},
): Promise<GiveRunResult> {
  const limit = Math.max(0, Math.min(opts.limit ?? GIVE_RUN_MAX, GIVE_RUN_MAX));
  const only = opts.invoiceIds
    ? [...new Set(opts.invoiceIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200)
    : null;
  const result: GiveRunResult = { claimed: 0, resolved: 0, waiting: 0, review: 0 };
  if (!limit || (only && !only.length)) return result;
  const stopAt = Date.now() + (opts.deadlineMs ?? 45_000);
  const db = await admin();
  const { EGIVING_PROGRAM_ADDRESS } = await import("./egiving");

  while (result.claimed < limit && Date.now() < stopAt) {
    const { data: claimed, error } = await db.rpc("claim_give_sale_shares", {
      _limit: Math.min(AT_ONCE, limit - result.claimed),
      ...(only ? { _invoice_ids: only } : {}),
    });
    if (error) throw new Error(`could not claim Give sales: ${error.message}`);
    const rows = (claimed ?? []) as Array<{ invoice_id: string; attempts: number }>;
    if (!rows.length) break;
    result.claimed += rows.length;
    const ids = rows.map((r) => r.invoice_id);

    const [{ data: invoices, error: e1 }, { data: txs, error: e2 }, { data: reports, error: e3 }] =
      await Promise.all([
        db
          .from("invoices")
          .select("id, address, fiat_amount, payment_program, status")
          .in("id", ids),
        db
          .from("transactions")
          .select("invoice_id, tx_hash, confirmed_at")
          .in("invoice_id", ids)
          .not("confirmed_at", "is", null)
          .order("confirmed_at")
          .order("tx_hash"),
        db.from("give_sale_reports").select("invoice_id, last_payload").in("invoice_id", ids),
      ]);
    // A saved split is final, so it is only made from a complete picture: if any
    // of our own records could not be read, every sale in this group waits.
    const recordsError = e1 ?? e2 ?? e3;
    if (recordsError) console.error("[give shares] could not read records:", recordsError.message);
    const byId = new Map((invoices ?? []).map((i) => [i.id, i]));
    const txByInvoice = new Map<string, string[]>();
    for (const t of txs ?? []) {
      if (!t.invoice_id || !TXID.test(t.tx_hash ?? "")) continue;
      const list = txByInvoice.get(t.invoice_id) ?? [];
      if (!list.includes(t.tx_hash)) list.push(t.tx_hash);
      txByInvoice.set(t.invoice_id, list);
    }
    const reported = new Map<string, Record<string, string>>();
    for (const r of reports ?? []) {
      const inst = (
        r.last_payload as {
          shares?: { institution?: { address?: unknown; name?: unknown } | null };
        } | null
      )?.shares?.institution;
      if (inst && typeof inst.address === "string" && typeof inst.name === "string")
        reported.set(r.invoice_id, { [inst.address]: inst.name });
    }

    await Promise.all(
      rows.map(async (row) => {
        const inv = byId.get(row.invoice_id);
        let outcome: Outcome;
        try {
          if (recordsError) {
            outcome = { ok: false, failure: "our own records could not be read" };
          } else if (
            !inv ||
            inv.payment_program !== "egiving" ||
            !PAID.includes(inv.status) ||
            !inv.address
          ) {
            // A sale that is no longer a paid Give sale has no split to read.
            outcome = {
              ok: false,
              failure: "no payment on this sale is a Give split that adds up",
            };
          } else {
            outcome = await readSale(
              db,
              { id: inv.id, address: inv.address, fiat_amount: Number(inv.fiat_amount) },
              txByInvoice.get(inv.id) ?? [],
              reported.get(inv.id) ?? {},
              EGIVING_PROGRAM_ADDRESS,
            );
          }
        } catch (e) {
          console.error(
            "[give shares] could not read sale",
            row.invoice_id,
            e instanceof Error ? e.message : e,
          );
          outcome = { ok: false, failure: "the blockchain explorer could not be reached" };
        }

        if (outcome.ok) {
          // Only a row that is not yet resolved is filled in: a resolved row is final.
          const { error: saveError } = await db
            .from("give_sale_shares")
            .update({
              status: "resolved",
              txid: outcome.txid,
              recipients: outcome.split.recipients,
              given_amount: outcome.split.given,
              program_amount: outcome.split.program,
              merchant_amount: outcome.split.merchant,
              resolved_at: new Date().toISOString(),
              claimed_at: null,
              last_error: null,
            })
            .eq("invoice_id", row.invoice_id)
            .neq("status", "resolved");
          if (!saveError) {
            result.resolved += 1;
            return;
          }
          outcome = { ok: false, failure: "the blockchain explorer could not be reached" };
        }
        const next = nextGiveTry(row.attempts, outcome.failure);
        await db
          .from("give_sale_shares")
          .update({
            status: next.status,
            next_try_at: new Date(Date.now() + next.waitMinutes * 60_000).toISOString(),
            claimed_at: null,
            last_error: outcome.failure,
          })
          .eq("invoice_id", row.invoice_id)
          .neq("status", "resolved");
        result[next.status] += 1;
      }),
    );
  }
  return result;
}
