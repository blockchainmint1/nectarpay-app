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
