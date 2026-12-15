// The database refuses a new sale with this code when the store owner's plan
// is used up or blocked (see the invoice triggers). App code never decides
// that itself; it only explains the refusal.

export const PLAN_LIMIT_CODE = "P0402";

export const MERCHANT_PLAN_PAUSED_MESSAGE =
  "This store has reached its NectarPay plan limit, so new sales are paused. The store owner can upgrade under Billing.";

export const SHOPPER_PLAN_PAUSED_MESSAGE =
  "This store can't take new payments right now. Please let the store know.";

export function isPlanLimitError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  return e.code === PLAN_LIMIT_CODE || (typeof e.message === "string" && e.message.includes("NectarPay plan limit"));
}

/** Message for a failed sale: the plan explanation when that is the cause, else the fallback. */
export function saleErrorMessage(
  error: { code?: string | null; message?: string | null } | null | undefined,
  audience: "merchant" | "shopper",
  fallback: string,
): string {
  if (isPlanLimitError(error)) return audience === "shopper" ? SHOPPER_PLAN_PAUSED_MESSAGE : MERCHANT_PLAN_PAUSED_MESSAGE;
  return audience === "shopper" ? fallback : (error?.message ?? fallback);
}
