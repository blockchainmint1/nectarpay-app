// Builds the merchant Give page's data. Everything here is read through the
// caller's own database client, so the store-team rules decide what is
// visible. Totals are computed by the database over every sale in the filter
// (give_overview); the sale list is read a page at a time. The one step that
// uses the server's own access is the nudge, which asks the background reader
// to look at unread sales the caller could already see.
import {
  GIVE_PAGE_MAX,
  giveRangeStart,
  parseGiveSummary,
  parseRecipients,
  type GiveRange,
  type GiveSale,
  type GiveSummary,
} from "./give-shares";

// The caller's database client; its query builder is typed loosely here because
// the sale-with-split read joins tables in a way the generated types don't model.

type AnyClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the caller's client; its query builder types don't model this join
  from: (table: string) => any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same client, calling a database function
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};

/** Rows per page of the sale list on screen. */
export const GIVE_PAGE_ROWS = 50;
/** With "All stores", the most store ids put into one request to narrow it (keeps the request short). */
export const GIVE_NARROW_STORES_MAX = 50;
/** Unread sales one page visit may ask the reader to look at. */
export const GIVE_NUDGE_MAX = 10;

export type GiveFilters = { range: GiveRange; storeId?: string | null };

export type GiveOverview = {
  summary: GiveSummary;
  stores: Array<{ id: string; name: string }>;
  /** When these figures were read. */
  asOf: string;
};

export async function buildGiveOverview(
  supabase: AnyClient,
  filters: GiveFilters,
  now = new Date(),
): Promise<GiveOverview> {
  const { readAllRows } = await import("./paged-read");
  const [totals, storeRows] = await Promise.all([
    supabase.rpc("give_overview", {
      _from: giveRangeStart(filters.range, now),
      _store: filters.storeId ?? null,
    }),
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
  if (totals.error) throw new Error(totals.error.message);
  return {
    summary: parseGiveSummary(totals.data),
    stores: storeRows.map((s) => ({ id: s.id, name: s.name ?? "Store" })),
    asOf: now.toISOString(),
  };
}

type SaleRow = {
  invoice_id: string;
  store_id: string;
  status: string;
  paid_at: string;
  txid: string | null;
  recipients: unknown;
  given_amount: number | string;
  program_amount: number | string;
  merchant_amount: number | string;
  last_error: string | null;
  invoices:
    | { fiat_amount: number | string | null; fiat_currency: string | null }
    | Array<{ fiat_amount: number | string | null; fiat_currency: string | null }>
    | null;
  stores: { name: string | null } | Array<{ name: string | null }> | null;
};

const one = <T>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

/**
 * One page of the sale list, newest paid first. The order ends in the sale's
 * id, so sales paid at the same instant keep a fixed order between pages.
 */
export async function readGiveSales(
  supabase: AnyClient,
  filters: GiveFilters & { offset: number; limit: number },
  now = new Date(),
): Promise<{ rows: GiveSale[]; more: boolean }> {
  const limit = Math.max(1, Math.min(Math.floor(filters.limit), GIVE_PAGE_MAX));
  const offset = Math.max(0, Math.floor(filters.offset));
  const from = giveRangeStart(filters.range, now);
  let q = supabase
    .from("give_sale_shares")
    .select(
      "invoice_id, store_id, status, paid_at, txid, recipients, given_amount, program_amount, merchant_amount, last_error, invoices!inner(fiat_amount, fiat_currency, payment_program, status), stores(name)",
    )
    .eq("invoices.payment_program", "egiving")
    .in("invoices.status", ["confirmed", "overpaid"])
    .order("paid_at", { ascending: false })
    .order("invoice_id");
  if (from) q = q.gte("paid_at", from);
  if (filters.storeId) {
    q = q.eq("store_id", filters.storeId);
  } else {
    // "All stores": look only in the stores this caller can see, so the cost
    // follows their own sales and not everyone's. This only narrows the
    // search; the database's store-team rules still decide what comes back.
    // An account with more stores than fit in one request is not narrowed.
    const { data: mine, error: storesError } = await supabase
      .from("stores")
      .select("id")
      .order("id")
      .range(0, GIVE_NARROW_STORES_MAX);
    if (storesError) throw new Error(storesError.message);
    const ids = ((mine ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (ids.length === 0) return { rows: [], more: false };
    if (ids.length <= GIVE_NARROW_STORES_MAX) q = q.in("store_id", ids);
  }
  // One extra row tells us whether another page follows.
  const { data, error } = await q.range(offset, offset + limit);
  if (error) throw new Error(error.message);
  const all = (data ?? []) as SaleRow[];
  const rows = all.slice(0, limit).map((r): GiveSale => {
    const inv = one(r.invoices);
    const status = r.status === "resolved" || r.status === "review" ? r.status : "waiting";
    return {
      id: r.invoice_id,
      paidAt: r.paid_at,
      storeId: r.store_id,
      store: one(r.stores)?.name ?? "Store",
      currency: (inv?.fiat_currency ?? "USD").toUpperCase(),
      total: Number(inv?.fiat_amount ?? 0),
      status,
      note: status === "resolved" ? null : r.last_error,
      txid: status === "resolved" ? r.txid : null,
      split:
        status === "resolved"
          ? {
              recipients: parseRecipients(r.recipients),
              given: Number(r.given_amount),
              program: Number(r.program_amount),
              merchant: Number(r.merchant_amount),
            }
          : null,
    };
  });
  return { rows, more: all.length > limit };
}

/**
 * Ask the background reader to look at unread sales now. Only sales the caller
 * can see and that are due for another try are passed on, a few at a time; the
 * reader still re-checks each one itself.
 */
export async function nudgeGiveShares(
  supabase: AnyClient,
  filters: { storeId?: string | null },
  now = new Date(),
) {
  let q = supabase
    .from("give_sale_shares")
    .select("invoice_id")
    .neq("status", "resolved")
    .lte("next_try_at", now.toISOString())
    .order("next_try_at")
    .order("invoice_id")
    .limit(GIVE_NUDGE_MAX);
  if (filters.storeId) q = q.eq("store_id", filters.storeId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const ids = ((data ?? []) as Array<{ invoice_id: string }>).map((r) => r.invoice_id);
  if (!ids.length) return { claimed: 0, resolved: 0, waiting: 0, review: 0 };
  const { processGiveShares } = await import("./give-shares.server");
  return processGiveShares({ limit: GIVE_NUDGE_MAX, invoiceIds: ids, deadlineMs: 12_000 });
}
