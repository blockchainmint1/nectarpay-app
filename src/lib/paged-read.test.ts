import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  API_FILTER_CHARS,
  API_PAGE_ROWS,
  chunksForFilter,
  readAllRows,
  readAllRowsIn,
} from "./paged-read";

/** A source that, like the database API, never returns more than 1000 rows per request. */
function source(total: number) {
  const calls: Array<[number, number]> = [];
  const page = (from: number, to: number) => {
    calls.push([from, to]);
    const rows = [];
    for (let i = from; i <= Math.min(to, from + API_PAGE_ROWS - 1, total - 1); i++)
      rows.push({ n: i });
    return Promise.resolve({ data: rows, error: null });
  };
  return { page, calls };
}

describe("readAllRows", () => {
  it("returns every row of a list longer than one page, in order", async () => {
    const { page, calls } = source(2345);
    const rows = await readAllRows(page);
    expect(rows).toHaveLength(2345);
    expect(rows[0]).toEqual({ n: 0 });
    expect(rows[2344]).toEqual({ n: 2344 });
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("asks once for a short list and once more after an exactly full page", async () => {
    const short = source(12);
    expect(await readAllRows(short.page)).toHaveLength(12);
    expect(short.calls).toHaveLength(1);
    const full = source(1000);
    expect(await readAllRows(full.page)).toHaveLength(1000);
    expect(full.calls).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("stops at the cap it is given", async () => {
    const { page, calls } = source(50_000);
    expect(await readAllRows(page, 2500)).toHaveLength(2500);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2499],
    ]);
  });

  it("throws on a failed page instead of returning a partial list", async () => {
    let n = 0;
    const page = () =>
      Promise.resolve(
        n++ === 0
          ? { data: Array.from({ length: 1000 }, (_, i) => ({ i })), error: null }
          : { data: null, error: { message: "timeout" } },
      );
    await expect(readAllRows(page)).rejects.toThrow("timeout");
  });

  it("treats a missing page as empty", async () => {
    expect(await readAllRows(() => Promise.resolve({ data: null, error: null }))).toEqual([]);
  });
});

describe("lists that can outgrow one page are read in pages", () => {
  // file, and the read that must sit inside a readAllRows call there
  const direct: Array<[string, string]> = [
    ["src/lib/watcher.functions.ts", '.from("chain_configs")'],
    ["src/lib/watcher.functions.ts", '.from("derived_addresses")'],
    ["src/lib/admin.functions.ts", '.from("invoices")'],
    ["src/lib/admin.functions.ts", '.from("stores")'],
    ["src/lib/admin-setup.functions.ts", '.from("invoices")'],
    ["src/lib/alchemy-notify.server.ts", '.from("derived_addresses")'],
    ["src/routes/_authenticated.dashboard.tsx", '.from("invoices")'],
  ];
  it.each(direct)("%s pages its %s read", (file, marker) => {
    const s = readFileSync(file, "utf8");
    const blocks = s
      .split(/readAllRows(?:In)?\(/)
      .slice(1)
      .map((b) => b.slice(0, 900));
    expect(blocks.some((b) => b.includes(marker) && /\.range\(from, to\)/.test(b))).toBe(true);
  });

  // These build a filtered query first, then page it.
  it.each(["src/lib/exports.functions.ts", "src/lib/reports.server.ts"])(
    "%s pages its sales read",
    (file) => {
      const s = readFileSync(file, "utf8");
      expect(s).toMatch(/readAllRows(<\w+>)?\(\(from, to\) => filtered\(\)\.range\(from, to\), \d/);
      expect(s).toMatch(/\.order\("created_at", \{ ascending: (true|false) \}\)\s*\.order\("id"\)/);
    },
  );

  it("no query asks for more rows than one page can carry", () => {
    const out = execSync(
      "grep -rnE '\\.limit\\(([0-9_]{5,}|[2-9][0-9]{3})\\)' src --include=*.ts --include=*.tsx || true",
    ).toString();
    const offenders = out.split("\n").filter((l) => l && !l.includes(".test."));
    expect(offenders).toEqual([]);
  });
});

describe("long filter lists", () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  it("splits 1,103 ids into pieces that each fit well inside one request", () => {
    const ids = Array.from({ length: 1103 }, (_, i) => uuid(i));
    const parts = chunksForFilter(ids);
    expect(parts.flat()).toEqual(ids);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.join(",").length).toBeLessThanOrEqual(API_FILTER_CHARS);
    // the server refuses about 16,000 characters; stay far below it
    expect(API_FILTER_CHARS).toBeLessThanOrEqual(8000);
  });

  it("drops repeats, keeps a short list whole and returns nothing for an empty one", () => {
    expect(chunksForFilter(["a", "b", "a"])).toEqual([["a", "b"]]);
    expect(chunksForFilter([])).toEqual([]);
    expect(chunksForFilter(["x".repeat(9000)])).toEqual([["x".repeat(9000)]]);
  });

  it("reads every row for every piece, and makes no request for an empty list", async () => {
    const ids = Array.from({ length: 500 }, (_, i) => uuid(i));
    const seen: string[][] = [];
    // each id owns 5 rows; one request carries at most 1000 rows
    const rows = await readAllRowsIn(ids, (part, from, to) => {
      if (from === 0) seen.push(part);
      const all = part.flatMap((id) => [0, 1, 2, 3, 4].map((k) => ({ id, k })));
      return Promise.resolve({
        data: all.slice(from, Math.min(to + 1, from + API_PAGE_ROWS)),
        error: null,
      });
    });
    expect(rows).toHaveLength(2500);
    expect(new Set(rows.map((r) => r.id)).size).toBe(500);
    expect(seen.flat()).toEqual(ids);

    let calls = 0;
    const none = await readAllRowsIn([], () => {
      calls++;
      return Promise.resolve({ data: [], error: null });
    });
    expect(none).toEqual([]);
    expect(calls).toBe(0);
  });

  it("throws when any piece fails", async () => {
    const ids = Array.from({ length: 500 }, (_, i) => uuid(i));
    let n = 0;
    await expect(
      readAllRowsIn(ids, () =>
        Promise.resolve(
          n++ === 0
            ? { data: [], error: null }
            : { data: null, error: { message: "431 Request Header Fields Too Large" } },
        ),
      ),
    ).rejects.toThrow("431");
  });

  it("the watcher never lists every store or wallet in one request", () => {
    const s = readFileSync("src/lib/watcher.functions.ts", "utf8");
    expect(s).not.toMatch(/\.in\("store_id", configList/);
    expect(s).not.toMatch(/\.in\("chain_config_id", configList/);
    // open sales are filtered against the watched stores after the read
    expect(s.match(/StoreIds\.has\(i\.store_id\)|cfgByStoreId\.has\(i\.store_id\)/g)?.length).toBe(
      5,
    );
  });

  it("admin lists split their id lists", () => {
    for (const file of ["src/lib/admin.functions.ts", "src/lib/admin-setup.functions.ts"]) {
      const s = readFileSync(file, "utf8");
      expect(s).not.toMatch(/\.in\("(store_id|user_id)", (storeIds|ownerIds|owners)\)/);
      expect(s).toContain("readAllRowsIn(");
    }
  });

  it("a Lightning payout does not go out unless its credits were claimed", () => {
    const s = readFileSync("src/lib/lightning.server.ts", "utf8");
    const claim = s.indexOf("for (const ids of chunksForFilter(agg.ids))");
    const stop = s.indexOf("if (claimError) {");
    const send = s.indexOf("await lndSendCoins(");
    expect(claim).toBeGreaterThan(0);
    expect(stop).toBeGreaterThan(claim);
    expect(send).toBeGreaterThan(stop);
    expect(s.slice(stop, send)).toContain("continue;");
    expect(s).not.toMatch(/\.in\("id", agg\.ids\)/);
  });
});
