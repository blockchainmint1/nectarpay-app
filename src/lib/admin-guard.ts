// One gate for every platform-admin server function: the admin role AND a
// completed second sign-in step, both asked as the caller. The strict database
// check (admin_mfa_ok) refuses an admin who never set two-step up, unlike
// mfa_ok(), which lets such an account through.

export const ADMIN_SECOND_STEP_MESSAGE =
  "Admin actions need two-step sign-in. Turn it on under Account → Profile & security, then sign in again with your code.";

type RpcResult = { data: unknown; error: unknown };
export type AdminGuardDecision = "ok" | "forbidden" | "second-step";

/** Anything other than a clean `true` refuses. `secondStep` is null until the role is confirmed. */
export function adminGuardDecision(role: RpcResult, secondStep: RpcResult | null): AdminGuardDecision {
  if (role.error || role.data !== true) return "forbidden";
  if (!secondStep || secondStep.error || secondStep.data !== true) return "second-step";
  return "ok";
}

/** Strict second step only (the caller already proved who they are some other way). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function requireAdminSecondStep(supabase: any): Promise<void> {
  const step = (await supabase.rpc("admin_mfa_ok", {})) as RpcResult;
  if (step.error || step.data !== true) throw new Error(ADMIN_SECOND_STEP_MESSAGE);
}

/** Throws 403 unless the caller is an active admin, and an error unless their second step is done. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function requireAdmin(context: { supabase: any; userId: string }): Promise<void> {
  const role = (await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" })) as RpcResult;
  if (adminGuardDecision(role, null) === "forbidden") throw new Response("Forbidden", { status: 403 });
  const step = (await context.supabase.rpc("admin_mfa_ok", {})) as RpcResult;
  if (adminGuardDecision(role, step) !== "ok") throw new Error(ADMIN_SECOND_STEP_MESSAGE);
}

// ---- Fresh confirmation for account closure / reopening -------------------
// Being signed in with two-step is not enough to close or reopen someone's
// account: the admin must enter a new authenticator code at that moment. The
// sign-in token records when the last code was accepted (amr → totp), so the
// server can tell a just-entered code from one typed hours ago.

export const FRESH_CODE_WINDOW_SECONDS = 5 * 60;
const CLOCK_SKEW_SECONDS = 60;

export const FRESH_CODE_MESSAGE =
  "Confirm with a new 6-digit code from your authenticator app, then try again.";

/** Seconds since the caller last entered an authenticator code, or null when the token shows none. */
export function secondsSinceLastCode(claims: unknown, nowSeconds: number): number | null {
  if (!claims || typeof claims !== "object") return null;
  const amr = (claims as Record<string, unknown>)["amr"];
  if (!Array.isArray(amr)) return null;
  let latest: number | null = null;
  for (const entry of amr) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const ts = e["timestamp"];
    if (e["method"] !== "totp" || typeof ts !== "number" || !Number.isFinite(ts)) continue;
    if (latest === null || ts > latest) latest = ts;
  }
  return latest === null ? null : nowSeconds - latest;
}

/** True only when a code was accepted within the window (and not dated in the future). */
export function hasFreshCode(claims: unknown, nowSeconds: number): boolean {
  const age = secondsSinceLastCode(claims, nowSeconds);
  return age !== null && age >= -CLOCK_SKEW_SECONDS && age <= FRESH_CODE_WINDOW_SECONDS;
}

/** Throws unless the caller entered an authenticator code in the last few minutes. */
export function requireFreshAdminCode(claims: unknown): void {
  if (!hasFreshCode(claims, Math.floor(Date.now() / 1000))) throw new Error(FRESH_CODE_MESSAGE);
}
