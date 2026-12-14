import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendInvoiceEmail, type InvoiceEmailArgs } from "./store-invoices.server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), insert: vi.fn(), enqueue: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.rpc, from: () => ({ insert: mocks.insert }) },
}));
vi.mock("@/lib/email/enqueue.server", () => ({ enqueueAppEmail: mocks.enqueue }));

const args: InvoiceEmailArgs = {
  invoiceId: "invoice-test", storeId: "store-test", storeName: "Test Store",
  amount: 10, currency: "USD", expiresAt: "2026-12-15T00:00:00Z",
};
const allowance = { allowed: true, cap: 50, first_refusal: false, first_warning: false, recipient_limited: false };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: [allowance], error: null });
  mocks.insert.mockResolvedValue({ error: null });
  mocks.enqueue.mockResolvedValue({ ok: true });
});

describe("invoice email sending safeguards", () => {
  it("checks the actual recipient and store before allowing a send", async () => {
    expect(await sendInvoiceEmail("customer@example.invalid", args)).toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("invoice_email_recipient_quota_hit", {
      _store_id: "store-test", _recipient: "customer@example.invalid",
    });
    expect(mocks.enqueue).toHaveBeenCalledOnce();
  });
  it("does not send a fourth email to one recipient", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...allowance, allowed: false, recipient_limited: true }], error: null });
    const result = await sendInvoiceEmail("customer@example.invalid", args);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("three invoice emails");
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("warns admins halfway through while still allowing that email", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...allowance, first_warning: true }], error: null });
    expect((await sendInvoiceEmail("customer@example.invalid", args)).ok).toBe(true);
    expect(mocks.insert).toHaveBeenCalledWith({ kind: "invoice_email_cap_warning", store_id: "store-test", detail: { cap: 50 } });
    expect(mocks.enqueue).toHaveBeenCalledOnce();
  });
  it("does not repeat warnings when the quota claim says already warned", async () => {
    await sendInvoiceEmail("customer@example.invalid", args);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("blocks the daily cap and records its first refusal", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ ...allowance, allowed: false, cap: 10, first_refusal: true }], error: null });
    const result = await sendInvoiceEmail("customer@example.invalid", args);
    expect(result.error).toContain("10 invoice emails today");
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.insert).toHaveBeenCalledWith({ kind: "invoice_email_cap_reached", store_id: "store-test", detail: { cap: 10 } });
  });
  it("fails closed when the quota service fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Unavailable" } });
    expect((await sendInvoiceEmail("customer@example.invalid", args)).ok).toBe(false);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});