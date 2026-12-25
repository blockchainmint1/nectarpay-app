import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { omniPayloadOf } from "./chains/omni.server";
import { EGIVING_PROGRAM_ADDRESS } from "./egiving";
import {
  giveRangeStart,
  parseRecipients,
  splitGiveOutputs,
  summarizeGive,
  UNNAMED_CAUSE,
  type GiveSale,
} from "./give-shares";
import tx from "./__fixtures__/give-payment-tx.json";

const MERCHANT = "TojE57kqmpBb5wZzxqtFBjUFvUBQghbczz";
const CHURCH = "Ttc7sFybgHmuzqg3hFQDZJE9HGawnwQ3gj";
const registry = [{ address: CHURCH, kind: "church", name: "Monson Church", city: "Monson, MA" }];

// A real Give payment from the public TEXITcoin chain: a $4.00 sale.
function realOutputs() {
  const payload = omniPayloadOf(tx as never)!;
  return payload.outputs!.map((o) => ({
    address: (tx.vout[o.vout] as { scriptpubkey_address?: string }).scriptpubkey_address ?? null,
    amount: Number(o.amount) / 1e8,
  }));
}

describe("splitGiveOutputs", () => {
  it("reads a real Give payment: store, cause and program shares", () => {
    const split = splitGiveOutputs(realOutputs(), MERCHANT, registry, [EGIVING_PROGRAM_ADDRESS]);
    expect(split.merchant).toBe(3.6);
    expect(split.given).toBe(0.32);
    expect(split.program).toBe(0.08);
    expect(split.recipients).toEqual([
      { address: CHURCH, name: "Monson Church", city: "Monson, MA", amount: 0.32 },
    ]);
    expect(split.merchant + split.given + split.program).toBeCloseTo(4, 8);
  });

  it("never counts a cause's share as the store's, even when the cause is no longer on the list", () => {
    const split = splitGiveOutputs(realOutputs(), MERCHANT, [], [EGIVING_PROGRAM_ADDRESS]);
    expect(split.merchant).toBe(3.6);
    expect(split.recipients).toEqual([{ address: CHURCH, name: null, city: null, amount: 0.32 }]);
  });

  it("uses the name saved at the time when the list no longer has the address", () => {
    const split = splitGiveOutputs(realOutputs(), MERCHANT, [], [EGIVING_PROGRAM_ADDRESS], {
      [CHURCH]: "Old Name Church",
    });
    expect(split.recipients[0].name).toBe("Old Name Church");
  });

  it("prefers the list's name over the saved one, and treats list rows of kind program as the program", () => {
    const older = "TolderProgramAddr1111111111111111";
    const split = splitGiveOutputs(
      [
        { address: MERCHANT, amount: 9 },
        { address: CHURCH, amount: 0.8 },
        { address: older, amount: 0.2 },
      ],
      MERCHANT,
      [...registry, { address: older, kind: "program", name: "eGiving program", city: null }],
      [EGIVING_PROGRAM_ADDRESS],
      { [CHURCH]: "Stale name" },
    );
    expect(split.recipients).toHaveLength(1);
    expect(split.recipients[0].name).toBe("Monson Church");
    expect(split.program).toBe(0.2);
  });

  it("adds up several causes and repeated outputs, and ignores empty or bad outputs", () => {
    const other = "TotherCause22222222222222222222222";
    const split = splitGiveOutputs(
      [
        { address: MERCHANT, amount: 9 },
        { address: CHURCH, amount: 0.4 },
        { address: CHURCH, amount: 0.1 },
        { address: other, amount: 0.3 },
        { address: EGIVING_PROGRAM_ADDRESS, amount: 0.2 },
        { address: null, amount: 5 },
        { address: other, amount: 0 },
        { address: other, amount: Number.NaN },
        { address: other, amount: -1 },
      ],
      MERCHANT,
      registry,
      [EGIVING_PROGRAM_ADDRESS],
    );
    expect(split.recipients.map((r) => [r.address, r.amount])).toEqual([
      [CHURCH, 0.5],
      [other, 0.3],
    ]);
    expect(split.given).toBe(0.8);
    expect(split.merchant).toBe(9);
    expect(split.program).toBe(0.2);
  });
});

describe("parseRecipients", () => {
  it("keeps well-formed rows and drops everything else", () => {
    expect(parseRecipients(null)).toEqual([]);
    expect(parseRecipients("x")).toEqual([]);
    expect(
      parseRecipients([
        { address: CHURCH, name: "Monson Church", city: " ", amount: "0.32" },
        { address: 5, amount: 1 },
        { address: CHURCH, amount: "abc" },
        { address: CHURCH, amount: 0 },
        null,
        "x",
      ]),
    ).toEqual([{ address: CHURCH, name: "Monson Church", city: null, amount: 0.32 }]);
  });
});

const sale = (over: Partial<GiveSale>): GiveSale => ({
  id: "i",
  date: "2026-12-01T00:00:00Z",
  storeId: "s",
  store: "Store",
  currency: "USD",
  total: 10,
  discountPct: 10,
  discount: 1,
  txid: "a".repeat(64),
  split: {
    recipients: [{ address: CHURCH, name: "Monson Church", city: null, amount: 0.8 }],
    given: 0.8,
    program: 0.2,
    merchant: 9,
  },
  ...over,
});

describe("summarizeGive", () => {
  it("totals sales, causes, program and what the store received", () => {
    const other = "TotherCause22222222222222222222222";
    const s = summarizeGive([
      sale({ id: "1" }),
      sale({
        id: "2",
        total: 20,
        split: {
          recipients: [{ address: CHURCH, name: "Monson Church", city: null, amount: 1.6 }],
          given: 1.6,
          program: 0.4,
          merchant: 18,
        },
      }),
      sale({
        id: "3",
        total: 5,
        split: {
          recipients: [{ address: other, name: null, city: null, amount: 0.4 }],
          given: 0.4,
          program: 0.1,
          merchant: 4.5,
        },
      }),
    ]);
    expect(s.sales).toBe(3);
    expect(s.salesTotal).toBe(35);
    expect(s.given).toBe(2.8);
    expect(s.program).toBe(0.7);
    expect(s.received).toBe(31.5);
    expect(s.pending).toBe(0);
    expect(s.causes).toEqual([
      { address: CHURCH, name: "Monson Church", city: null, sales: 2, amount: 2.4 },
      { address: other, name: UNNAMED_CAUSE, city: null, sales: 1, amount: 0.4 },
    ]);
    expect(s.given + s.program + s.received).toBeCloseTo(s.salesTotal, 8);
  });

  it("counts a sale with no split yet as pending and keeps its money out of the split totals", () => {
    const s = summarizeGive([
      sale({ id: "1" }),
      sale({ id: "2", total: 50, split: null, txid: null }),
    ]);
    expect(s.sales).toBe(2);
    expect(s.pending).toBe(1);
    expect(s.salesTotal).toBe(60);
    expect(s.given).toBe(0.8);
    expect(s.received).toBe(9);
    expect(s.causes).toHaveLength(1);
  });

  it("handles no sales", () => {
    expect(summarizeGive([])).toEqual({
      sales: 0,
      salesTotal: 0,
      given: 0,
      program: 0,
      received: 0,
      pending: 0,
      causes: [],
    });
  });
});

describe("giveRangeStart", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  it("gives the start of each range and nothing for all time", () => {
    expect(giveRangeStart("30d", now)).toBe("2026-11-25T12:00:00.000Z");
    expect(giveRangeStart("90d", now)).toBe("2026-09-26T12:00:00.000Z");
    expect(giveRangeStart("365d", now)).toBe("2025-12-25T12:00:00.000Z");
    expect(giveRangeStart("all", now)).toBeNull();
  });
});

describe("who can see and write Give shares", () => {
  const sql = readFileSync("drizzle/migrations/0091_give_sale_shares.sql", "utf8");
  const fns = readFileSync("src/lib/give-overview.functions.ts", "utf8");
  const overview = readFileSync("src/lib/give-overview.server.ts", "utf8");

  it("the table has row security on, read-only for members, by the store-team rule", () => {
    expect(sql).toContain("ALTER TABLE public.give_sale_shares ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain(
      "REVOKE ALL ON public.give_sale_shares FROM PUBLIC, anon, authenticated;",
    );
    expect(sql).toContain("GRANT SELECT ON public.give_sale_shares TO authenticated;");
    expect(sql).toContain("USING (public.store_access_level(store_id) > 0);");
    expect(sql.match(/CREATE POLICY/g)).toHaveLength(1);
    expect(sql).not.toMatch(/GRANT[^;]*(INSERT|UPDATE|DELETE|ALL)[^;]*TO (anon|authenticated)/);
    expect(sql).not.toMatch(/TO anon/);
  });

  it("the server function requires sign-in and reads sales as the caller", () => {
    expect(fns).toContain(".middleware([requireSupabaseAuth])");
    expect(fns).toContain("buildGiveOverview(context.supabase as never, data)");
    expect(fns).not.toContain("supabaseAdmin");
    expect(overview).not.toContain("supabaseAdmin");
    expect(overview).not.toContain("client.server");
  });

  it("returns no customer details", () => {
    for (const src of [overview, readFileSync("src/lib/give-shares.server.ts", "utf8")]) {
      expect(src).not.toMatch(/customer_email|buyer_email|customer_name|description/);
    }
  });
});
