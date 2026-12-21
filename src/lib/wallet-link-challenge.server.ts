// Shared email step-up check for anything that replaces a store's payout keys.
import { createHash, timingSafeEqual } from "crypto";

export const WALLET_LINK_ACTION = "wallet_link";
const MAX_ATTEMPTS = 5;

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Verify + burn the latest emailed code for this user/store. Throws on failure. */
export async function consumeWalletLinkChallenge(userId: string, storeId: string, code: string | undefined) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: challenge } = await supabaseAdmin
    .from("sensitive_action_codes")
    .select("id, code_hash, expires_at, attempts, consumed_at")
    .eq("user_id", userId)
    .eq("store_id", storeId)
    .eq("action", WALLET_LINK_ACTION)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!challenge) throw new Error("Request a new email confirmation code.");
  if (new Date(challenge.expires_at).getTime() < Date.now()) throw new Error("That code expired — request a new one.");
  if (challenge.attempts >= MAX_ATTEMPTS) {
    await supabaseAdmin.from("sensitive_action_codes").update({ consumed_at: new Date().toISOString() }).eq("id", challenge.id);
    throw new Error("Too many wrong codes — request a new one.");
  }
  const a = Buffer.from(challenge.code_hash);
  const b = Buffer.from(sha256(code ?? ""));
  const matches = Boolean(code) && a.length === b.length && timingSafeEqual(a, b);
  if (!matches) {
    // Count the wrong guess only if nobody else counted one meanwhile; guesses
    // sent at the same moment cannot share a slot, so five stays five.
    const attempts = challenge.attempts + 1;
    const { data: counted } = await supabaseAdmin
      .from("sensitive_action_codes")
      .update({ attempts })
      .eq("id", challenge.id)
      .eq("attempts", challenge.attempts)
      .is("consumed_at", null)
      .select("id");
    if (!counted?.length) throw new Error("Please try that code again.");
    if (attempts >= MAX_ATTEMPTS) {
      // Someone guessed wrong 5 times on a wallet-key change: tell the admins.
      await supabaseAdmin.from("security_events").insert({
        kind: "code_lockout",
        store_id: storeId,
        actor_id: userId,
        detail: { action: WALLET_LINK_ACTION },
      });
    }
    throw new Error("Incorrect code.");
  }
  // Conditional burn: a parallel request using the same code loses.
  const { data: burned } = await supabaseAdmin
    .from("sensitive_action_codes")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", challenge.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();
  if (!burned) throw new Error("That code was already used — request a new one.");
}
