// Pure helpers for the signed giving-sale report NectarPay sends to NectarGive.
// Shares only what an institution needs to reconcile a purchase gift: no
// shopper contact details, signatures, line items or merchant wallet address.

export type SplitOutput = { address: string | null; amount: number };
export type RecipientInfo = { address: string; kind: string; slug: string | null; name: string | null };

export type GiveSaleReport = {
  type: "giving.sale";
  version: 1;
  report_id: string;
  sent_at: string;
  sale: {
    invoice_id: string;
    txid: string;
    chain: "TXC";
    token: "TSD";
    paid_at: string | null;
    currency: string;
    sale_total: number;
    purchase_subtotal: number;
    tax: number | null;
    tip: number | null;
    discount_pct: number;
    discount_usd: number;
  };
  merchant: { store_id: string; name: string; city: string | null; region: string | null; rep_email: string | null };
  shares: {
    institution: { slug: string | null; name: string | null; address: string; amount: number } | null;
    program: { address: string; amount: number } | null;
    merchant: { amount: number };
    total: number;
  };
};

const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sort a send-to-many payment into institution, program and merchant shares by the registry. */
export function classifyShares(outputs: SplitOutput[], recipients: RecipientInfo[]): GiveSaleReport["shares"] {
  const byAddr = new Map(recipients.map((r) => [r.address, r]));
  const sums = new Map<string, number>();
  let merchant = 0;
  let total = 0;
  for (const o of outputs) {
    if (!Number.isFinite(o.amount) || o.amount <= 0) continue;
    total += o.amount;
    const r = o.address ? byAddr.get(o.address) : undefined;
    if (r && o.address) sums.set(o.address, (sums.get(o.address) ?? 0) + o.amount);
    else merchant += o.amount;
  }
  const inst = recipients.find((r) => r.kind !== "program" && sums.has(r.address));
  const prog = recipients.find((r) => r.kind === "program" && sums.has(r.address));
  return {
    institution: inst ? { slug: inst.slug, name: inst.name, address: inst.address, amount: round8(sums.get(inst.address)!) } : null,
    program: prog ? { address: prog.address, amount: round8(sums.get(prog.address)!) } : null,
    merchant: { amount: round8(merchant) },
    total: round8(total),
  };
}

export function buildGiveSaleReport(input: {
  invoice: { id: string; fiat_amount: number; fiat_currency: string; discount_pct: number | null; discount_usd: number | null };
  txid: string;
  paidAt: string | null;
  store: { id: string; name: string; business_city: string | null; business_region: string | null; admin_rep: string | null };
  shares: GiveSaleReport["shares"];
  now?: Date;
}): GiveSaleReport {
  const total = Math.round(Number(input.invoice.fiat_amount) * 100) / 100;
  const rep = (input.store.admin_rep ?? "").trim();
  return {
    type: "giving.sale",
    version: 1,
    report_id: input.invoice.id,
    sent_at: (input.now ?? new Date()).toISOString(),
    sale: {
      invoice_id: input.invoice.id,
      txid: input.txid,
      chain: "TXC",
      token: "TSD",
      paid_at: input.paidAt,
      currency: input.invoice.fiat_currency,
      sale_total: total,
      // NectarPay checkouts carry one amount; tax and tip are not split out, so the whole sale is the subtotal.
      purchase_subtotal: total,
      tax: null,
      tip: null,
      discount_pct: Number(input.invoice.discount_pct ?? 0),
      discount_usd: Number(input.invoice.discount_usd ?? 0),
    },
    merchant: {
      store_id: input.store.id,
      name: input.store.name,
      city: input.store.business_city,
      region: input.store.business_region,
      rep_email: EMAIL.test(rep) ? rep.toLowerCase() : null,
    },
    shares: input.shares,
  };
}
