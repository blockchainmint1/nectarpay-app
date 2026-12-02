/** Abuse budgets do not change the accepted amount or the checkout window. */
export const STICKER_START_LIMITS = { visitor: 10, code: 30, windowSeconds: 600 } as const;

export function stickerStartAllowed(count: number, limit: number): boolean {
  return Number.isInteger(count) && count > 0 && count <= limit;
}

export function directoryReviewState(row: { released_at: string | null; directory_opt_in: boolean; directory_approved_at: string | null }): string {
  if (row.released_at) return "Released";
  if (!row.directory_opt_in) return "Not requested";
  return row.directory_approved_at ? "Approved" : "Awaiting approval";
}