import { createServerFn } from "@tanstack/react-start";
import { turnstileSiteKey } from "./turnstile";

// Public by design: TURNSTILE_API is the site key, confirmed by the owner.
// Never return TURNSTILE_SECRET; Cloud Auth's CAPTCHA setting owns verification.
export const getTurnstileSiteKey = createServerFn({ method: "GET" }).handler(() => ({
  siteKey: turnstileSiteKey(process.env["TURNSTILE_API"]),
}));
