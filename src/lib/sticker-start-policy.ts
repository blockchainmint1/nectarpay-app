/** Abuse budgets do not change the accepted amount or the checkout window. */
export const STICKER_START_LIMITS = { visitor: 10, code: 30, windowSeconds: 600 } as const;

export const STICKER_IDLE_HOLD_MS = 5 * 60_000;
export function stickerHoldIdle(row: { status: string; created_at: string; last_viewed_at: string | null; wallet_event_at: string | null; wallet_event: string | null }, now = Date.now()): boolean {
  if (row.status !== "pending" || row.wallet_event) return false;
  const latest = Math.max(...[row.created_at, row.last_viewed_at, row.wallet_event_at].filter((value): value is string => value !== null).map(Date.parse));
  return Number.isFinite(latest) && now - latest >= STICKER_IDLE_HOLD_MS;
}

export function stickerStartAllowed(count: number, limit: number): boolean {
  return Number.isInteger(count) && count > 0 && count <= limit;
}

export function directoryReviewState(row: { released_at: string | null; directory_opt_in: boolean; directory_approved_at: string | null }): string {
  if (row.released_at) return "Released";
  if (!row.directory_opt_in) return "Not requested";
  return row.directory_approved_at ? "Approved" : "Awaiting approval";
}