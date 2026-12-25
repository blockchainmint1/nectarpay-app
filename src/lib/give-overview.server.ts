// Builds the merchant Give page's data. Sales and their saved splits are read
// through the caller's own database client, so the store-team rules decide what
// is visible; only the chain lookup for sales with no saved split yet uses the
// server's own access, and only for sales the caller could already see.
import {
  giveRangeStart,
  parseRecipients,
  summarizeGive,
  type GiveRange,
  type GiveSale,
  type GiveSplit,
  type GiveSummary,
} from "./give-shares";

// The caller's database client; its query builder is typed loosely here because
// the sale-with-split read joins tables in a way the generated types don't model.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any };

/** The most sales the page totals in one view; the table shows the newest GIVE_TABLE_ROWS. */
export const GIVE_MAX_SALES = 10_000;
export const GIVE_TABLE_ROWS = 500;

export type GiveOverview = {
  summary: GiveSummary;
  sales: GiveSale[];
  /** True when the sale list was cut to the newest GIVE_TABLE_ROWS. */
  salesCut: boolean;
  stores: Array<{ id: string; name: string }>;
};

type Row = {
  id: string;
  store_id: string;
  fiat_amount: number | string | null;
  fiat_currency: string | null;
  discount_usd: number | string | null;
  discount_pct: number | string | null;
  created_at: string;
  stores: { name: string | null } | Array<{ name: string | null }> | null;
  give_sale_shares:
    | {
        txid: string;
        paid_at: string | null;
        recipients: unknown;
        given_amount: number | string;
        program_amount: number | string;
        merchant_amount: number | string;
      }
    | Array<{
        txid: string;
        paid_at: string | null;
        recipients: unknown;
        given_amount: number | string;
        program_amount: number | string;
        merchant_amount: number | string;
      }>
    | null;
};

const one = <T>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

export async function buildGiveOverview(
  supabase: AnyClient,
  filters: { range: GiveRange; storeId?: string | null },
  now = new Date(),
): Promise<GiveOverview> {
  const { readAllRows } = await import("./paged-read");
  const from = giveRangeStart(filters.range, now);
  const query = () => {
    let q = supabase
      .from("invoices")
      .select(
        "id, store_id, fiat_amount, fiat_currency, discount_usd, discount_pct, created_at, stores(name), give_sale_shares(txid, paid_at, recipients, given_amount, program_amount, merchant_amount)",
      )
      .eq("payment_program", "egiving")
      .in("status", ["confirmed", "overpaid"])
      .order("created_at", { ascending: false })
      .order("id");
    if (from) q = q.gte("created_at", from);
    if (filters.storeId) q = q.eq("store_id", filters.storeId);
    return q;
  };
  const [rows, storeRows] = await Promise.all([
    readAllRows<Row>((a, b) => query().range(a, b), GIVE_MAX_SALES),
    readAllRows<{ id: string; name: string | null }>(
      (a, b) =>
        supabase
          .from("stores")
          .select("id, name")
          .eq("egiving_enabled", true)
          .order("name")
          .order("id")
          .range(a, b),
      5000,
    ),
  ]);

  const sales: GiveSale[] = rows.map((r) => {
    const share = one(r.give_sale_shares);
    const split: GiveSplit | null = share
      ? {
          recipients: parseRecipients(share.recipients),
          given: Number(share.given_amount),
          program: Number(share.program_amount),
          merchant: Number(share.merchant_amount),
        }
      : null;
    return {
      id: r.id,
      date: share?.paid_at ?? r.created_at,
      storeId: r.store_id,
      store: one(r.stores)?.name ?? "Store",
      currency: r.fiat_currency ?? "USD",
      total: Number(r.fiat_amount ?? 0),
      discountPct: Number(r.discount_pct ?? 0),
      discount: Number(r.discount_usd ?? 0),
      txid: share?.txid ?? null,
      split,
    };
  });

  // Sales with no saved split yet: read a bounded batch from the chain now. The
  // rest stay "being worked out" and are picked up when the page asks again.
  const missing = sales.filter((s) => !s.split).map((s) => s.id);
  if (missing.length) {
    const { resolveGiveShares } = await import("./give-shares.server");
    const resolved = new Map((await resolveGiveShares(missing)).map((r) => [r.invoiceId, r]));
    for (const s of sales) {
      const r = resolved.get(s.id);
      if (!r) continue;
      s.split = r.split;
      s.txid = r.txid;
      s.date = r.paidAt ?? s.date;
    }
  }

  return {
    summary: summarizeGive(sales),
    sales: sales.slice(0, GIVE_TABLE_ROWS),
    salesCut: sales.length > GIVE_TABLE_ROWS,
    stores: storeRows.map((s) => ({ id: s.id, name: s.name ?? "Store" })),
  };
}
