// Logs are a shared surface: never write a whole wallet address, card ID,
// IP address or email address to them. Keep just enough to match two lines.

/** "…a1b2" for any string; "?" for anything else. */
export function logTail(value: unknown, keep = 4): string {
  if (typeof value !== "string" || value.length === 0) return "?";
  return `…${value.slice(-keep)}`;
}

/** "…@example.com": the domain is enough to tell which mailbox provider failed. */
export function logEmailDomain(value: unknown): string {
  if (typeof value !== "string") return "?";
  const at = value.lastIndexOf("@");
  return at < 0 ? "?" : `…${value.slice(at)}`;
}
