import { checkStickerStartRate } from "./sticker-start-rate.server";
import { stickerHoldIdle } from "./sticker-start-policy";
import { isPlanLimitError, SHOPPER_PLAN_PAUSED_MESSAGE } from "@/lib/plan-limit";

/** Shared start path for browser checkout and authenticated wallet partners. */
export async function createStickerPayment(code: string, amount: number, subject: string) {
  if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) / 100 !== amount) throw new Error("Amount must be a positive amount in whole cents.");
  await checkStickerStartRate(subject);
  const { publicSticker } = await import("./fast-enroll.server");
  const merchant = await publicSticker(code);
  if (!merchant) throw new Error("This merchant is not yet accepting sticker payments.");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: enrollment, error: lookupError } = await supabaseAdmin.from("fast_enrollments").select("tsd_address").eq("coin_id", code).eq("status", "activated").single();
  if (lookupError || !enrollment) throw new Error("Merchant unavailable.");
  const { data: busy, error: busyError } = await supabaseAdmin.from("invoices")
    .select("id, status, fiat_amount, created_at, last_viewed_at, wallet_event_at, wallet_event, sticker_invoice_guards!inner(invoice_id, hold_released_at, excluded_txids)")
    .eq("address", enrollment.tsd_address).in("status", ["pending", "detected", "underpaid"])
    .gt("expires_at", new Date().toISOString()).limit(100);
  if (busyError) throw new Error("Payment availability could not be checked. Please try again.");
  const unavailable = () => new Error("Another shopper is paying. Please try again shortly.");
  // Same-amount bills must never overlap, even after a hold is released.
  if (busy?.some((row) => Number(row.fiat_amount) === amount || !stickerHoldIdle(row))) throw unavailable();
  await checkStickerStartRate(subject, code);
  const { getAddressTxs } = await import("./chains/btc-like.server");
  const { TXC_NETWORK } = await import("./chains/networks");
  const txs = await getAddressTxs(TXC_NETWORK, enrollment.tsd_address);
  for (const row of busy ?? []) {
    const guard = Array.isArray(row.sticker_invoice_guards) ? row.sticker_invoice_guards[0] : row.sticker_invoice_guards;
    if (!guard) throw unavailable();
    if (guard.hold_released_at) continue;
    // An unseen mempool transfer might be this shopper's payment: retain its hold.
    if (txs.some((tx) => !tx.status.confirmed && !guard.excluded_txids.includes(tx.txid))) throw unavailable();
    const { scanBtcLikeInvoiceNow } = await import("./watcher.functions");
    if (await scanBtcLikeInvoiceNow(row.id)) throw unavailable();
    const { data: released, error: releaseError } = await supabaseAdmin.rpc("release_idle_sticker_hold", { _invoice: row.id });
    if (releaseError || released !== true) throw unavailable();
  }
  const { data: id, error } = await supabaseAdmin.rpc("create_sticker_invoice", { _code: code, _amount: amount, _excluded: txs.map((t) => t.txid) });
  if (error || !id) throw new Error(isPlanLimitError(error) ? SHOPPER_PLAN_PAUSED_MESSAGE : (error?.message ?? "Could not start payment."));
  return { id };
}