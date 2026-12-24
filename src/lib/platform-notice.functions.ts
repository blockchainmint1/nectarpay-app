import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";
import {
  PLATFORM_MOVE_REPLY_TO,
  PLATFORM_MOVE_SUBJECT,
  renderPlatformMoveNoticeHtml,
} from "@/lib/email/platform-move-notice";

/** What the admin page shows: the email itself and how far the send has got. */
export const getPlatformNotice = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { platformNoticeStatus } = await import("@/lib/platform-notice.server");
    const status = await platformNoticeStatus();
    return {
      subject: PLATFORM_MOVE_SUBJECT,
      replyTo: PLATFORM_MOVE_REPLY_TO,
      html: renderPlatformMoveNoticeHtml(),
      ...status,
    };
  });

/** Sends one copy to the signed-in admin's own address. */
export const sendPlatformNoticeTestToMe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const email = data?.user?.email;
    if (error || !email) throw new Error("Your account has no email address to send a test to.");
    const { sendPlatformNoticeTest } = await import("@/lib/platform-notice.server");
    if (!(await sendPlatformNoticeTest(email)))
      throw new Error("The test email could not be sent. Check the email settings and try again.");
    return { to: email };
  });

/** Sends the next small batch. The page calls it until nobody is left. */
export const sendPlatformNoticeNextBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { sendPlatformNoticeBatch } = await import("@/lib/platform-notice.server");
    return sendPlatformNoticeBatch();
  });
