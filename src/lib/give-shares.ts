// Pure rules for the merchant Give page: how one Give payment splits between
// causes, the Give program and the store, when a payment counts as the sale's
// Give split, and when to try an unread sale again.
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

/**
 * Is this payment the sale's Give split? The same shape settlement required
 * before it marked the sale a Give sale: every output has an address and a
 * positive amount, the store got less than the full price (that is the
 * discount), exactly one output went to the program, at least one went to a
 * cause, and the whole payment covers the sale. Returns why not, or null.
 */
export function giveSplitProblem(
  outputs: GiveOutput[],
  merchantAddress: string,
  registry: GiveRegistryRow[],
  programAddresses: string[],
  saleAmount: number,
): string | null {
  if (!outputs.length) return "the payment has no token outputs";
  if (outputs.some((o) => !o.address)) return "an output has no address";
  if (outputs.some((o) => !Number.isFinite(o.amount) || o.amount <= 0))
    return "an output has no amount";
  const programs = new Set(programAddresses);
  for (const r of registry) if (r.kind === "program") programs.add(r.address);
  const split = splitGiveOutputs(outputs, merchantAddress, registry, programAddresses);
  const programOutputs = outputs.filter((o) => o.address && programs.has(o.address)).length;
  if (!(split.merchant > 0)) return "nothing was paid to the store's address";
  if (programOutputs !== 1) return `expected one program share, found ${programOutputs}`;
  if (split.recipients.length < 1) return "no share went to a cause";
  if (!(Number.isFinite(saleAmount) && saleAmount > 0)) return "the sale has no amount";
  if (split.merchant >= saleAmount)
    return "the store was paid in full, so this is not a Give split";
  if (split.merchant + split.given + split.program + 0.005 < saleAmount)
    return "the payment does not add up to the sale";
  return null;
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

export const UNNAMED_CAUSE = "A cause no longer on the list";

// ---- reading schedule ------------------------------------------------------

/** Why a sale could not be read this time. */
export type GiveReadFailure =
  | "no confirmed payment on record yet"
  | "the blockchain explorer could not be reached"
  | "our own records could not be read"
  | "no payment on this sale is a Give split that adds up";

/** Tries before a sale that still cannot be read is marked for review. */
export const GIVE_TRIES_BEFORE_REVIEW = 8;
/** A payment that is readable but does not add up will not change: review sooner. */
export const GIVE_TRIES_BEFORE_REVIEW_MISMATCH = 2;
const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720, 1440];
/** A sale in review is looked at again once a day, in case the missing piece has arrived. */
export const GIVE_REVIEW_RETRY_MINUTES = 1440;

/** What to do with a sale after a failed read: when to try again, and whether it now needs review. */
export function nextGiveTry(
  attempts: number,
  failure: GiveReadFailure,
): { status: "waiting" | "review"; waitMinutes: number } {
  const limit =
    failure === "no payment on this sale is a Give split that adds up"
      ? GIVE_TRIES_BEFORE_REVIEW_MISMATCH
      : GIVE_TRIES_BEFORE_REVIEW;
  if (attempts >= limit) return { status: "review", waitMinutes: GIVE_REVIEW_RETRY_MINUTES };
  return {
    status: "waiting",
    waitMinutes: RETRY_MINUTES[Math.min(Math.max(attempts, 1), RETRY_MINUTES.length) - 1],
  };
}

// ---- what the page shows ---------------------------------------------------

export type GiveSale = {
  id: string;
  /** When the sale became paid: the one time basis for range, order, display and export. */
  paidAt: string;
  storeId: string;
  store: string;
  currency: string;
  /** The sale's full price, in the sale's own currency. */
  total: number;
  status: "waiting" | "resolved" | "review";
  /** Why the last read failed, for a sale that is not resolved. */
  note: string | null;
  txid: string | null;
  /** Null until the payment's split has been read from the chain. Amounts are TSD. */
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
  /** Every paid Give sale in the filter. */
  sales: number;
  resolved: number;
  waiting: number;
  review: number;
  /** Sale prices of every paid Give sale, per sale currency. */
  gross: Array<{ currency: string; sales: number; amount: number }>;
  /** TSD, over resolved sales only. */
  given: number;
  program: number;
  received: number;
  causes: GiveCauseTotal[];
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Read the database's totals defensively. */
export function parseGiveSummary(value: unknown): GiveSummary {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? (x as Array<Record<string, unknown>>) : []);
  return {
    sales: num(v.sales),
    resolved: num(v.resolved),
    waiting: num(v.waiting),
    review: num(v.review),
    gross: list(v.gross).map((g) => ({
      currency: String(g.currency ?? "USD"),
      sales: num(g.sales),
      amount: num(g.amount),
    })),
    given: num(v.given),
    program: num(v.program),
    received: num(v.received),
    causes: list(v.causes)
      .filter((c) => typeof c.address === "string")
      .map((c) => ({
        address: String(c.address),
        name: typeof c.name === "string" && c.name.trim() ? c.name : UNNAMED_CAUSE,
        city: typeof c.city === "string" && c.city.trim() ? c.city : null,
        sales: num(c.sales),
        amount: num(c.amount),
      })),
  };
}

export type GiveRange = "30d" | "90d" | "365d" | "all";
/**
 * Most sales one request returns. The read asks for one row more than this to
 * learn whether another page follows, and the database returns at most 1,000
 * rows per request, so this must stay below 1,000 or a long export would stop early.
 */
export const GIVE_PAGE_MAX = 500;

export const GIVE_RANGES: Array<{ key: GiveRange; label: string }> = [
  { key: "30d", label: "Last 30 days" },
  { key: "90d", label: "Last 90 days" },
  { key: "365d", label: "Last 12 months" },
  { key: "all", label: "All time" },
];

/** Start of the range as an ISO time, or null for all time. The range is by paid time. */
export function giveRangeStart(range: GiveRange, now = new Date()): string | null {
  const days = range === "30d" ? 30 : range === "90d" ? 90 : range === "365d" ? 365 : 0;
  return days ? new Date(now.getTime() - days * 86_400_000).toISOString() : null;
}
