// Decides what a server function does with the "is this account still open?"
// answer from the database (public.is_active_caller, run as the caller).

export type ActiveCallerVerdict = "active" | "closed" | "invalid-token" | "unavailable";

export function activeCallerVerdict(
  data: unknown,
  error: { code?: string | null; message?: string | null } | null,
  status: number,
): ActiveCallerVerdict {
  if (!error && data === true) return "active";
  if (!error && data === false) return "closed";
  // A bad, expired or signed-out token: the function's own sign-in check refuses it.
  if (status === 401 || status === 403) return "invalid-token";
  // Anything else is inconclusive, and inconclusive never means allowed.
  return "unavailable";
}

export const CLOSED_ACCOUNT_MESSAGE = "Unauthorized: this account is closed.";
export const ACCOUNT_CHECK_UNAVAILABLE_MESSAGE = "We couldn't confirm your account just now. Please try again.";

/**
 * Whether the closed-account check can run for this request. A signed-in
 * request on a server missing its database settings is refused, never waved
 * through: a skipped check must not look like a passed one.
 */
export function accountCheckPlan(
  token: string,
  url: string | undefined,
  key: string | undefined,
): "skip" | "check" | "misconfigured" {
  if (!token) return "skip";
  return url && key ? "check" : "misconfigured";
}
