// Server side of the merchant Give page: reads where a paid Give sale's money
// went from the TEXITcoin chain and saves it in give_sale_shares.
//
// Runs with the service role, so it trusts nothing it is handed: it re-reads
// each sale itself and only works on paid Give sales. A confirmed payment
// never changes, so a saved row is final and is never rewritten.
import { splitGiveOutputs, type GiveRegistryRow, type GiveSplit } from "./give-shares";

/** The most sales one call will read from the chain. */
export const GIVE_RESOLVE_MAX = 25;
const AT_ONCE = 5;
const PAID = ["confirmed", "overpaid"];

export type ResolvedShare = {
  invoiceId: string;
  txid: string;
  paidAt: string | null;
  split: GiveSplit;
};

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/**
 * Work out and save the split for up to GIVE_RESOLVE_MAX of the given sales.
 * Sales that are not paid Give sales, already have a row, have no confirmed
 * payment yet, or cannot be read right now are skipped (and tried again on a
 * later call). Returns what was saved.
 */
export async function resolveGiveShares(invoiceIds: string[]): Promise<ResolvedShare[]> {
  const ids = [...new Set(invoiceIds)]
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
    .slice(0, GIVE_RESOLVE_MAX);
  if (!ids.length) return [];
  const db = await admin();

  const [{ data: invoices }, { data: done }, { data: txs }, { data: reports }] = await Promise.all([
    db.from("invoices").select("id, store_id, address, payment_program, status").in("id", ids),
    db.from("give_sale_shares").select("invoice_id").in("invoice_id", ids),
    db
      .from("transactions")
      .select("invoice_id, tx_hash, confirmed_at")
      .in("invoice_id", ids)
      .not("confirmed_at", "is", null)
      .order("confirmed_at"),
    db.from("give_sale_reports").select("invoice_id, last_payload").in("invoice_id", ids),
  ]);
  const have = new Set((done ?? []).map((r) => r.invoice_id));
  const firstTx = new Map<string, { tx_hash: string; confirmed_at: string | null }>();
  for (const t of txs ?? [])
    if (t.invoice_id && !firstTx.has(t.invoice_id)) firstTx.set(t.invoice_id, t);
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
  const todo = (invoices ?? []).filter(
    (i) =>
      i.payment_program === "egiving" &&
      PAID.includes(i.status) &&
      !!i.address &&
      !have.has(i.id) &&
      /^[0-9a-f]{64}$/.test(firstTx.get(i.id)?.tx_hash ?? ""),
  );
  if (!todo.length) return [];

  const { txOutputs } = await import("./give-sale-report.server");
  const { EGIVING_PROGRAM_ADDRESS } = await import("./egiving");
  const out: ResolvedShare[] = [];
  for (let i = 0; i < todo.length; i += AT_ONCE) {
    const group = todo.slice(i, i + AT_ONCE);
    const results = await Promise.all(
      group.map(async (inv) => {
        const tx = firstTx.get(inv.id)!;
        const merchantAddress = inv.address as string;
        try {
          const chain = await txOutputs(tx.tx_hash);
          if (!chain) return null;
          const addrs = [
            ...new Set(
              chain.outputs
                .map((o) => o.address)
                .filter((a): a is string => !!a && a !== merchantAddress),
            ),
          ];
          const { data: reg, error } = addrs.length
            ? await db
                .from("egiving_recipients")
                .select("address, kind, name, city")
                .in("address", addrs)
            : { data: [] as GiveRegistryRow[], error: null };
          if (error) return null;
          const split = splitGiveOutputs(
            chain.outputs,
            merchantAddress,
            (reg ?? []) as GiveRegistryRow[],
            [EGIVING_PROGRAM_ADDRESS],
            reported.get(inv.id) ?? {},
          );
          const paidAt = chain.paidAt ?? tx.confirmed_at ?? null;
          // ignoreDuplicates: if another request saved this sale first, its row stays.
          const { error: saveError } = await db.from("give_sale_shares").upsert(
            {
              invoice_id: inv.id,
              store_id: inv.store_id,
              txid: tx.tx_hash,
              paid_at: paidAt,
              recipients: split.recipients,
              given_amount: split.given,
              program_amount: split.program,
              merchant_amount: split.merchant,
            },
            { onConflict: "invoice_id", ignoreDuplicates: true },
          );
          if (saveError) return null;
          return { invoiceId: inv.id, txid: tx.tx_hash, paidAt, split };
        } catch (e) {
          console.error(
            "[give shares] could not read sale",
            inv.id,
            e instanceof Error ? e.message : e,
          );
          return null;
        }
      }),
    );
    for (const r of results) if (r) out.push(r);
  }
  return out;
}
