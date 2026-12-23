// Guard: the platform fee wallet must never be a wallet a merchant already pays into.
//
// Why: subscription deposit addresses are derived from TXC_PLATFORM_XPUB with the same
// path merchants use, so a shared key hands out addresses that are also store receive
// addresses. A customer's payment to a store then also credits that customer's
// subscription balance, and the same money is counted twice.

/** Every chain_configs column that can hold the key a store pays into. */
export const PLATFORM_KEY_CLASH_COLUMNS = [
  "xpub",
  "xpub_or_address",
  "pending_xpub",
  "pending_xpub_or_address",
] as const;

/**
 * PostgREST `or` filter matching the platform key against each column a merchant key
 * can live in, including a key that is queued but not yet active.
 */
export function buildPlatformKeyClashFilter(xpub: string): string {
  return PLATFORM_KEY_CLASH_COLUMNS.map((column) => `${column}.eq.${xpub}`).join(",");
}

/** True when any merchant row holds the platform key. */
export function platformKeyClashes(rows: unknown[] | null | undefined): boolean {
  return Array.isArray(rows) && rows.length > 0;
}
