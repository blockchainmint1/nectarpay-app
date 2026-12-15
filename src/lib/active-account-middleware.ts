// Runs before every server function. A signed-in caller whose account has been
// closed or banned is refused here, so functions that go on to use the
// privileged database client never act for a closed account, even while an
// old sign-in token is still inside its lifetime.
import { createMiddleware } from "@tanstack/react-start";

import {
  ACCOUNT_CHECK_UNAVAILABLE_MESSAGE,
  CLOSED_ACCOUNT_MESSAGE,
  accountCheckPlan,
  activeCallerVerdict,
} from "@/lib/active-account";

export const requireActiveAccount = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { getRequest } = await import("@tanstack/react-start/server");
  const header = getRequest()?.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  const plan = accountCheckPlan(token, url, key);
  if (plan === "misconfigured") {
    console.error("[active-account] SERVER MISCONFIGURED: database address or key missing; refusing signed-in request");
    throw new Error(ACCOUNT_CHECK_UNAVAILABLE_MESSAGE);
  }
  if (plan === "check" && url && key) {
    const { createClient } = await import("@supabase/supabase-js");
    const caller = createClient(url, key, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    });
    const { data, error, status } = await caller.rpc("is_active_caller");
    const verdict = activeCallerVerdict(data, error, status);
    if (verdict === "closed") throw new Error(CLOSED_ACCOUNT_MESSAGE);
    if (verdict === "unavailable") {
      console.error("[active-account] check inconclusive", status, error?.code, error?.message);
      throw new Error(ACCOUNT_CHECK_UNAVAILABLE_MESSAGE);
    }
  }
  return next();
});
