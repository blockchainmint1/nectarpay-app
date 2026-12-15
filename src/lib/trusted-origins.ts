// The only web addresses a terminal may pair with or download the app from.
// Exact origins: HTTPS, default port, no sign-in details, no path.

export const CANONICAL_APP_ORIGIN = "https://app.nectar-pay.com";

export const TRUSTED_APP_ORIGINS: readonly string[] = [
  CANONICAL_APP_ORIGIN,
  "https://nectarpay-app.lovable.app",
  "https://id-preview--faa7c23e-4f75-4eed-8c8c-23234e4242f7.lovable.app",
];

/**
 * Returns the normalized origin when `input` is exactly a trusted app origin
 * (or exactly the page's own origin, when given); otherwise null.
 */
export function trustedAppOrigin(input: string | null | undefined, selfOrigin?: string | null): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw || raw.length > 200) return null;
  if (selfOrigin && raw.replace(/\/$/, "") === selfOrigin) return selfOrigin;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return null;
  return TRUSTED_APP_ORIGINS.includes(u.origin) ? u.origin : null;
}
