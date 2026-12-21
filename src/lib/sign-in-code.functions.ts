import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isWalletLoginEmail, signInRedirect, type SignInCodeResult } from "@/lib/sign-in-code";

const input = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  origin: z.string().max(200),
  path: z.string().max(1000),
  captcha: z.string().min(1).max(2048),
});

/**
 * Public by design (it is the sign-in screen): emails a one-time code through SES
 * after a server-checked robot check and per-recipient and per-visitor limits.
 * Returns only a status; the code itself only ever travels by email.
 */
export const emailSignInCode = createServerFn({ method: "POST" })
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data }): Promise<SignInCodeResult> => {
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const { clientIpFromHeaders } = await import("@/lib/fast-enroll");
    const { verifyTurnstileToken } = await import("@/lib/turnstile.server");
    const { sendSignInCode } = await import("@/lib/sign-in-code.server");

    if (isWalletLoginEmail(data.email)) return { ok: false, error: "BAD_REQUEST" };
    const redirectTo = signInRedirect(data.origin, data.path, process.env["NODE_ENV"] !== "production");
    if (!redirectTo) return { ok: false, error: "BAD_REQUEST" };

    const ip = clientIpFromHeaders((name) => getRequestHeader(name) ?? null);
    if (!(await verifyTurnstileToken(data.captcha, ip))) return { ok: false, error: "ROBOT_CHECK" };

    return sendSignInCode({ email: data.email, redirectTo, ip });
  });
