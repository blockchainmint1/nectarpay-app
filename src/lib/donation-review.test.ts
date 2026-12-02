import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), admin: true, mfa: true }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
  return builder;
} }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
import { cancelDonationAddressChange, reviewDonationSnapshot } from "./donation-review.functions";
const execute = reviewDonationSnapshot as unknown as (input: { data: { id: string; approve: boolean }; context: { userId: string; supabase: { rpc: (name: string) => Promise<{ data: boolean; error: null }> } } }) => Promise<{ ok: boolean }>;
const review = () => execute({ data: { id: "review", approve: true }, context: { userId: "verified-admin", supabase: { rpc: async (name) => ({ data: name === "has_role" ? mocks.admin : mocks.mfa, error: null }) } } });
beforeEach(() => { vi.clearAllMocks(); mocks.admin = true; mocks.mfa = true; mocks.rpc.mockResolvedValue({ error: null }); });
describe("donation removal review authorization", () => {
  it("refuses non-admins without privileged writes", async () => { mocks.admin = false; await expect(review()).rejects.toBeInstanceOf(Response); expect(mocks.rpc).not.toHaveBeenCalled(); });
  it("requires completed two-step verification", async () => { mocks.mfa = false; await expect(review()).rejects.toThrow("two-step"); expect(mocks.rpc).not.toHaveBeenCalled(); });
  it("attributes approval to the verified caller", async () => { await expect(review()).resolves.toEqual({ ok: true }); expect(mocks.rpc).toHaveBeenCalledWith("review_donation_snapshot", { _id: "review", _approve: true, _actor: "verified-admin" }); });
  it("surfaces a superseded review refusal", async () => { mocks.rpc.mockResolvedValue({ error: { message: "Review has been superseded" } }); await expect(review()).rejects.toThrow("superseded"); });
  it("requires admin and two-step checks before cancelling a pending destination", async () => {
    const cancel = cancelDonationAddressChange as unknown as (input: { data: { address: string }; context: { userId: string; supabase: { rpc: (name: string) => Promise<{ data: boolean; error: null }> } } }) => Promise<{ ok: boolean }>;
    const input = { data: { address: "T-test-donation-address" }, context: { userId: "verified-admin", supabase: { rpc: async (name: string) => ({ data: name === "has_role" ? mocks.admin : mocks.mfa, error: null }) } } };
    mocks.admin = false;
    await expect(cancel(input)).rejects.toBeInstanceOf(Response);
    mocks.admin = true; mocks.mfa = false;
    await expect(cancel(input)).rejects.toThrow("two-step");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.mfa = true;
    await expect(cancel(input)).resolves.toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_donation_address_change", { _address: "T-test-donation-address", _actor: "verified-admin" });
  });
});