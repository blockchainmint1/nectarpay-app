import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
const mock = vi.hoisted(() => ({ fetch: vi.fn(), consent: vi.fn(), receipt: vi.fn(), derive: vi.fn(), sendInvoice: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler }; return builder;
} }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: () => "US" }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: createClient("https://example.test", "publishable-test-key", { global: { fetch: mock.fetch } }) }));
vi.mock("./customer-consent.server", () => ({ recordCustomerConsent: mock.consent }));
vi.mock("./email/customer-receipt.server", () => ({ sendCustomerReceipt: mock.receipt }));
vi.mock("./invoice-derive.server", () => ({ deriveInvoiceAddress: mock.derive }));
// Visitor caps have their own test (public-start-limits.test.ts); here they must not count as writes.
vi.mock("./public-start-rate.server", () => ({ limitPublicStart: async () => undefined, publicVisitorSubject: () => "visitor" }));
import { createPublicTerminalInvoice } from "./public-terminal.functions";
import { saveCheckoutContact } from "./customers.functions";
import { runBasicKyc, startAdvancedKyc } from "./kyc.functions";
import { selectPublicInvoiceChain } from "./checkout.server";
vi.mock("./store-invoices.server", () => ({ sendInvoiceEmail: mock.sendInvoice }));
import { createStoreInvoice, resendStoreInvoice } from "./store-invoices.functions";
import { clearInvoiceChain } from "./checkout.functions";

type Call<T, R> = (input: { data: T }) => Promise<R>;
const charge = createPublicTerminalInvoice as unknown as Call<{ slug: string; amount: number }, { amount: number }>;
const contact = saveCheckoutContact as unknown as Call<{ invoiceId: string; email: string; marketing_opt_in: boolean }, { ok: boolean }>;
const basic = runBasicKyc as unknown as Call<{ invoiceId: string; email?: string }, { status: string }>;
const advanced = startAdvancedKyc as unknown as Call<{ invoiceId: string; returnUrl: string }, unknown>;
const clear = clearInvoiceChain as unknown as Call<{ id: string }, { ok: boolean }>;
const writes: Array<{ table: string; body: Record<string, unknown>; url: URL }> = [];
let terminalCustom = false, invoiceStatus = "pending", invoiceLevel = "basic", contactEmail: string | null = null, activityError = false, stale = false;
const expires = "2099-01-01T00:00:00Z";
function response(data: unknown, status = 200, headers: Record<string, string> = {}) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } }); }
beforeEach(() => {
  vi.clearAllMocks(); writes.length = 0; terminalCustom = false; invoiceStatus = "pending"; invoiceLevel = "basic"; contactEmail = null; activityError = false; stale = false;
  mock.receipt.mockResolvedValue({ sent: true }); mock.consent.mockResolvedValue(undefined);
  mock.derive.mockResolvedValue({ address: "merchant-wallet", cryptoAmount: 1, rate: 100, index: 1 });
  mock.fetch.mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input)), table = url.pathname.split("/").at(-1) ?? "";
    const method = init?.method ?? "GET";
    if (["POST", "PATCH"].includes(method)) {
      writes.push({ table, body: JSON.parse(String(init?.body)) as Record<string, unknown>, url });
      if (stale && method === "PATCH") return response([]);
      if (table === "kyc_verifications") return response(null, 201);
      return response([{ id: "sale" }], 201);
    }
    if (table === "public_terminals") return response({ id: "terminal", store_id: "merchant", active: true, min_amount: 1, max_amount: 1000, allow_custom_amount: terminalCustom, preset_amounts: [100], currency: "USD", is_donation: false, title: "Fixed price" });
    if (table === "stores") return response({ id: "merchant", fiat_currency: "USD", deactivated_at: null, kyc_level: invoiceLevel, kyc_threshold_usd: null, kyc_basic_checks: ["sanctions", "risk"], kyc_basic_require_email: true });
    if (table === "invoices") return response({ id: "sale", store_id: "merchant", status: invoiceStatus, expires_at: expires, customer_email: contactEmail, buyer_email: null, kyc_status: "pending", kyc_level_override: null, fiat_amount: 100, chain: "btc", token_symbol: null });
    if (table === "sticker_invoice_guards") return response(null);
    if (table === "transactions") return activityError ? response({ message: "Permission denied" }, 403) : new Response(null, { status: 200, headers: { "Content-Range": "*/0" } });
    throw new Error("Unexpected table " + table);
  });
});
describe("public handler enforcement", () => {
  it("refuses a nonpreset before inserting any invoice", async () => { await expect(charge({ data: { slug: "fixed", amount: 1 } })).rejects.toThrow("preset"); expect(writes).toHaveLength(0); });
  it("inserts the configured preset", async () => { await expect(charge({ data: { slug: "fixed", amount: 100 } })).resolves.toMatchObject({ amount: 100 }); expect(writes[0]?.body['fiat_amount']).toBe(100); });
  it("preserves custom amount terminals", async () => { terminalCustom = true; await expect(charge({ data: { slug: "custom", amount: 1 } })).resolves.toMatchObject({ amount: 1 }); });
  it("refuses first paid receipt claims without email or consent delivery", async () => { invoiceStatus = "confirmed"; await expect(contact({ data: { invoiceId: "sale", email: "other@example.com", marketing_opt_in: true } })).rejects.toThrow("before payment"); expect(writes).toHaveLength(0); expect(mock.receipt).not.toHaveBeenCalled(); expect(mock.consent).not.toHaveBeenCalled(); });
  it("still sends paid receipts to the existing address", async () => { invoiceStatus = "confirmed"; contactEmail = "buyer@example.com"; await expect(contact({ data: { invoiceId: "sale", email: contactEmail, marketing_opt_in: false } })).resolves.toEqual({ ok: true }); expect(mock.receipt).toHaveBeenCalledWith("sale"); expect(writes).toHaveLength(0); });
  it("refuses basic screening for advanced-required invoices", async () => { invoiceLevel = "advanced"; await expect(basic({ data: { invoiceId: "sale", email: "buyer@example.com" } })).rejects.toThrow("policy"); expect(writes).toHaveLength(0); });
  it("records missing wallet checks as pending, never verifies email or replaces receipt contact", async () => { await expect(basic({ data: { invoiceId: "sale", email: "buyer@example.com" } })).resolves.toMatchObject({ status: "pending" }); expect(writes[0]?.body['email_verified']).toBeNull(); expect(writes[1]?.body).toEqual({ kyc_status: "pending" }); expect(writes[1]?.url.searchParams.get("status")).toBe("eq.pending"); expect(writes[1]?.url.searchParams.get("kyc_status")).toBe("eq.pending"); });
  it("refuses advanced starts without any reads or writes", async () => { await expect(advanced({ data: { invoiceId: "sale", returnUrl: "https://example.test" } })).rejects.toThrow("not available"); expect(mock.fetch).not.toHaveBeenCalled(); });
  it("refuses stale screening writes", async () => { stale = true; await expect(basic({ data: { invoiceId: "sale" } })).rejects.toThrow("changed during verification"); });
  it.each(["select", "clear"])("fails closed on transaction lookup errors for %s", async action => { activityError = true; await expect(action === "select" ? selectPublicInvoiceChain({ id: "sale", option: "eth" }) : clear({ data: { id: "sale" } })).rejects.toThrow("Could not verify"); expect(writes).toHaveLength(0); expect(mock.derive).not.toHaveBeenCalled(); });
  it.each(["select", "clear"])("refuses a stale %s update", async action => { stale = true; await expect(action === "select" ? selectPublicInvoiceChain({ id: "sale", option: "eth" }) : clear({ data: { id: "sale" } })).rejects.toThrow("changed during selection"); expect(writes[0]?.url.searchParams.get("status")).toBe("eq.pending"); expect(writes[0]?.url.searchParams.get("chain")).toBe("eq.btc"); expect(writes[0]?.url.searchParams.get("token_symbol")).toBe("is.null"); });
  it("still selects a merchant-derived destination for unpaid guests", async () => { await expect(selectPublicInvoiceChain({ id: "sale", option: "eth" })).resolves.toEqual({ ok: true }); expect(writes[0]?.body['address']).toBe("merchant-wallet"); });
});

describe("merchant payment-email authority", () => {
  function context(level: number | null, error: unknown = null) {
    const invoice = { id: "sale", store_id: "merchant", status: "pending", expires_at: expires, fiat_amount: 100, fiat_currency: "USD", buyer_email: "buyer@example.com", stores: { name: "Merchant", owner_id: "owner" } };
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: invoice, error: null }) };
    return { supabase: { from: () => query, rpc: async () => ({ data: level, error }) } };
  }
  const resend = resendStoreInvoice as unknown as (input: { data: { invoice_id: string; to: string }; context: ReturnType<typeof context> }) => Promise<unknown>;
  const create = createStoreInvoice as unknown as (input: { data: { store_id: string; amount: number; send_email: boolean; buyer_email: string }; context: ReturnType<typeof context> }) => Promise<unknown>;
  it.each([0, 1, null])("refuses resend for access level %s before sending", async level => {
    await expect(resend({ data: { invoice_id: "sale", to: "other@example.com" }, context: context(level) })).rejects.toThrow("manager access"); expect(mock.sendInvoice).not.toHaveBeenCalled();
  });
  it("refuses resend when access check fails", async () => {
    await expect(resend({ data: { invoice_id: "sale", to: "other@example.com" }, context: context(3, new Error("unavailable")) })).rejects.toThrow("manager access"); expect(mock.sendInvoice).not.toHaveBeenCalled();
  });
  it("refuses viewer invoice creation before insertion or sending", async () => {
    await expect(create({ data: { store_id: "merchant", amount: 100, send_email: true, buyer_email: "buyer@example.com" }, context: context(1) })).rejects.toThrow("manager access"); expect(mock.sendInvoice).not.toHaveBeenCalled();
  });
  it.each([2, 3])("permits access level %s to reach the sender", async level => {
    mock.sendInvoice.mockResolvedValue({ ok: false, error: "Simulated delivery refusal" });
    await expect(resend({ data: { invoice_id: "sale", to: "buyer@example.com" }, context: context(level) })).rejects.toThrow("Simulated delivery refusal"); expect(mock.sendInvoice).toHaveBeenCalledWith("buyer@example.com", expect.objectContaining({ invoiceId: "sale", storeId: "merchant" }));
  });
});
