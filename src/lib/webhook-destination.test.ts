import { afterEach, describe, expect, it, vi } from "vitest";
import { publicDnsAddress, validateWebhookDestination } from "./webhook-destination.server";
import { deliverWebhook } from "./webhooks.server";

afterEach(() => vi.unstubAllGlobals());
describe("outbound webhook destinations", () => {
  it("blocks private, reserved and IPv4-mapped private IPv6 answers", () => {
    for (const ip of ["10.0.0.5", "169.254.169.254", "127.0.0.1", "192.168.1.1", "::1", "::", "fc00::1", "fe80::1", "ff02::1", "::ffff:10.0.0.5", "2001:db8::1", "198.51.100.1", "203.0.113.1"]) expect(publicDnsAddress(ip), ip).toBe(false);
    expect(publicDnsAddress("1.1.1.1")).toBe(true);
    expect(publicDnsAddress("2606:4700:4700::1111")).toBe(true);
  });
  it("rejects a public hostname with any private DNS answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ Status: 0, Answer: [{ type: 1, data: "10.0.0.5" }] })));
    await expect(validateWebhookDestination("https://merchant.example/hook")).rejects.toThrow("non-public");
  });
  it("fails closed on DNS outages or empty answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ Status: 0, Answer: [] })));
    await expect(validateWebhookDestination("https://merchant.example/hook")).rejects.toThrow("unresolved");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unavailable", { status: 503 })));
    await expect(validateWebhookDestination("https://merchant.example/hook")).rejects.toThrow("unavailable");
    const redirectFetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }));
    vi.stubGlobal("fetch", redirectFetcher);
    await expect(validateWebhookDestination("https://merchant.example/hook")).rejects.toThrow("unavailable");
    expect(redirectFetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "manual" }));
  });
  it("does not follow redirects or forward a sale signature to a second destination", async () => {
    const fetcher = vi.fn(async (url: string | URL) => String(url).includes("dns-query")
      ? Response.json({ Status: 0, Answer: [{ type: 1, data: "1.1.1.1" }] })
      : new Response(null, { status: 302, headers: { location: "http://10.0.0.5/steal" } }));
    vi.stubGlobal("fetch", fetcher);
    const result = await deliverWebhook({ url: "https://merchant.example/hook", secret: "test-only-secret", event: { id: "event", type: "invoice.paid", created_at: "2026-12-02T00:00:00Z", data: { invoice_id: "sale", store_id: "store", status: "confirmed", chain: "txc", address: null, fiat_amount: 2, fiat_currency: "USD", paid_amount_usd: 2 } } });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(302);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenLastCalledWith("https://merchant.example/hook", expect.objectContaining({ redirect: "manual", method: "POST" }));
  });
});