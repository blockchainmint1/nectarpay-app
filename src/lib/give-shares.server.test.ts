// The background reader runs with the server's own database access, so these
// tests pin down what it will and will not do. The database is a small
// in-memory stand-in (including the claim rule) and the explorer is stubbed
// with a real Give payment from the public chain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import tx from "./__fixtures__/give-payment-tx.json";

const TXID = tx.txid;
const MERCHANT = "TojE57kqmpBb5wZzxqtFBjUFvUBQghbczz";
const CHURCH = "Ttc7sFybgHmuzqg3hFQDZJE9HGawnwQ3gj";
const id = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = (n: number) => n.toString(16).padStart(64, "0");

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failSave = false;
let failRead: string | null = null;

function fakeDb() {
  return {
    // The same rule as claim_give_sale_shares: not resolved, due, not held, oldest-due first.
    rpc: async (_fn: string, args: { _limit: number; _invoice_ids?: string[] }) => {
      const now = Date.now();
      const due = tables.give_sale_shares
        .filter(
          (r) =>
            r.status !== "resolved" &&
            new Date(r.next_try_at as string).getTime() <= now &&
            !r.claimed_at,
        )
        .filter((r) => !args._invoice_ids || args._invoice_ids.includes(r.invoice_id as string))
        .sort(
          (a, b) =>
            String(a.next_try_at).localeCompare(String(b.next_try_at)) ||
            String(a.invoice_id).localeCompare(String(b.invoice_id)),
        )
        .slice(0, args._limit);
      for (const r of due) {
        r.claimed_at = new Date().toISOString();
        r.attempts = (r.attempts as number) + 1;
      }
      return {
        data: due.map((r) => ({ invoice_id: r.invoice_id, attempts: r.attempts })),
        error: null,
      };
    },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      const q = {
        select: () => q,
        in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), q),
        not: (col: string) => (filters.push((r) => r[col] != null), q),
        eq: (col: string, v: unknown) => (filters.push((r) => r[col] === v), q),
        neq: (col: string, v: unknown) => (filters.push((r) => r[col] !== v), q),
        order: () => q,
        update: (p: Row) => ((patch = p), q),
        then: (resolve: (v: unknown) => unknown) => {
          const hit = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
          if (patch) {
            if (failSave && patch.status === "resolved")
              return resolve({ error: { message: "write failed" } });
            for (const r of hit) Object.assign(r, patch);
            return resolve({ error: null });
          }
          if (failRead === table)
            return resolve({ data: null, error: { message: "permission denied" } });
          return resolve({ data: hit, error: null });
        },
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

const invoice = (n: number, over: Row = {}) => ({
  id: id(n),
  address: MERCHANT,
  fiat_amount: 4,
  payment_program: "egiving",
  status: "confirmed",
  ...over,
});
const paidTx = (n: number, over: Row = {}) => ({
  invoice_id: id(n),
  tx_hash: TXID,
  confirmed_at: "2026-12-24T00:00:00Z",
  ...over,
});
const queued = (n: number, over: Row = {}) => ({
  invoice_id: id(n),
  store_id: "store-1",
  status: "waiting",
  attempts: 0,
  next_try_at: new Date(Date.now() - 60_000 + n).toISOString(),
  claimed_at: null,
  last_error: null,
  txid: null,
  recipients: [],
  given_amount: 0,
  program_amount: 0,
  merchant_amount: 0,
  resolved_at: null,
  ...over,
});
const share = (n: number) => tables.give_sale_shares.find((r) => r.invoice_id === id(n))!;
const explorer = (handler: (txid: string) => Response | Promise<Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => handler(String(url).split("/tx/")[1])),
  );
const ok = (body: unknown = tx) => new Response(JSON.stringify(body), { status: 200 });
const plainPayment = { ...tx, vout: tx.vout.slice(1) }; // no token payload: an ordinary payment

beforeEach(() => {
  failSave = false;
  failRead = null;
  tables = {
    invoices: [invoice(1)],
    transactions: [paidTx(1)],
    give_sale_shares: [queued(1)],
    give_sale_reports: [],
    egiving_recipients: [
      { address: CHURCH, kind: "church", name: "Monson Church", city: "Monson, MA" },
    ],
  };
  explorer(() => ok());
});
afterEach(() => vi.unstubAllGlobals());

const run = async (opts: { limit?: number; invoiceIds?: string[] } = {}) =>
  (await import("./give-shares.server")).processGiveShares(opts);

describe("processGiveShares", () => {
  it("reads a paid Give sale from the chain and saves its split", async () => {
    expect(await run()).toEqual({ claimed: 1, resolved: 1, waiting: 0, review: 0 });
    expect(share(1)).toMatchObject({
      status: "resolved",
      txid: TXID,
      given_amount: 0.32,
      program_amount: 0.08,
      merchant_amount: 3.6,
      claimed_at: null,
      last_error: null,
      recipients: [{ address: CHURCH, name: "Monson Church", city: "Monson, MA", amount: 0.32 }],
    });
    expect(share(1).resolved_at).toBeTruthy();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(
      `https://api.mempool.texitcoin.org/api/tx/${TXID}`,
    );
  });

  it("never reads or changes a sale that is already resolved", async () => {
    tables.give_sale_shares = [queued(1, { status: "resolved", txid: hash(9), given_amount: 99 })];
    expect(await run()).toEqual({ claimed: 0, resolved: 0, waiting: 0, review: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect(share(1)).toMatchObject({ txid: hash(9), given_amount: 99 });
  });

  it("G01: 25 unreadable sales at the front do not stop later sales from being read", async () => {
    tables.invoices = Array.from({ length: 30 }, (_, i) => invoice(i + 1));
    tables.transactions = Array.from({ length: 30 }, (_, i) =>
      paidTx(i + 1, { tx_hash: i < 25 ? hash(i + 1) : TXID }),
    );
    tables.give_sale_shares = Array.from({ length: 30 }, (_, i) => queued(i + 1));
    explorer((t) => (t === TXID ? ok() : new Response("down", { status: 502 })));
    // First run: the 25 oldest-due sales all fail and are each pushed back.
    expect(await run()).toEqual({ claimed: 25, resolved: 0, waiting: 25, review: 0 });
    for (let n = 1; n <= 25; n++) {
      expect(share(n)).toMatchObject({
        status: "waiting",
        attempts: 1,
        claimed_at: null,
        last_error: "the blockchain explorer could not be reached",
      });
      expect(new Date(share(n).next_try_at as string).getTime()).toBeGreaterThan(
        Date.now() + 30_000,
      );
    }
    // Second run: the failed ones are not due, so the five behind them get their turn.
    expect(await run()).toEqual({ claimed: 5, resolved: 5, waiting: 0, review: 0 });
    for (let n = 26; n <= 30; n++) expect(share(n).status).toBe("resolved");
    // Third run: nothing is due.
    expect(await run()).toEqual({ claimed: 0, resolved: 0, waiting: 0, review: 0 });
  });

  it("G01: when the explorer recovers, a sale that failed is read on its next turn", async () => {
    explorer(() => new Response("down", { status: 502 }));
    await run();
    expect(share(1).status).toBe("waiting");
    share(1).next_try_at = new Date(Date.now() - 1000).toISOString(); // its wait is over
    explorer(() => ok());
    expect(await run()).toMatchObject({ claimed: 1, resolved: 1 });
    expect(share(1)).toMatchObject({ status: "resolved", attempts: 2, last_error: null });
  });

  it("G01: a sale still unreadable after 8 tries is marked for review and looked at again a day later", async () => {
    explorer(() => {
      throw new Error("network");
    });
    share(1).attempts = 7;
    expect(await run()).toEqual({ claimed: 1, resolved: 0, waiting: 0, review: 1 });
    expect(share(1)).toMatchObject({ status: "review", attempts: 8 });
    const wait = new Date(share(1).next_try_at as string).getTime() - Date.now();
    expect(wait).toBeGreaterThan(23 * 3600_000);
    // A sale in review is still picked up when its day has passed, and can then resolve.
    share(1).next_try_at = new Date(Date.now() - 1000).toISOString();
    explorer(() => ok());
    expect(await run()).toMatchObject({ resolved: 1 });
    expect(share(1).status).toBe("resolved");
  });

  it("G03: an ordinary payment made first is passed over for the payment that is the Give split", async () => {
    tables.transactions = [
      paidTx(1, { tx_hash: hash(1), confirmed_at: "2026-12-23T00:00:00Z" }),
      paidTx(1),
    ];
    explorer((t) => ok(t === TXID ? tx : plainPayment));
    expect(await run()).toMatchObject({ resolved: 1 });
    expect(share(1)).toMatchObject({ status: "resolved", txid: TXID, merchant_amount: 3.6 });
  });

  it("G03: payments confirmed at the same instant are tried in a fixed order", async () => {
    tables.transactions = [paidTx(1), paidTx(1, { tx_hash: hash(1) })];
    explorer((t) => ok(t === TXID ? tx : plainPayment));
    await run();
    expect(share(1).txid).toBe(TXID);
  });

  it.each([
    [
      "a split that does not add up to the sale",
      () => (tables.invoices = [invoice(1, { fiat_amount: 40 })]),
    ],
    [
      "a payment whose output has no address",
      () =>
        explorer(() =>
          ok({
            ...tx,
            vout: tx.vout.map((v, i) => (i === 2 ? { ...v, scriptpubkey_address: undefined } : v)),
          }),
        ),
    ],
    ["only an ordinary payment (no Give split at all)", () => explorer(() => ok(plainPayment))],
    [
      "a sale that is no longer a Give sale",
      () => (tables.invoices = [invoice(1, { payment_program: null })]),
    ],
    [
      "a sale that is no longer paid",
      () => (tables.invoices = [invoice(1, { status: "expired" })]),
    ],
  ])(
    "G03: %s is not saved; it waits, then goes to review on the second try",
    async (_name, arrange) => {
      arrange();
      expect(await run()).toEqual({ claimed: 1, resolved: 0, waiting: 1, review: 0 });
      expect(share(1)).toMatchObject({
        status: "waiting",
        txid: null,
        given_amount: 0,
        last_error: "no payment on this sale is a Give split that adds up",
      });
      share(1).next_try_at = new Date(Date.now() - 1000).toISOString();
      expect(await run()).toEqual({ claimed: 1, resolved: 0, waiting: 0, review: 1 });
      expect(share(1)).toMatchObject({
        status: "review",
        txid: null,
        given_amount: 0,
        merchant_amount: 0,
      });
    },
  );

  it("G03: two partial Give transfers are never added together or saved; the sale goes to review", async () => {
    // Each payment is a real Give split worth $4.00 in total, against an $8.00 sale.
    tables.invoices = [invoice(1, { fiat_amount: 8 })];
    tables.transactions = [
      paidTx(1),
      paidTx(1, { tx_hash: hash(2), confirmed_at: "2026-12-24T00:05:00Z" }),
    ];
    explorer(() => ok());
    await run();
    expect(share(1)).toMatchObject({ status: "waiting", txid: null, given_amount: 0 });
    share(1).next_try_at = new Date(Date.now() - 1000).toISOString();
    await run();
    expect(share(1)).toMatchObject({
      status: "review",
      txid: null,
      given_amount: 0,
      merchant_amount: 0,
      last_error: "no payment on this sale is a Give split that adds up",
    });
  });

  it("G03: an overpaid sale saves the one payment that is the Give split, whatever else was sent", async () => {
    tables.invoices = [invoice(1, { status: "overpaid" })];
    tables.transactions = [
      paidTx(1),
      paidTx(1, { tx_hash: hash(2), confirmed_at: "2026-12-24T00:05:00Z" }),
    ];
    explorer((t) => ok(t === TXID ? tx : plainPayment));
    await run();
    expect(share(1)).toMatchObject({
      status: "resolved",
      txid: TXID,
      given_amount: 0.32,
      merchant_amount: 3.6,
    });
  });

  it("G03: a retry after incomplete explorer data still resolves", async () => {
    tables.transactions = [
      paidTx(1, { tx_hash: hash(1), confirmed_at: "2026-12-23T00:00:00Z" }),
      paidTx(1),
    ];
    // First try: the ordinary payment reads, the real one times out. Not a mismatch: try again.
    explorer((t) => (t === TXID ? new Response("", { status: 504 }) : ok(plainPayment)));
    await run();
    expect(share(1)).toMatchObject({
      status: "waiting",
      last_error: "the blockchain explorer could not be reached",
    });
    share(1).next_try_at = new Date(Date.now() - 1000).toISOString();
    explorer((t) => ok(t === TXID ? tx : plainPayment));
    await run();
    expect(share(1)).toMatchObject({ status: "resolved", txid: TXID });
  });

  it("waits when the explorer does not yet show the payment as confirmed", async () => {
    explorer(() => ok({ ...tx, status: { confirmed: false } }));
    expect(await run()).toMatchObject({ resolved: 0, waiting: 1 });
    expect(share(1).last_error).toBe("the blockchain explorer could not be reached");
  });

  it("waits, with no chain read, when no confirmed payment is on record", async () => {
    tables.transactions = [paidTx(1, { confirmed_at: null })];
    expect(await run()).toMatchObject({ resolved: 0, waiting: 1 });
    expect(fetch).not.toHaveBeenCalled();
    expect(share(1).last_error).toBe("no confirmed payment on record yet");
  });

  it("never asks the explorer for something that is not a transaction hash", async () => {
    tables.transactions = [paidTx(1, { tx_hash: "../../etc/passwd" })];
    await run();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps a retired cause's name from the report saved at the time", async () => {
    tables.egiving_recipients = [];
    tables.give_sale_reports = [
      {
        invoice_id: id(1),
        last_payload: { shares: { institution: { address: CHURCH, name: "Name At The Time" } } },
      },
    ];
    await run();
    expect(share(1).recipients).toEqual([
      { address: CHURCH, name: "Name At The Time", city: null, amount: 0.32 },
    ]);
    expect(share(1).merchant_amount).toBe(3.6);
  });

  it.each(["invoices", "transactions", "give_sale_reports"])(
    "saves nothing when our own %s records cannot be read, and tries again later",
    async (table) => {
      failRead = table;
      expect(await run()).toEqual({ claimed: 1, resolved: 0, waiting: 1, review: 0 });
      expect(fetch).not.toHaveBeenCalled();
      expect(share(1)).toMatchObject({
        status: "waiting",
        txid: null,
        last_error: "our own records could not be read",
      });
    },
  );

  it("a failed save leaves the sale unresolved and due again later", async () => {
    failSave = true;
    expect(await run()).toMatchObject({ resolved: 0, waiting: 1 });
    expect(share(1)).toMatchObject({ status: "waiting", txid: null, claimed_at: null });
  });

  it("claims at most 25 sales in one run, and only the sales named when ids are given", async () => {
    tables.invoices = Array.from({ length: 40 }, (_, i) => invoice(i + 1));
    tables.transactions = Array.from({ length: 40 }, (_, i) => paidTx(i + 1));
    tables.give_sale_shares = Array.from({ length: 40 }, (_, i) => queued(i + 1));
    expect(await run({ limit: 999 })).toMatchObject({ claimed: 25, resolved: 25 });
    expect(await run({ invoiceIds: [id(30), id(31), "not-an-id", id(30)] })).toMatchObject({
      claimed: 2,
      resolved: 2,
    });
    expect(tables.give_sale_shares.filter((r) => r.status === "resolved")).toHaveLength(27);
    expect(await run({ invoiceIds: ["x"] })).toEqual({
      claimed: 0,
      resolved: 0,
      waiting: 0,
      review: 0,
    });
    expect(await run({ limit: 0 })).toEqual({ claimed: 0, resolved: 0, waiting: 0, review: 0 });
  });
});
