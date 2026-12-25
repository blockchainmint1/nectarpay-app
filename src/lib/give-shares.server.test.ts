// resolveGiveShares runs with the server's own database access, so these tests
// pin down what it refuses to touch. The database is a small in-memory stand-in
// and the explorer is stubbed with a real Give payment from the public chain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import tx from "./__fixtures__/give-payment-tx.json";

const TXID = tx.txid;
const MERCHANT = "TojE57kqmpBb5wZzxqtFBjUFvUBQghbczz";
const CHURCH = "Ttc7sFybgHmuzqg3hFQDZJE9HGawnwQ3gj";
const id = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Rows = Record<string, Array<Record<string, unknown>>>;
let tables: Rows;
let upserts: Array<{ row: Record<string, unknown>; opts: unknown }>;
let failUpsert = false;

function fakeDb() {
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const q = {
        select: () => q,
        in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), q),
        not: (col: string) => (filters.push((r) => r[col] != null), q),
        order: () => q,
        upsert: async (row: Record<string, unknown>, opts: unknown) => {
          upserts.push({ row, opts });
          if (failUpsert) return { error: { message: "write failed" } };
          if (!tables[table].some((r) => r.invoice_id === row.invoice_id)) tables[table].push(row);
          return { error: null };
        },
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))),
            error: null,
          }),
      };
      return q;
    },
  };
}

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return fakeDb();
  },
}));

const invoice = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  store_id: "store-1",
  address: MERCHANT,
  payment_program: "egiving",
  status: "confirmed",
  ...over,
});
const paidTx = (n: number, over: Record<string, unknown> = {}) => ({
  invoice_id: id(n),
  tx_hash: TXID,
  confirmed_at: "2026-12-24T00:00:00Z",
  ...over,
});

beforeEach(() => {
  upserts = [];
  failUpsert = false;
  tables = {
    invoices: [invoice(1)],
    transactions: [paidTx(1)],
    give_sale_shares: [],
    give_sale_reports: [],
    egiving_recipients: [
      { address: CHURCH, kind: "church", name: "Monson Church", city: "Monson, MA" },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(tx), { status: 200 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

const run = async (ids: string[]) => (await import("./give-shares.server")).resolveGiveShares(ids);

describe("resolveGiveShares", () => {
  it("reads a paid Give sale from the chain and saves its split once", async () => {
    const out = await run([id(1)]);
    expect(out).toHaveLength(1);
    expect(out[0].split).toEqual({
      recipients: [{ address: CHURCH, name: "Monson Church", city: "Monson, MA", amount: 0.32 }],
      given: 0.32,
      program: 0.08,
      merchant: 3.6,
    });
    expect(upserts).toHaveLength(1);
    expect(upserts[0].row).toMatchObject({
      invoice_id: id(1),
      store_id: "store-1",
      txid: TXID,
      given_amount: 0.32,
      program_amount: 0.08,
      merchant_amount: 3.6,
    });
    expect(upserts[0].opts).toEqual({ onConflict: "invoice_id", ignoreDuplicates: true });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      `https://api.mempool.texitcoin.org/api/tx/${TXID}`,
    );
  });

  it("takes the store id from the sale itself, never from the caller", async () => {
    await run([id(1)]);
    expect(Object.keys(upserts[0].row).sort()).toEqual([
      "given_amount",
      "invoice_id",
      "merchant_amount",
      "paid_at",
      "program_amount",
      "recipients",
      "store_id",
      "txid",
    ]);
    expect(upserts[0].row.store_id).toBe("store-1");
  });

  it.each([
    [
      "a sale that is not a Give sale",
      () => (tables.invoices = [invoice(1, { payment_program: null })]),
    ],
    ["a Give sale that is not paid", () => (tables.invoices = [invoice(1, { status: "pending" })])],
    ["an expired Give sale", () => (tables.invoices = [invoice(1, { status: "expired" })])],
    ["a sale with no address", () => (tables.invoices = [invoice(1, { address: null })])],
    ["a sale that does not exist", () => (tables.invoices = [])],
    [
      "a sale that already has a saved split",
      () => (tables.give_sale_shares = [{ invoice_id: id(1) }]),
    ],
    [
      "a sale with no confirmed payment",
      () => (tables.transactions = [paidTx(1, { confirmed_at: null })]),
    ],
    [
      "a sale whose payment id is not a transaction hash",
      () => (tables.transactions = [paidTx(1, { tx_hash: "../../etc/passwd" })]),
    ],
  ])("leaves %s alone: no chain read, nothing saved", async (_name, arrange) => {
    arrange();
    expect(await run([id(1)])).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(upserts).toEqual([]);
  });

  it("ignores ids that are not ids, and repeats", async () => {
    expect(await run(["x", "'; drop table invoices;--", ""])).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    await run([id(1), id(1), id(1)]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("saves nothing when the explorer is down or the payment is not a token split", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 502 })),
    );
    expect(await run([id(1)])).toEqual([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network");
      }),
    );
    expect(await run([id(1)])).toEqual([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ...tx, vout: tx.vout.slice(1) }), { status: 200 }),
      ),
    );
    expect(await run([id(1)])).toEqual([]);
    expect(upserts).toEqual([]);
  });

  it("reports nothing as saved when the write fails", async () => {
    failUpsert = true;
    expect(await run([id(1)])).toEqual([]);
  });

  it("reads at most 25 sales in one call", async () => {
    const { GIVE_RESOLVE_MAX } = await import("./give-shares.server");
    expect(GIVE_RESOLVE_MAX).toBe(25);
    tables.invoices = Array.from({ length: 40 }, (_, i) => invoice(i + 1));
    tables.transactions = Array.from({ length: 40 }, (_, i) => paidTx(i + 1));
    const out = await run(tables.invoices.map((i) => i.id as string));
    expect(out).toHaveLength(25);
    expect(fetch).toHaveBeenCalledTimes(25);
  });

  it("names a cause from the report saved at the time when the list no longer has it", async () => {
    tables.egiving_recipients = [];
    tables.give_sale_reports = [
      {
        invoice_id: id(1),
        last_payload: { shares: { institution: { address: CHURCH, name: "Name At The Time" } } },
      },
    ];
    const out = await run([id(1)]);
    expect(out[0].split.recipients).toEqual([
      { address: CHURCH, name: "Name At The Time", city: null, amount: 0.32 },
    ]);
    expect(out[0].split.merchant).toBe(3.6);
  });
});
