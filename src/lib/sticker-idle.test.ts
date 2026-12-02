import { describe, expect, it } from "vitest";
import { stickerHoldIdle } from "./sticker-start-policy";
const now = Date.parse("2026-12-02T20:10:00Z");
const row = { status: "pending", created_at: "2026-12-02T20:05:00Z", last_viewed_at: null, wallet_event_at: null, wallet_event: null };
describe("abandoned sticker holds", () => {
  it("requires a full five minutes of inactivity", () => { expect(stickerHoldIdle(row, now - 1)).toBe(false); expect(stickerHoldIdle(row, now)).toBe(true); });
  it("does not release a recently viewed checkout", () => { expect(stickerHoldIdle({ ...row, last_viewed_at: "2026-12-02T20:09:00Z" }, now)).toBe(false); });
  it("does not release any wallet-progress or detected payment", () => { expect(stickerHoldIdle({ ...row, wallet_event: "paying" }, now)).toBe(false); expect(stickerHoldIdle({ ...row, status: "detected" }, now)).toBe(false); });
});