/** Client-side readiness only. Cloud Auth must enforce CAPTCHA to prevent direct API bypass. */
export function requireTurnstileToken(token: string): string {
  const value = token.trim();
  if (!value || value.length > 2048) throw new Error("Complete the robot check before requesting your email code.");
  return value;
}

/** Only the explicitly designated public widget key may leave the server. */
export function turnstileSiteKey(value: string | undefined): string {
  const key = value?.trim() ?? "";
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(key)) throw new Error("Robot check is unavailable. Please try another sign-in method.");
  return key;
}
