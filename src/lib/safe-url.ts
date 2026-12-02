// Only ordinary web links may be used for shopper redirects. Anything else
// (javascript:, data:, vbscript:, file:, blob:, …) runs code or opens local
// content on OUR origin, where a signed-in merchant's session lives.

/** Returns a normalised http(s) URL, or null when the value isn't one. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

export function isSafeHttpUrl(value: string | null | undefined): boolean {
  return safeHttpUrl(value) !== null;
}

const PRIVATE_HOST_SUFFIX = /(?:^|\.)(?:localhost|local|internal|localdomain|home\.arpa)$/i;

function isPrivateOrReservedIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]), d = Number(m[4]);
  if ([a, b, c, d].some((n) => n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/**
 * Validates a merchant webhook callback URL: must be http(s) on a public
 * hostname (no credentials, no localhost, no private/loopback/link-local/
 * metadata IPs, no IPv6 literals, no single-label internal hostnames).
 */
export function safePublicWebhookUrl(value: string | null | undefined): string | null {
  const normalized = safeHttpUrl(value);
  if (!normalized) return null;
  const parsed = new URL(normalized);
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) return null;
  if (host.startsWith("[") || host.includes(":")) return null;
  if (PRIVATE_HOST_SUFFIX.test(host)) return null;
  // Reject raw IPv4 literals in private/reserved ranges and obfuscated numeric hosts.
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return null;
  if (isPrivateOrReservedIpv4(host)) return null;
  return parsed.toString();
}

export function isPublicWebhookUrl(value: string | null | undefined): boolean {
  return safePublicWebhookUrl(value) !== null;
}
