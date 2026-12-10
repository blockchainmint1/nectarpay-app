import { verifyStickerSignature } from "./sticker-partner";
import {
  InstitutionsSnapshotSchema,
  NECTARGIVE_CARD_DOMAIN,
  selectNectarGivePartner,
} from "./nectargive-institutions";

const MAX_BODY_BYTES = 512 * 1024;

export async function handleInstitutionsSnapshot(request: Request): Promise<Response> {
  const json = (body: unknown, status: number) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  // Refusals happen before the snapshot RPC, so record them (status + claimed
  // partner id only, never the signature) to keep a broken feed visible.
  const reject = async (body: unknown, status: number) => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.rpc("record_give_sync_rejection", { _status: status, _partner: partnerId });
    } catch (e) {
      console.error("[give-sync] could not record rejection", (e as Error).message);
    }
    return json(body, status);
  };

  // Reject missing/mismatched partner headers BEFORE reading the request body.
  const partnerId = request.headers.get("x-hme-partner")?.trim() ?? "";
  const timestamp = request.headers.get("x-hme-timestamp")?.trim() ?? "";
  const signature = request.headers.get("x-hme-signature")?.trim().toLowerCase() ?? "";

  if (
    !partnerId ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return reject({ error: "Unauthorized." }, 401);
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: partners, error: partnerError } = await supabaseAdmin
    .from("card_partners")
    .select("id, secret, active, card_domains")
    .eq("active", true)
    .contains("card_domains", [NECTARGIVE_CARD_DOMAIN]);

  if (partnerError) return reject({ error: "Partner authentication unavailable." }, 503);
  const partner = selectNectarGivePartner(partnerId, partners ?? []);
  if (!partner) {
    return reject({ error: "Unauthorized." }, 401);
  }
  // Institution updates use their own key, separate from the wallet's card/sticker key.
  const updateKey = process.env["GIVE_RECIPIENT_UPDATE_KEY"];
  if (!updateKey) return reject({ error: "Partner authentication unavailable." }, 503);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return reject({ error: "Snapshot payload too large." }, 413);
  }

  if (!verifyStickerSignature(updateKey, raw, timestamp, signature)) {
    return reject({ error: "Unauthorized." }, 401);
  }

  const now = new Date().toISOString();
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    await supabaseAdmin
      .from("hme_give_sync")
      .update({ last_attempt_at: now, last_error: "Invalid JSON payload." })
      .eq("id", 1);
    return json({ error: "Invalid JSON payload." }, 400);
  }

  const parsed = InstitutionsSnapshotSchema.safeParse(parsedJson);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    await supabaseAdmin
      .from("hme_give_sync")
      .update({ last_attempt_at: now, last_error: detail.slice(0, 500) })
      .eq("id", 1);
    return json({ error: detail }, 400);
  }

  // Serialize replay checks, holds, removals, alerts and sync status in one transaction.
  const { data: result, error } = await supabaseAdmin.rpc("apply_nectargive_snapshot", {
    _snapshot: parsed.data as unknown as never,
    _approved: false,
  });
  if (error) return json({ error: "Donation snapshot could not be applied safely." }, 503);
  const body = result as { ok: boolean; status?: number; error?: string } | null;
  if (!body) return json({ error: "Donation sync unavailable." }, 503);
  return json(body, body.status ?? 200);
}
