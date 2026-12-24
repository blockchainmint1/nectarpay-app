// Calls the real GET handler of /api/public/v1/egiving/causes with the
// database call stubbed, to prove which server setting signs the list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signerAddress, signerKey } from "@/lib/egiving-causes";
import { verifyTxcSignature } from "@/lib/wallet-signature.server";
import { Route } from "./egiving.causes";

const ROWS = [
  {
    code: "CCV",
    name: "Christ Church of the Valley",
    city: "Peoria, AZ",
    blurb: null,
    address: "Tst3dVnJbFrnx5ChmK6qj9F3M8YNsHWR44",
    featured: true,
  },
];

type Handler = (ctx: { request: Request }) => Promise<Response>;
const get = () =>
  (Route.options as unknown as { server: { handlers: { GET: Handler } } }).server.handlers.GET({
    request: new Request("https://app.nectar-pay.com/api/public/v1/egiving/causes"),
  });

describe("GET /api/public/v1/egiving/causes: which setting signs the list", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://db.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "anon-test-key");
    vi.stubEnv("GIVE_LIST_KEY", "");
    vi.stubEnv("EGIVING_LIST_SIGNING_KEY", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(ROWS), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("answers 503 and never touches the database when neither name is set", async () => {
    const res = await get();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: { code: "unavailable", message: "Signing not configured" },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("signs with GIVE_LIST_KEY, and the signature verifies", async () => {
    vi.stubEnv("GIVE_LIST_KEY", "new-secret");
    const res = await get();
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.signer).toBe(signerAddress(signerKey("new-secret")));
    expect(
      verifyTxcSignature({
        address: list.signer,
        message: list.signed_payload,
        signature: list.signature,
      }),
    ).toBe(true);
    expect(JSON.parse(list.signed_payload).causes).toHaveLength(1);
  });

  it("still signs with the older name alone, with the same address as before the rename", async () => {
    vi.stubEnv("EGIVING_LIST_SIGNING_KEY", "old-secret");
    const list = await (await get()).json();
    expect(list.signer).toBe(signerAddress(signerKey("old-secret")));
  });

  it("uses GIVE_LIST_KEY when both names are set", async () => {
    vi.stubEnv("GIVE_LIST_KEY", "new-secret");
    vi.stubEnv("EGIVING_LIST_SIGNING_KEY", "old-secret");
    const list = await (await get()).json();
    expect(list.signer).toBe(signerAddress(signerKey("new-secret")));
    expect(list.signer).not.toBe(signerAddress(signerKey("old-secret")));
  });

  it("never puts either secret in the reply", async () => {
    vi.stubEnv("GIVE_LIST_KEY", "new-secret");
    vi.stubEnv("EGIVING_LIST_SIGNING_KEY", "old-secret");
    const text = await (await get()).text();
    expect(text).not.toContain("new-secret");
    expect(text).not.toContain("old-secret");
  });
});
