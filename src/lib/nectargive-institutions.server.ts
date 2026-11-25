import { verifyStickerSignature } from "./sticker-partner";
import {
  InstitutionsSnapshotSchema,
  NECTARGIVE_PARTNER_ID,
  planInstitutionSync,
} from "./nectargive-institutions";

const MAX_BODY_BYTES = 512 * 1024;

export async function handleInstitutionsSnapshot(request: Request): Promise<Response> {
  const json = (body: unknown, status: number) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

  // Reject missing/mismatched partner headers BEFORE reading the request body.
  const partnerId = request.headers.get("x-hme-partner")?.trim() ?? "";
  const timestamp = request.headers.get("x-hme-timestamp")?.trim() ?? "";
  const signature = request.headers.get("x-hme-signature")?.trim().toLowerCase() ?? "";

  if (
    partnerId !== NECTARGIVE_PARTNER_ID ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^[0-9a-f]{64}$/.test(signature)
  ) {
    return json({ error: "Unauthorized." }, 401);
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: partner, error: partnerError } = await supabaseAdmin
    .from("card_partners")
    .select("id, secret, active")
    .eq("id", NECTARGIVE_PARTNER_ID)
    .maybeSingle();

  if (partnerError) return json({ error: "Partner authentication unavailable." }, 503);
  if (!partner || !partner.active || !partner.secret) {
    return json({ error: "Unauthorized." }, 401);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "Snapshot payload too large." }, 413);
  }

  if (!verifyStickerSignature(partner.secret, raw, timestamp, signature)) {
    return json({ error: "Unauthorized." }, 401);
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

  const snapshot = parsed.data;
  const { data: existing, error: existingErr } = await supabaseAdmin
    .from("egiving_recipients")
    .select("address, kind, slug, active");

  if (existingErr) {
    await supabaseAdmin
      .from("hme_give_sync")
      .update({ last_attempt_at: now, last_error: existingErr.message })
      .eq("id", 1);
    return json({ error: "Failed to load current institutions." }, 500);
  }

  const { deactivateAddresses, upsertRows } = planInstitutionSync(snapshot, existing ?? [], now);

  // Deactivate removed or rotated addresses first so the partial unique active-slug index never conflicts.
  if (deactivateAddresses.length > 0) {
    const { error: deactErr } = await supabaseAdmin
      .from("egiving_recipients")
      .update({ active: false, synced_at: now })
      .eq("kind", "church")
      .in("address", deactivateAddresses);
    if (deactErr) {
      await supabaseAdmin
        .from("hme_give_sync")
        .update({ last_attempt_at: now, last_error: deactErr.message })
        .eq("id", 1);
      return json({ error: "Failed to update retired institutions." }, 500);
    }
  }

  if (upsertRows.length > 0) {
    const { error: upsertErr } = await supabaseAdmin
      .from("egiving_recipients")
      .upsert(upsertRows, { onConflict: "address" });
    if (upsertErr) {
      await supabaseAdmin
        .from("hme_give_sync")
        .update({ last_attempt_at: now, last_error: upsertErr.message })
        .eq("id", 1);
      return json({ error: "Failed to save institutions." }, 500);
    }
  }

  const activeCount = snapshot.institutions.filter((i) => i.active).length;
  await supabaseAdmin
    .from("hme_give_sync")
    .update({
      last_issued_at: new Date(Date.parse(snapshot.sent_at)).toISOString(),
      last_synced_at: now,
      last_attempt_at: now,
      last_error: null,
      recipient_count: activeCount,
      backup: parsedJson as never,
    })
    .eq("id", 1);

  return json({ ok: true, count: snapshot.institutions.length }, 200);
}