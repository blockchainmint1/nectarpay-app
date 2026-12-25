import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { omniPayloadOf } from "./chains/omni.server";
import { EGIVING_PROGRAM_ADDRESS } from "./egiving";
import {
  GIVE_PAGE_MAX,
  GIVE_REVIEW_RETRY_MINUTES,
  giveRangeStart,
  giveSplitProblem,
  nextGiveTry,
  parseGiveSummary,
  parseRecipients,
  splitGiveOutputs,
  UNNAMED_CAUSE,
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

describe("giveSplitProblem: is this payment the sale's Give split?", () => {
  const P = [EGIVING_PROGRAM_ADDRESS];
  const good = [
    { address: MERCHANT, amount: 9 },
    { address: CHURCH, amount: 0.8 },
    { address: EGIVING_PROGRAM_ADDRESS, amount: 0.2 },
  ];
  it("accepts the real Give payment for its $4.00 sale", () => {
    expect(giveSplitProblem(realOutputs(), MERCHANT, registry, P, 4)).toBeNull();
  });
  it("accepts a split that pays more than the sale in total", () => {
    expect(
      giveSplitProblem([...good, { address: CHURCH, amount: 5 }], MERCHANT, registry, P, 10),
    ).toBeNull();
  });
  it.each([
    ["no outputs", [], 10, "no token outputs"],
    ["an output with no address", [...good, { address: null, amount: 1 }], 10, "no address"],
    ["an output with no amount", [...good, { address: CHURCH, amount: 0 }], 10, "no amount"],
    ["nothing to the store", good.slice(1), 10, "store's address"],
    ["no program share", good.slice(0, 2), 10, "one program share, found 0"],
    [
      "two program shares",
      [...good, { address: EGIVING_PROGRAM_ADDRESS, amount: 0.2 }],
      10,
      "one program share, found 2",
    ],
    ["no cause share", [good[0], good[2]], 10, "no share went to a cause"],
    [
      "the store paid in full (an ordinary payment)",
      [{ address: MERCHANT, amount: 10 }, good[1], good[2]],
      10,
      "paid in full",
    ],
    ["a payment that does not cover the sale", good, 12, "does not add up"],
    [
      "a partial transfer",
      [
        { address: MERCHANT, amount: 4 },
        { address: CHURCH, amount: 0.4 },
        { address: EGIVING_PROGRAM_ADDRESS, amount: 0.1 },
      ],
      10,
      "does not add up",
    ],
    ["a sale with no amount", good, 0, "no amount"],
  ])("refuses %s", (_name, outputs, sale, why) => {
    expect(giveSplitProblem(outputs, MERCHANT, registry, P, sale)).toContain(why);
  });
  it("allows a half-cent rounding gap, and no more", () => {
    const o = [
      { address: MERCHANT, amount: 9 },
      { address: CHURCH, amount: 0.796 },
      { address: EGIVING_PROGRAM_ADDRESS, amount: 0.2 },
    ];
    expect(giveSplitProblem(o, MERCHANT, registry, P, 10)).toBeNull();
    o[1] = { address: CHURCH, amount: 0.79 };
    expect(giveSplitProblem(o, MERCHANT, registry, P, 10)).toContain("does not add up");
  });
});

describe("nextGiveTry: each unread sale waits on its own", () => {
  const down = "the blockchain explorer could not be reached" as const;
  const none = "no confirmed payment on record yet" as const;
  const bad = "no payment on this sale is a Give split that adds up" as const;
  it("backs off further after each failed try", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => nextGiveTry(n, down).waitMinutes)).toEqual([
      1, 5, 15, 60, 180, 360, 720,
    ]);
    expect([1, 7].map((n) => nextGiveTry(n, none).status)).toEqual(["waiting", "waiting"]);
  });
  it("marks a sale for review after 8 tries, and looks again daily", () => {
    expect(nextGiveTry(8, down)).toEqual({
      status: "review",
      waitMinutes: GIVE_REVIEW_RETRY_MINUTES,
    });
    expect(nextGiveTry(50, none)).toEqual({ status: "review", waitMinutes: 1440 });
  });
  it("marks a readable payment that does not add up for review on the second try", () => {
    expect(nextGiveTry(1, bad)).toEqual({ status: "waiting", waitMinutes: 1 });
    expect(nextGiveTry(2, bad).status).toBe("review");
  });
  it("never returns a wait of zero", () => {
    for (let n = 0; n < 20; n++)
      for (const f of [down, none, bad]) expect(nextGiveTry(n, f).waitMinutes).toBeGreaterThan(0);
  });
});

describe("parseGiveSummary", () => {
  it("reads the database's totals", () => {
    const s = parseGiveSummary({
      sales: 5,
      resolved: 3,
      waiting: 1,
      review: 1,
      gross: [
        { currency: "USD", sales: 4, amount: "86.00" },
        { currency: "EUR", sales: 1, amount: 4 },
      ],
      given: "2.72",
      program: 0.68,
      received: 30.6,
      causes: [
        { address: CHURCH, name: "Monson Church", city: "Monson, MA", sales: 3, amount: "2.12" },
        { address: "Tx", name: null, city: "", sales: 1, amount: 0.6 },
        { name: "no address" },
      ],
    });
    expect(s).toEqual({
      sales: 5,
      resolved: 3,
      waiting: 1,
      review: 1,
      gross: [
        { currency: "USD", sales: 4, amount: 86 },
        { currency: "EUR", sales: 1, amount: 4 },
      ],
      given: 2.72,
      program: 0.68,
      received: 30.6,
      causes: [
        { address: CHURCH, name: "Monson Church", city: "Monson, MA", sales: 3, amount: 2.12 },
        { address: "Tx", name: UNNAMED_CAUSE, city: null, sales: 1, amount: 0.6 },
      ],
    });
  });
  it("turns anything unexpected into zeros", () => {
    for (const v of [null, undefined, "x", 5, [], { sales: "abc", gross: "x", causes: {} }]) {
      expect(parseGiveSummary(v)).toEqual({
        sales: 0,
        resolved: 0,
        waiting: 0,
        review: 0,
        gross: [],
        given: 0,
        program: 0,
        received: 0,
        causes: [],
      });
    }
  });
});

describe("page size", () => {
  it("stays under the database's 1,000-row limit, with room for the one extra row that signals another page", () => {
    expect(GIVE_PAGE_MAX + 1).toBeLessThanOrEqual(1000);
    const overview = readFileSync("src/lib/give-overview.server.ts", "utf8");
    expect(overview).toContain("Math.min(Math.floor(filters.limit), GIVE_PAGE_MAX)");
    expect(readFileSync("src/routes/_authenticated.give.tsx", "utf8")).toContain(
      "const EXPORT_ROWS = GIVE_PAGE_MAX;",
    );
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
  const reader = readFileSync("src/lib/give-shares.server.ts", "utf8");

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

  it("only the server may claim work; the totals run as the caller", () => {
    expect(sql).toContain(
      "REVOKE EXECUTE ON FUNCTION public.claim_give_sale_shares(integer, uuid[]) FROM PUBLIC, anon, authenticated;",
    );
    expect(sql).toContain(
      "REVOKE EXECUTE ON FUNCTION public.enqueue_give_sale_share() FROM PUBLIC, anon, authenticated;",
    );
    expect(sql).toMatch(
      /FUNCTION public\.give_overview\([^)]*\)\s+RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER/,
    );
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("ORDER BY s.next_try_at, s.invoice_id");
    // "All stores" is narrowed to the caller's visible stores, read under the stores table's own rule.
    expect(sql).toContain("ELSE ARRAY(SELECT st.id FROM public.stores st) END)");
    expect(overview).toContain(
      'if (ids.length <= GIVE_NARROW_STORES_MAX) q = q.in("store_id", ids);',
    );
  });

  it("every server function requires sign-in and reads as the caller", () => {
    expect(fns.match(/createServerFn/g)).toHaveLength(4); // the import and three functions
    expect(fns.match(/\.middleware\(\[requireSupabaseAuth\]\)/g)).toHaveLength(3);
    expect(fns.match(/context\.supabase as never/g)).toHaveLength(3);
    expect(fns).not.toContain("supabaseAdmin");
    expect(overview).not.toContain("supabaseAdmin");
    expect(overview).not.toContain("client.server");
  });

  it("a resolved row is never rewritten", () => {
    expect(reader.match(/\.neq\("status", "resolved"\)/g)).toHaveLength(2);
    expect(reader).not.toContain(".upsert(");
    expect(reader).not.toContain(".insert(");
    expect(reader).not.toContain(".delete(");
  });

  it("returns no customer details", () => {
    for (const src of [overview, reader, sql]) {
      expect(src).not.toMatch(/customer_email|buyer_email|customer_name|description/);
    }
  });
});
