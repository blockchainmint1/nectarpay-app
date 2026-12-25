// Outbox sender for signed giving-sale reports to NectarGive. Rows are queued
// by the enqueue_give_sale_report trigger when a giving sale completes; shares
// are re-read from the blockchain transaction itself, never from local guesses.
import { createHmac } from "crypto";
import { buildGiveSaleReport, classifyShares, type SplitOutput } from "./give-sale-report";
import { NECTARGIVE_CARD_DOMAIN } from "./nectargive-institutions";
import { WEBHOOK_LEASE_MS, isDeliveredStatus, webhookRetryDelayMs } from "./webhook-retry";
import { isPublicWebhookUrl } from "./safe-url";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export async function txOutputs(txid: string): Promise<{ outputs: SplitOutput[]; paidAt: string | null } | null> {
  const { TXC_NETWORK } = await import("./chains/networks");
  const { omniPayloadOf } = await import("./chains/omni.server");
  const res = await fetch(`${TXC_NETWORK.esploraBase}/tx/${txid}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const tx = await res.json();
  const payload = omniPayloadOf(tx);
  if (!payload || payload.propertyId !== 39 || !payload.outputs?.length) return null;
  return {
    outputs: payload.outputs.map((o) => ({ address: tx.vout[o.vout]?.scriptpubkey_address ?? null, amount: Number(o.amount) / 1e8 })),
    paidAt: tx.status?.block_time ? new Date(tx.status.block_time * 1000).toISOString() : null,
  };
}

export function signGiveReport(secret: string, timestamp: string, raw: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
}

async function buildFor(invoiceId: string) {
  const db = await admin();
  const { data: inv } = await db
    .from("invoices")
    .select("id, fiat_amount, fiat_currency, discount_pct, discount_usd, payment_program, stores(id, name, business_city, business_region, admin_rep)")
    .eq("id", invoiceId)
    .single();
  if (!inv || inv.payment_program !== "egiving" || !inv.stores) throw new Error("Not a giving sale");
  const { data: txs } = await db.from("transactions").select("tx_hash, confirmed_at").eq("invoice_id", invoiceId).not("confirmed_at", "is", null).order("confirmed_at");
  const txid = txs?.[0]?.tx_hash;
  if (!txid) throw new Error("No confirmed transaction yet");
  const chain = await txOutputs(txid);
  if (!chain) throw new Error("Could not read the giving transaction from the TEXITcoin explorer");
  const addrs = chain.outputs.map((o) => o.address).filter((a): a is string => !!a);
  const { data: recips } = await db.from("egiving_recipients").select("address, kind, slug, name").in("address", addrs);
  const { EGIVING_PROGRAM_ADDRESS } = await import("./egiving");
  const registry = (recips ?? []).map((r) => ({ address: r.address, kind: r.kind, slug: r.slug, name: r.name }));
  registry.push({ address: EGIVING_PROGRAM_ADDRESS, kind: "program", slug: null, name: "eGiving program" });
  const shares = classifyShares(chain.outputs, registry);
  if (!shares.institution) throw new Error("No institution share found in the transaction");
  const store = inv.stores as unknown as { id: string; name: string; business_city: string | null; business_region: string | null; admin_rep: string | null };
  return buildGiveSaleReport({
    invoice: { id: inv.id, fiat_amount: Number(inv.fiat_amount), fiat_currency: inv.fiat_currency, discount_pct: inv.discount_pct == null ? null : Number(inv.discount_pct), discount_usd: inv.discount_usd == null ? null : Number(inv.discount_usd) },
    txid,
    paidAt: chain.paidAt ?? txs?.[0]?.confirmed_at ?? null,
    store,
    shares,
  });
}

/** Send due reports. Without a configured NectarGive report address they stay queued. */
export async function deliverDueGiveReports(limit = 10): Promise<{ attempted: number; delivered: number; waiting?: string }> {
  const db = await admin();
  const { data: partners } = await db
    .from("card_partners")
    .select("id, secret, report_url, active")
    .eq("active", true)
    .contains("card_domains", [NECTARGIVE_CARD_DOMAIN]);
  const partner = (partners ?? []).find((p) => p.report_url && isPublicWebhookUrl(p.report_url));
  if (!partner) return { attempted: 0, delivered: 0, waiting: "NectarGive report address not configured" };
  // One shared NectarGive key for both directions (institution updates in, sale reports out).
  const giveKey = process.env["GIVE_RECIPIENT_UPDATE_KEY"];
  if (!giveKey) return { attempted: 0, delivered: 0, waiting: "NectarGive key not configured" };

  const nowIso = new Date().toISOString();
  const { data: rows } = await db
    .from("give_sale_reports")
    .select("id, invoice_id, attempt")
    .is("delivered_at", null)
    .lte("next_retry_at", nowIso)
    .order("created_at")
    .limit(limit);
  let attempted = 0;
  let delivered = 0;
  for (const row of rows ?? []) {
    const { data: claimed } = await db
      .from("give_sale_reports")
      .update({ attempt: row.attempt + 1, next_retry_at: new Date(Date.now() + WEBHOOK_LEASE_MS).toISOString() })
      .eq("id", row.id).eq("attempt", row.attempt).is("delivered_at", null)
      .select("id");
    if (!claimed?.length) continue;
    attempted += 1;
    let status: number | null = null;
    let error: string | null = null;
    let payload: unknown = null;
    try {
      payload = await buildFor(row.invoice_id);
      const raw = JSON.stringify(payload);
      const ts = String(Math.floor(Date.now() / 1000));
      const res = await fetch(partner.report_url!, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
        headers: {
          "Content-Type": "application/json",
          "X-HME-Partner": partner.id,
          "X-HME-Timestamp": ts,
          "X-HME-Signature": signGiveReport(giveKey, ts, raw),
          "Idempotency-Key": row.invoice_id,
        },
        body: raw,
      });
      status = res.status;
      if (!isDeliveredStatus(status)) error = (await res.text()).slice(0, 300) || `HTTP ${status}`;
    } catch (e) {
      error = ((e as Error).message || "Send failed").slice(0, 300);
    }
    const ok = isDeliveredStatus(status);
    const delay = ok ? null : webhookRetryDelayMs(row.attempt + 1);
    await db.from("give_sale_reports").update({
      last_status: status,
      last_error: ok ? null : error,
      last_payload: payload as never,
      delivered_at: ok ? new Date().toISOString() : null,
      // Out of retries: park far in the future so an admin can requeue it.
      next_retry_at: new Date(Date.now() + (ok ? 0 : delay ?? 365 * 86400_000)).toISOString(),
    }).eq("id", row.id);
    if (ok) delivered += 1;
  }
  return { attempted, delivered };
}
