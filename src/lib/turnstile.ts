/** Client-side readiness only. The server re-checks the token (src/lib/turnstile.server.ts) before any code is emailed. */
export function requireTurnstileToken(token: string): string {
  const value = token.trim();
  if (!value || value.length > 2048) throw new Error("Complete the robot check before requesting your email code.");
  return value;
}

/** Cloudflare's turnstile.ready() requires a classic, non-async loader. */
export function configureTurnstileScript(script: {
  src: string;
  async: boolean;
  defer: boolean;
  dataset: { nectarTurnstile?: string };
}): void {
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  // Dynamic scripts default to async, so this must be explicitly false.
  script.async = false;
  script.defer = false;
  script.dataset["nectarTurnstile"] = "true";
}

/** Only the explicitly designated public widget key may leave the server. */
export function turnstileSiteKey(value: string | undefined): string {
  const key = value?.trim() ?? "";
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(key)) throw new Error("Robot check is unavailable. Please try another sign-in method.");
  return key;
}
