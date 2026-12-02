import { beforeEach, describe, expect, it, vi } from "vitest";
import { STICKER_START_LIMITS, stickerStartAllowed } from "./sticker-start-policy";
import { createStickerPayment } from "./sticker-start.server";

const mocks = vi.hoisted(() => ({ rate: vi.fn(), txs: vi.fn(), rpc: vi.fn(), scan: vi.fn(), busy: false, busyError: false, idle: false }));
vi.mock("./watcher.functions", () => ({ scanBtcLikeInvoiceNow: mocks.scan }));
vi.mock("./public-rate.server", () => ({ bumpPublicRate: mocks.rate }));
vi.mock("./fast-enroll.server", () => ({ publicSticker: vi.fn(async () => ({ code: "AbC123" })) }));
vi.mock("./chains/btc-like.server", () => ({ getAddressTxs: mocks.txs }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
  rpc: mocks.rpc,
  from: (table: string) => {
    const chain = {
      select: () => chain, eq: () => chain, in: () => chain, gt: () => chain,
      single: async () => ({ data: { tsd_address: "T-test-address" }, error: null }),
      limit: async () => ({ data: table === "invoices" && mocks.busy ? [{ id: "busy", fiat_amount: 2, status: "pending", created_at: new Date(Date.now() - (mocks.idle ? 360000 : 0)).toISOString(), last_viewed_at: null, wallet_event_at: null, wallet_event: null, sticker_invoice_guards: [{ hold_released_at: null, excluded_txids: ["prior-transfer"] }] }] : [], error: mocks.busyError ? new Error("unavailable") : null }),
    };
    return chain;
  },
} }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.busy = false; mocks.busyError = false; mocks.idle = false;
  mocks.scan.mockResolvedValue(false);
  mocks.rate.mockResolvedValue(1);
  mocks.txs.mockResolvedValue([{ txid: "prior-transfer", status: { confirmed: true } }]);
  mocks.rpc.mockResolvedValue({ data: "invoice-id", error: null });
});

describe("sticker start safeguards", () => {
  it("allows ten visitor starts per ten minutes and refuses the eleventh", () => {
    expect(STICKER_START_LIMITS.windowSeconds).toBe(600);
    expect(STICKER_START_LIMITS.visitor).toBe(10);
    expect(stickerStartAllowed(10, STICKER_START_LIMITS.visitor)).toBe(true);
    expect(stickerStartAllowed(11, STICKER_START_LIMITS.visitor)).toBe(false);
  });
  it("allows thirty available starts per code and refuses the thirty-first", () => {
    expect(STICKER_START_LIMITS.code).toBe(30);
    expect(stickerStartAllowed(30, STICKER_START_LIMITS.code)).toBe(true);
    expect(stickerStartAllowed(31, STICKER_START_LIMITS.code)).toBe(false);
  });
  it("fails closed if the counter does not return a valid positive integer", () => {
    for (const value of [0, -1, 0.5, NaN, Infinity]) expect(stickerStartAllowed(value, 10)).toBe(false);
  });
  it("rejects a busy address before fetching blockchain history or spending the code budget", async () => {
    mocks.busy = true;
    await expect(createStickerPayment("AbC123", 0.01, "visitor")).rejects.toThrow("Another shopper");
    expect(mocks.txs).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.rate).toHaveBeenCalledTimes(1);
  });
  it("rejects an exhausted visitor budget without querying the blockchain", async () => {
    mocks.rate.mockResolvedValue(11);
    await expect(createStickerPayment("AbC123", 400, "visitor")).rejects.toThrow("Too many");
    expect(mocks.txs).not.toHaveBeenCalled();
  });
  it("fails closed if the busy lookup fails", async () => {
    mocks.busyError = true;
    await expect(createStickerPayment("AbC123", 400, "visitor")).rejects.toThrow("could not be checked");
    expect(mocks.txs).not.toHaveBeenCalled();
  });
  it("preserves the prior-transaction snapshot and atomic invoice creation", async () => {
    await expect(createStickerPayment("AbC123", 0.01, "visitor")).resolves.toEqual({ id: "invoice-id" });
    expect(mocks.rate).toHaveBeenNthCalledWith(2, "sticker_start_code", "AbC123", 600);
    expect(mocks.rpc).toHaveBeenCalledWith("create_sticker_invoice", { _code: "AbC123", _amount: 0.01, _excluded: ["prior-transfer"] });
  });
  it("keeps large whole-cent payments valid", async () => {
    await createStickerPayment("AbC123", 1000000, "visitor");
    expect(mocks.rpc).toHaveBeenCalledWith("create_sticker_invoice", expect.objectContaining({ _amount: 1000000 }));
  });
  it("releases an idle hold only after a final scan and atomic recheck, preserving the bill", async () => {
    mocks.busy = true; mocks.idle = true;
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "release_idle_sticker_hold" ? true : "invoice-id", error: null }));
    await expect(createStickerPayment("AbC123", 3, "visitor")).resolves.toEqual({ id: "invoice-id" });
    expect(mocks.scan).toHaveBeenCalledWith("busy");
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "release_idle_sticker_hold", { _invoice: "busy" });
  });
  it("never overlaps the same amount even for an abandoned hold", async () => {
    mocks.busy = true; mocks.idle = true;
    await expect(createStickerPayment("AbC123", 2, "visitor")).rejects.toThrow("Another shopper");
    expect(mocks.scan).not.toHaveBeenCalled();
  });
  it("keeps a hold when the final scan finds payment", async () => {
    mocks.busy = true; mocks.idle = true; mocks.scan.mockResolvedValue(true);
    await expect(createStickerPayment("AbC123", 3, "visitor")).rejects.toThrow("Another shopper");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not release a hold with an unseen mempool transaction", async () => {
    mocks.busy = true; mocks.idle = true; mocks.txs.mockResolvedValue([{ txid: "new-transfer", status: { confirmed: false } }]);
    await expect(createStickerPayment("AbC123", 3, "visitor")).rejects.toThrow("Another shopper");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([0, -1, 0.001, 1.234, NaN, Infinity])("refuses invalid amount %s before consuming resources", async (amount) => {
    await expect(createStickerPayment("AbC123", amount, "visitor")).rejects.toThrow("whole cents");
    expect(mocks.rate).not.toHaveBeenCalled();
    expect(mocks.txs).not.toHaveBeenCalled();
  });
});