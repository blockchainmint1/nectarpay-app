import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin, requireFreshAdminCode } from "@/lib/admin-guard";
import { MEMBER_EMAIL_MAX_BYTES } from "@/lib/member-email";

// Bulk email to members. Every function is for platform admins signed in with
// two-step; starting a send to everyone also needs a just-entered authenticator
// code, because it puts whatever the file says in front of every member.

const idInput = z.object({ id: z.string().uuid() });

export const listMemberEmails = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { listBroadcasts } = await import("@/lib/member-email.server");
    return listBroadcasts();
  });

export const getMemberEmail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { getBroadcast } = await import("@/lib/member-email.server");
    return getBroadcast(data.id);
  });

export const createMemberEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        subject: z.string().min(1).max(300),
        html: z.string().min(1).max(MEMBER_EMAIL_MAX_BYTES),
        fileName: z.string().max(200).nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { createBroadcast } = await import("@/lib/member-email.server");
    return createBroadcast({ ...data, userId: context.userId });
  });

export const deleteMemberEmailDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { deleteDraft } = await import("@/lib/member-email.server");
    return deleteDraft(data.id);
  });

/** Sends one copy to the signed-in admin's own address. */
export const sendMemberEmailTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: me, error } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const to = me?.user?.email?.trim().toLowerCase();
    if (error || !to) throw new Error("Your account has no email address to send a test to.");
    const { sendTest } = await import("@/lib/member-email.server");
    return sendTest(data.id, to);
  });

/** Fixes the recipient list and opens the email for sending. Needs a just-entered authenticator code. */
export const startMemberEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    requireFreshAdminCode(context.claims);
    const { startBroadcast } = await import("@/lib/member-email.server");
    return startBroadcast(data.id, context.userId);
  });

/** Sends the next few addresses and reports what happened to each. */
export const sendMemberEmailBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { sendBatch } = await import("@/lib/member-email.server");
    return sendBatch(data.id);
  });

export const requeueInterruptedMemberEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { requeueInterrupted } = await import("@/lib/member-email.server");
    return requeueInterrupted(data.id);
  });

export const retryFailedMemberEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { retryFailed } = await import("@/lib/member-email.server");
    return retryFailed(data.id);
  });

export const listMemberEmailRecipients = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["queued", "sending", "sent", "failed"]).nullable(),
        search: z.string().max(100),
        page: z.number().int().min(0).max(100_000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { listRecipients } = await import("@/lib/member-email.server");
    return listRecipients(data.id, data);
  });

export const exportMemberEmailRecipients = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { recipientsCsv } = await import("@/lib/member-email.server");
    return { csv: await recipientsCsv(data.id) };
  });
