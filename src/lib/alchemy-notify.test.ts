import { describe, expect, it } from "vitest";
import { allDerivedEvmAddresses } from "./alchemy-notify.server";

type Db = Parameters<typeof allDerivedEvmAddresses>[0];

/** A database whose API returns at most `cap` rows per request, like PostgREST. */
function dbWith(addresses: string[], cap = 1000) {
  const calls: Array<[number, number]> = [];
  const query = (from: number, to: number) => {
    calls.push([from, to]);
    const slice = addresses.slice(from, Math.min(to + 1, from + cap));
    return Promise.resolve({ data: slice.map((address) => ({ address })), error: null });
  };
  const builder = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    range: query,
  };
  return { db: { from: () => builder } as unknown as Db, calls };
}

describe("allDerivedEvmAddresses", () => {
  it("reads past the 1000-row cap and de-duplicates case variants", async () => {
    const addresses = Array.from(
      { length: 2345 },
      (_, i) => `0x${i.toString(16).padStart(40, "0")}`,
    );
    addresses.push(addresses[0].toUpperCase());
    const { db, calls } = dbWith(addresses);
    const out = await allDerivedEvmAddresses(db);
    expect(out).toHaveLength(2345);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("stops after one page when there are fewer rows than the cap", async () => {
    const { db, calls } = dbWith(["0xabc"]);
    await expect(allDerivedEvmAddresses(db)).resolves.toEqual(["0xabc"]);
    expect(calls).toHaveLength(1);
  });

  it("fails loudly instead of registering a partial list", async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      range: async () => ({ data: null, error: { message: "timeout" } }),
    };
    await expect(allDerivedEvmAddresses({ from: () => builder } as unknown as Db)).rejects.toThrow(
      "derived_addresses: timeout",
    );
  });
});
