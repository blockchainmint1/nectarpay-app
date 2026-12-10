import { shouldAlertStaleGiveSync } from "./give-sync-health";

export async function checkGiveSyncHealth(): Promise<{ alerted: boolean }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("hme_give_sync")
    .select("last_synced_at, stale_alerted_at, last_rejected_at, last_rejected_status, rejected_count, last_error")
    .eq("id", 1)
    .maybeSingle();
  if (!data || !shouldAlertStaleGiveSync(data.last_synced_at, data.stale_alerted_at)) return { alerted: false };
  const now = new Date().toISOString();
  // Conditional claim so parallel cron ticks alert once.
  let claim = supabaseAdmin.from("hme_give_sync").update({ stale_alerted_at: now }).eq("id", 1);
  claim = data.stale_alerted_at ? claim.eq("stale_alerted_at", data.stale_alerted_at) : claim.is("stale_alerted_at", null);
  const { data: claimed } = await claim.select("id");
  if (!claimed?.length) return { alerted: false };
  await supabaseAdmin.from("security_events").insert({
    kind: "donation_feed_stale",
    detail: {
      last_synced_at: data.last_synced_at,
      last_rejected_at: data.last_rejected_at,
      last_rejected_status: data.last_rejected_status,
      rejected_count: data.rejected_count,
      last_error: data.last_error,
    },
  });
  return { alerted: true };
}
