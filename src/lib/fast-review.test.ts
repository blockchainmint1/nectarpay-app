import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), admin: true, mfa: true }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
  return builder;
} }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("./fast-consent.server", () => ({ fastSignatureDataUrl: vi.fn(), removeFastSignature: vi.fn(), storeFastSignature: vi.fn() }));
vi.mock("./fast-welcome.server", () => ({ starterManagerId: () => "starter-manager" }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
import { reviewFastEnrollment } from "./fast-enroll.functions";

const execute = reviewFastEnrollment as unknown as (input: {
  data: { id: string; action: "release" | "approve_directory" };
  context: { userId: string; supabase: { rpc: (name: string) => Promise<{ data: boolean; error: null }> } };
}) => Promise<{ ok: boolean }>;

function review(action: "release" | "approve_directory") {
  return execute({ data: { id: "enrollment", action }, context: {
    userId: "verified-admin",
    supabase: { rpc: async (name) => ({ data: name === "has_role" ? mocks.admin : mocks.mfa, error: null }) },
  } });
}

beforeEach(() => { vi.clearAllMocks(); mocks.admin = true; mocks.mfa = true; mocks.rpc.mockResolvedValue({ error: null }); });

describe("Fast Start review authorization", () => {
  it.each(["release", "approve_directory"] as const)("refuses %s from a non-admin", async (action) => {
    mocks.admin = false;
    await expect(review(action)).rejects.toBeInstanceOf(Response);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["release", "approve_directory"] as const)("requires completed MFA for %s", async (action) => {
    mocks.mfa = false;
    await expect(review(action)).rejects.toThrow("two-step");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each(["release", "approve_directory"] as const)("attributes %s to the verified caller, not the merchant contact", async (action) => {
    await expect(review(action)).resolves.toEqual({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledWith("review_fast_enrollment", { _id: "enrollment", _action: action, _actor: "verified-admin", _manager: "starter-manager" });
  });
  it("surfaces the atomic refusal instead of claiming a used store was released", async () => {
    mocks.rpc.mockResolvedValue({ error: { message: "This store has sales" } });
    await expect(review("release")).rejects.toThrow("store has sales");
  });
});