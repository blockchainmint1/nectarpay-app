import * as React from "react";
import { render } from "@react-email/render";
import { MagicLinkEmail } from "@/lib/email-templates/magic-link";
import { sendSesEmail, SesSendError } from "@/lib/email/ses.server";
import { bumpPublicRate } from "@/lib/public-rate.server";
import { logEmailDomain } from "@/lib/log-redact";
import {
  SIGN_IN_CODE_WINDOW_SECONDS,
  signInCodeAllowed,
  type SignInCodeResult,
} from "@/lib/sign-in-code";

const SITE_NAME = "NectarPay";
const SUBJECT = "Your NectarPay sign-in code";

/**
 * Mints a one-time sign-in code with the admin API (which sends nothing) and
 * emails it through SES. The code and link are never logged, stored or returned.
 */
export async function sendSignInCode(opts: { email: string; redirectTo: string; ip: string | null }): Promise<SignInCodeResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const email = opts.email;

  // Count before anything is minted or sent; a counter that cannot be read refuses.
  let recipientCount: number;
  let addressCount: number | null = null;
  try {
    recipientCount = await bumpPublicRate("signin-code-to", email, SIGN_IN_CODE_WINDOW_SECONDS);
    if (opts.ip) addressCount = await bumpPublicRate("signin-code-ip", opts.ip, SIGN_IN_CODE_WINDOW_SECONDS);
    else console.error("[sign-in-code] visitor address missing; per-address limit not applied");
  } catch {
    console.error("[sign-in-code] limit could not be read; refusing");
    return { ok: false, error: "SEND_FAILED" };
  }
  if (!signInCodeAllowed(recipientCount, addressCount)) return { ok: false, error: "RATE_LIMITED" };

  // For an address with no account this creates an unconfirmed one, exactly as the
  // emailed-code request did; the database sign-up screen still applies.
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: { redirectTo: opts.redirectTo },
  });
  const token = data?.properties?.email_otp;
  const link = data?.properties?.action_link;
  if (error || !token || !link) {
    const reason = error?.message ?? "no code returned";
    console.warn("[sign-in-code] code not issued", { domain: logEmailDomain(email), reason: reason.slice(0, 120) });
    return { ok: false, error: /database error|not allowed/i.test(reason) ? "BLOCKED" : "SEND_FAILED" };
  }

  // A closed account gets no email; the answer matches a normal send so it reveals nothing.
  const bannedUntil = (data.user as { banned_until?: string | null } | null)?.banned_until;
  if (bannedUntil && new Date(bannedUntil).getTime() > Date.now()) return { ok: true };

  const element = React.createElement(MagicLinkEmail, { siteName: SITE_NAME, confirmationUrl: link, token });
  const html = await render(element);
  const text = await render(element, { plainText: true });

  const log = async (status: "sent" | "failed", errorMessage?: string) => {
    const { error: logError } = await supabaseAdmin.from("email_send_log").insert({
      message_id: crypto.randomUUID(),
      template_name: "sign_in_code",
      recipient_email: email,
      status,
      ...(errorMessage ? { error_message: errorMessage.slice(0, 500) } : {}),
    });
    if (logError) console.error("[sign-in-code] send log insert failed", logError.code);
  };

  try {
    await sendSesEmail({ to: email, subject: SUBJECT, html, text });
  } catch (err) {
    const suppressed = err instanceof SesSendError && err.code === "recipient_suppressed";
    const message = err instanceof Error ? err.message : "send failed";
    console.error("[sign-in-code] send failed", { domain: logEmailDomain(email), message: message.slice(0, 200) });
    await log("failed", message);
    return { ok: false, error: suppressed ? "UNDELIVERABLE" : "SEND_FAILED" };
  }
  await log("sent");
  return { ok: true };
}
