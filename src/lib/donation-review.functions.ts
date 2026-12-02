import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const reviewDonationSnapshot = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), approve: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: admin, error: roleError } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (roleError || admin !== true) throw new Response("Forbidden", { status: 403 });
    const { data: mfa, error: mfaError } = await context.supabase.rpc("mfa_ok");
    if (mfaError || mfa !== true) throw new Error("Complete two-step verification before reviewing donation removals.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("review_donation_snapshot", { _id: data.id, _approve: data.approve, _actor: context.userId });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const cancelDonationAddressChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ address: z.string().min(25).max(90) }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: admin, error: roleError } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" });
    if (roleError || admin !== true) throw new Response("Forbidden", { status: 403 });
    const { data: mfa, error: mfaError } = await context.supabase.rpc("mfa_ok");
    if (mfaError || mfa !== true) throw new Error("Complete two-step verification before cancelling an address change.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("cancel_donation_address_change", { _address: data.address, _actor: context.userId });
    if (error) throw new Error(error.message);
    return { ok: true };
  });