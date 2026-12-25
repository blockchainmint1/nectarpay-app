// Pure rules for the merchant Give page: how one Give payment splits between
// causes, the Give program and the store, and how a list of sales adds up.
// No server imports, so the page and the tests can both use it.

export type GiveOutput = { address: string | null; amount: number };
export type GiveRegistryRow = {
  address: string;
  kind: string;
  name: string | null;
  city: string | null;
};
export type GiveRecipientShare = {
  address: string;
  name: string | null;
  city: string | null;
  amount: number;
};

export type GiveSplit = {
  recipients: GiveRecipientShare[];
  given: number;
  program: number;
  merchant: number;
};

const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Sort a Give payment's outputs the way settlement did when it accepted the
 * sale: the output to the sale's own address is the store's, an output to a
 * program address is the program share, and every other output went to a
 * cause. The registry names the cause; `fallbackNames` supplies a name for an
 * address the registry no longer knows (from the report saved at the time).
 * A cause with no known name is still listed, by address.
 */
export function splitGiveOutputs(
  outputs: GiveOutput[],
  merchantAddress: string,
  registry: GiveRegistryRow[],
  programAddresses: string[],
  fallbackNames: Record<string, string> = {},
): GiveSplit {
  const programs = new Set(programAddresses);
  for (const r of registry) if (r.kind === "program") programs.add(r.address);
  const causes = new Map(registry.filter((r) => r.kind !== "program").map((r) => [r.address, r]));
  const byCause = new Map<string, number>();
  let program = 0;
  let merchant = 0;
  for (const o of outputs) {
    if (!o.address || !Number.isFinite(o.amount) || o.amount <= 0) continue;
    if (o.address === merchantAddress) merchant += o.amount;
    else if (programs.has(o.address)) program += o.amount;
    else byCause.set(o.address, (byCause.get(o.address) ?? 0) + o.amount);
  }
  const recipients = [...byCause.entries()].map(([address, amount]) => ({
    address,
    name: causes.get(address)?.name?.trim() || fallbackNames[address]?.trim() || null,
    city: causes.get(address)?.city?.trim() || null,
    amount: round8(amount),
  }));
  return {
    recipients,
    given: round8(recipients.reduce((a, r) => a + r.amount, 0)),
    program: round8(program),
    merchant: round8(merchant),
  };
}

/** Read the stored `recipients` column defensively: it is JSON from the database. */
export function parseRecipients(value: unknown): GiveRecipientShare[] {
  if (!Array.isArray(value)) return [];
  const out: GiveRecipientShare[] = [];
  for (const v of value) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const amount = Number(r.amount);
    if (typeof r.address !== "string" || !Number.isFinite(amount) || amount <= 0) continue;
    out.push({
      address: r.address,
      name: typeof r.name === "string" && r.name.trim() ? r.name : null,
      city: typeof r.city === "string" && r.city.trim() ? r.city : null,
      amount,
    });
  }
  return out;
}

export type GiveSale = {
  id: string;
  date: string;
  storeId: string;
  store: string;
  currency: string;
  /** The sale's full price. */
  total: number;
  discountPct: number;
  /** The community discount recorded on the sale (what did not go to the store). */
  discount: number;
  txid: string | null;
  /** Null until the payment's split has been read from the chain. */
  split: GiveSplit | null;
};

export type GiveCauseTotal = {
  address: string;
  name: string;
  city: string | null;
  sales: number;
  amount: number;
};

export type GiveSummary = {
  sales: number;
  salesTotal: number;
  given: number;
  program: number;
  received: number;
  /** Sales whose split has not been read yet; their money is in no total but `salesTotal`. */
  pending: number;
  causes: GiveCauseTotal[];
};

export const UNNAMED_CAUSE = "A cause no longer on the list";

/** Totals for the page. Only sales with a known split count toward given, program and received. */
export function summarizeGive(sales: GiveSale[]): GiveSummary {
  const causes = new Map<string, GiveCauseTotal>();
  let salesTotal = 0;
  let given = 0;
  let program = 0;
  let received = 0;
  let pending = 0;
  for (const s of sales) {
    salesTotal += s.total;
    if (!s.split) {
      pending += 1;
      continue;
    }
    given += s.split.given;
    program += s.split.program;
    received += s.split.merchant;
    for (const r of s.split.recipients) {
      const c = causes.get(r.address) ?? {
        address: r.address,
        name: r.name ?? UNNAMED_CAUSE,
        city: r.city,
        sales: 0,
        amount: 0,
      };
      c.sales += 1;
      c.amount += r.amount;
      causes.set(r.address, c);
    }
  }
  return {
    sales: sales.length,
    salesTotal: round2(salesTotal),
    given: round2(given),
    program: round2(program),
    received: round2(received),
    pending,
    causes: [...causes.values()]
      .map((c) => ({ ...c, amount: round2(c.amount) }))
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)),
  };
}

export type GiveRange = "30d" | "90d" | "365d" | "all";
export const GIVE_RANGES: Array<{ key: GiveRange; label: string }> = [
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "365d", label: "Last 12 months" },
  { key: "all", label: "All time" },
];

/** Start of the range as an ISO time, or null for all time. */
export function giveRangeStart(range: GiveRange, now = new Date()): string | null {
  const days = range === "30d" ? 30 : range === "90d" ? 90 : range === "365d" ? 365 : 0;
  return days ? new Date(now.getTime() - days * 86_400_000).toISOString() : null;
}
