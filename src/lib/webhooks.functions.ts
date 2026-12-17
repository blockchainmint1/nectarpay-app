// Merchant-facing server functions to manage the outbound webhook config:
// view URL, set URL, rotate the signing secret (returned once).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertStoreSecretAccess } from "@/lib/store-secret-access.functions";
import { safePublicWebhookUrl } from "@/lib/safe-url";

function randomSecret(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[b % 62])
    .join("");
}

async function assertOwnsStore(supabase: any, storeId: string) {
  await assertStoreSecretAccess(supabase, storeId);
}

export const getWebhookConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ storeId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("stores")
      .select("id, webhook_url")
      .eq("id", data.storeId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Store not found or not yours.");
    // The callback address is visible only to people who can change it.
    await assertStoreSecretAccess(context.supabase, data.storeId);

    // The presence flag has to come through service role, since the column is
    // revoked from the authenticated role.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: secRow } = await supabaseAdmin
      .from("stores")
      .select("webhook_secret")
      .eq("id", data.storeId)
      .maybeSingle();
    return {
      webhook_url: row.webhook_url as string | null,
      has_secret: Boolean((secRow as { webhook_secret: string | null } | null)?.webhook_secret),
    };
  });

export const setWebhookUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        storeId: z.string().uuid(),
        url: z.string().trim().max(2000).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertOwnsStore(context.supabase, data.storeId);
    const trimmed = (data.url ?? "").trim();
    let cleanUrl: string | null = null;
    if (trimmed) {
      cleanUrl = safePublicWebhookUrl(trimmed);
      if (!cleanUrl) {
        throw new Error("Webhook URL must be a public http:// or https:// web address.");
      }
    }
    const { error } = await context.supabase
      .from("stores")
      .update({ webhook_url: cleanUrl })
      .eq("id", data.storeId);
    if (error) throw new Error(error.message);
    return { ok: true, webhook_url: cleanUrl };
  });

export const rotateWebhookSecret = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ storeId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertOwnsStore(context.supabase, data.storeId);
    const { data: mfaOk, error: mfaErr } = (await context.supabase.rpc("mfa_ok", {})) as {
      data: unknown;
      error: { message: string } | null;
    };
    if (mfaErr) throw new Error(mfaErr.message);
    if (!mfaOk) throw new Error("Complete two-step verification before rotating the webhook secret.");
    const secret = `whsec_${randomSecret(40)}`;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // RPC records the caller as the actor so the security alert names them.
    const { error } = await supabaseAdmin.rpc("rotate_store_webhook_secret", {
      _store_id: data.storeId,
      _secret: secret,
      _actor: context.userId,
    });
    if (error) throw new Error(error.message);
    // Returned ONCE — never stored anywhere we'd hand back to the client again.
    return { secret };
  });
