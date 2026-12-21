/** Checks a robot-check token with Cloudflare. Fails closed: no secret, no token or no answer all refuse. */
export async function verifyTurnstileToken(token: string, ip: string | null): Promise<boolean> {
  const secret = process.env["TURNSTILE_SECRET"];
  if (!secret) {
    console.error("[turnstile] secret is not configured; refusing");
    return false;
  }
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const result = (await response.json()) as { success?: boolean; "error-codes"?: string[] };
    if (result.success !== true) console.warn("[turnstile] refused", JSON.stringify(result["error-codes"] ?? []));
    return result.success === true;
  } catch {
    console.warn("[turnstile] verification unavailable");
    return false;
  }
}
