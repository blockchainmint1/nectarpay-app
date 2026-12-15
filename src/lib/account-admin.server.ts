/**
 * Admin account deactivation ("soft delete").
 *
 * Goal: make the account look and behave as if it were deleted, and wipe the
 * personal info we could use to contact the person again — while keeping all
 * historical sales data (invoices, transactions, stores) intact for records.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const BAN_FOREVER = "876000h"; // ~100 years

export type DeactivationResult = {
  ok: true;
  user_id: string;
  stores_deactivated: number;
  terminals_revoked: number;
  api_keys_revoked: number;
  leads_scrubbed: number;
};

type StepError = { message: string } | null | undefined;

/** A step that must succeed: closure stops loudly so the admin sees it and can retry. */
function must(step: string, error: StepError) {
  if (!error) return;
  console.error(`[account-close] ${step} failed:`, error.message);
  throw new Error(`Account closure stopped: ${step} failed. Try again; repeating it is safe.`);
}

/** A clean-up step: failure is recorded but does not stop the closure. */
function logged(step: string, error: StepError) {
  if (error) console.error(`[account-close] ${step} failed (continuing):`, error.message);
}

export async function deactivateAccount(
  userId: string,
  reason: string | null,
  performedBy: string,
): Promise<DeactivationResult> {
  const now = new Date().toISOString();
  const { data: profile, error: profileReadErr } = await supabaseAdmin
    .from("profiles")
    .select("email")
    .eq("user_id", userId)
    .maybeSingle();
  logged("reading the profile", profileReadErr);
  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId);
  // On a retry the profile email is already wiped, so fall back to the sign-in address.
  const email = profile?.email ?? authUser?.user?.email ?? null;

  // 1. Access first. Each of these must succeed or the closure stops.
  const ban = await supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: BAN_FOREVER });
  must("blocking sign-in", ban.error);

  // Ends every sign-in session, so no refresh token can mint a new access token.
  const sessions = await supabaseAdmin.rpc("revoke_user_sessions", { _user_id: userId });
  must("ending sign-in sessions", sessions.error);

  // Wipes personal info and marks the account closed; database rules deny a closed account everywhere.
  const closed = await supabaseAdmin
    .from("profiles")
    .update({
      email: null,
      full_name: "[deleted account]",
      avatar_url: null,
      deactivated_at: now,
      deactivated_by: performedBy,
      deactivated_reason: reason,
    })
    .eq("user_id", userId);
  must("marking the account closed", closed.error);

  // Roles and store memberships are kept as evidence but marked revoked.
  const roles = await supabaseAdmin
    .from("user_roles")
    .update({ revoked_at: now, revoked_by: performedBy })
    .eq("user_id", userId)
    .is("revoked_at", null);
  must("revoking roles", roles.error);
  const memberships = await supabaseAdmin
    .from("store_members")
    .update({ revoked_at: now, revoked_by: performedBy })
    .eq("user_id", userId)
    .is("revoked_at", null);
  must("revoking store access", memberships.error);

  // 2. Take their stores / terminals / API keys offline. Sales rows untouched.
  const { data: stores, error: storesErr } = await supabaseAdmin
    .from("stores")
    .update({ deactivated_at: now })
    .eq("owner_id", userId)
    .select("id");
  logged("closing stores", storesErr);
  const storeIds = (stores ?? []).map((s) => s.id);

  let terminalsRevoked = 0;
  let keysRevoked = 0;
  if (storeIds.length) {
    const { data: terms, error: termsErr } = await supabaseAdmin
      .from("terminals")
      .update({ revoked_at: now })
      .in("store_id", storeIds)
      .is("revoked_at", null)
      .select("id");
    logged("revoking terminals", termsErr);
    terminalsRevoked = terms?.length ?? 0;

    const { data: keys, error: keysErr } = await supabaseAdmin
      .from("api_keys")
      .update({ revoked_at: now })
      .in("store_id", storeIds)
      .is("revoked_at", null)
      .select("id");
    logged("revoking API keys", keysErr);
    keysRevoked = keys?.length ?? 0;
  }

  // 3. Stop all future contact: suppress the address and kill notifications.
  if (email) {
    const { error } = await supabaseAdmin
      .from("suppressed_emails")
      .upsert(
        {
          email: email.toLowerCase(),
          reason: "unsubscribe",
          metadata: { source: "account_deactivated" },
        },
        { onConflict: "email" },
      );
    logged("suppressing email", error);
  }
  const { error: prefsErr } = await supabaseAdmin
    .from("notification_prefs")
    .update({
      email_enabled: false,
      telegram_enabled: false,
      email_address: null,
      telegram_chat_id: null,
      telegram_username: null,
    })
    .eq("user_id", userId);
  logged("turning off notifications", prefsErr);

  // 4. Scrub CRM leads tied to this address so reps stop chasing them.
  let leadsScrubbed = 0;
  if (email) {
    const { data: leads, error: leadsErr } = await supabaseAdmin
      .from("leads")
      .update({
        status: "closed_lost",
        name: "[deleted]",
        phone: null,
        telegram: null,
        message: null,
        admin_notes: "Account deactivated by admin — contact details removed.",
      })
      .ilike("email", email)
      .select("id");
    logged("scrubbing leads", leadsErr);
    leadsScrubbed = leads?.length ?? 0;
  }

  const { error: historyErr } = await supabaseAdmin.from("account_deactivations").insert({
    user_id: userId,
    action: "deactivate",
    reason,
    performed_by: performedBy,
  });
  logged("recording closure history", historyErr);

  return {
    ok: true,
    user_id: userId,
    stores_deactivated: storeIds.length,
    terminals_revoked: terminalsRevoked,
    api_keys_revoked: keysRevoked,
    leads_scrubbed: leadsScrubbed,
  };
}

/**
 * Reopens sign-in, the profile and the account's own stores. It never restores
 * revoked roles or store-team access: those stay revoked until someone grants
 * them again on purpose.
 */
export async function reactivateAccount(
  userId: string,
  reason: string | null,
  performedBy: string,
) {
  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId);
  const email = authUser?.user?.email ?? null;

  const unban = await supabaseAdmin.auth.admin.updateUserById(userId, { ban_duration: "none" });
  must("allowing sign-in", unban.error);

  const reopened = await supabaseAdmin
    .from("profiles")
    .update({
      email,
      full_name: authUser?.user?.user_metadata?.["full_name"] ?? null,
      deactivated_at: null,
      deactivated_by: null,
      deactivated_reason: null,
    })
    .eq("user_id", userId);
  must("reopening the profile", reopened.error);

  const { error: storesErr } = await supabaseAdmin
    .from("stores")
    .update({ deactivated_at: null })
    .eq("owner_id", userId);
  logged("reopening stores", storesErr);

  if (email) {
    const { error } = await supabaseAdmin.from("suppressed_emails").delete().ilike("email", email);
    logged("lifting email suppression", error);
  }

  const { error: historyErr } = await supabaseAdmin.from("account_deactivations").insert({
    user_id: userId,
    action: "reactivate",
    reason,
    performed_by: performedBy,
  });
  logged("recording reopening history", historyErr);

  return { ok: true as const, user_id: userId, email_restored: Boolean(email), access_restored: false as const };
}

export async function listAccountDeactivationHistory(userId: string) {
  const { data } = await supabaseAdmin
    .from("account_deactivations")
    .select("id, action, reason, performed_by, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  return data ?? [];
}

/**
 * Merchant self-service: close one store.
 * Takes the store offline (terminals, API keys, share links, chains) and
 * clears its public listing / receipt branding. Invoices and transactions
 * are left untouched for the records.
 */
export async function closeStoreForOwner(userId: string, storeId: string) {
  const { data: store } = await supabaseAdmin
    .from("stores")
    .select("id, owner_id, deactivated_at")
    .eq("id", storeId)
    .maybeSingle();
  if (!store || store.owner_id !== userId) throw new Error("Store not found.");
  if (store.deactivated_at) return { ok: true as const, store_id: storeId, already_closed: true };

  const now = new Date().toISOString();

  await supabaseAdmin
    .from("stores")
    .update({
      deactivated_at: now,
      listing_visibility: "hidden",
      webhook_url: null,
      business_address: null,
      business_lat: null,
      business_lng: null,
      business_description: null,
      business_logo_url: null,
      receipt_logo_url: null,
      receipt_address: null,
      receipt_footer: null,
      receipt_tax_id: null,
    })
    .eq("id", storeId);

  const [terms, keys] = await Promise.all([
    supabaseAdmin
      .from("terminals")
      .update({ revoked_at: now })
      .eq("store_id", storeId)
      .is("revoked_at", null)
      .select("id"),
    supabaseAdmin
      .from("api_keys")
      .update({ revoked_at: now })
      .eq("store_id", storeId)
      .is("revoked_at", null)
      .select("id"),
  ]);

  await supabaseAdmin.from("public_terminals").update({ active: false }).eq("store_id", storeId);
  await supabaseAdmin.from("chain_configs").update({ enabled: false }).eq("store_id", storeId);

  return {
    ok: true as const,
    store_id: storeId,
    already_closed: false,
    terminals_revoked: terms.data?.length ?? 0,
    api_keys_revoked: keys.data?.length ?? 0,
  };
}
