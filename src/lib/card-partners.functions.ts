import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Admin-only: store a partner's shared signing key. Only an 8-char fingerprint is ever readable afterwards. */
export const setCardPartnerSecret = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), secret: z.string().min(24).max(256) }).parse(d))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const { data: mfaOk, error: mfaErr } = (await context.supabase.rpc("mfa_ok", {})) as {
      data: unknown;
      error: { message: string } | null;
    };
    if (mfaErr) throw new Error(mfaErr.message);
    if (!mfaOk) throw new Error("Complete two-step verification before changing a partner key.");
    const { createHash } = await import("crypto");
    const secret = data.secret.trim();
    const fingerprint = createHash("sha256").update(secret).digest("hex").slice(0, 8);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("set_card_partner_secret", {
      _partner_id: data.id,
      _secret: secret,
      _fingerprint: fingerprint,
      _actor: context.userId,
    });
    if (error) throw new Error("Could not save the key.");
    return { fingerprint, length: secret.length };
  });
