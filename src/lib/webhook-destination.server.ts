import ipaddr from "ipaddr.js";
import { safePublicWebhookUrl } from "./safe-url";

/** Only ordinary globally routable addresses; mapped IPv4 is checked as IPv4. */
export function publicDnsAddress(value: string): boolean {
  try { return ipaddr.process(value).range() === "unicast"; } catch { return false; }
}

/** Workerd-safe DNS preflight. Do not cache: validate again for every attempt.
 * This is a preflight, not transport-level DNS pinning; see auditor handoff.
 */
export async function validateWebhookDestination(url: string): Promise<void> {
  const normalized = safePublicWebhookUrl(url);
  if (!normalized) throw new Error("Blocked non-public callback link.");
  const host = new URL(normalized).hostname.replace(/\.$/, "");
  if (ipaddr.isValid(host)) {
    if (!publicDnsAddress(host)) throw new Error("Blocked non-public callback address.");
    return;
  }
  const results = await Promise.all(["A", "AAAA"].map(async (type) => {
    const endpoint = new URL("https://cloudflare-dns.com/dns-query");
    endpoint.searchParams.set("name", host);
    endpoint.searchParams.set("type", type);
    const response = await fetch(endpoint, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000), redirect: "manual" });
    if (!response.ok) throw new Error("Callback DNS lookup unavailable.");
    const data = await response.json() as { Status?: number; Answer?: Array<{ type: number; data: string }> };
    if (data.Status !== 0) throw new Error("Callback DNS lookup failed.");
    return (data.Answer ?? []).filter((record) => record.type === 1 || record.type === 28).map((record) => record.data);
  }));
  const addresses = results.flat();
  if (!addresses.length || addresses.some((address) => !publicDnsAddress(address))) throw new Error("Blocked unresolved or non-public callback address.");
}