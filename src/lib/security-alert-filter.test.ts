import { describe, expect, it } from "vitest";
import { isDisabledAccountCleanup } from "./security-alert-filter";
const at = "2026-12-14T19:10:32Z";
const before = "2026-12-14T19:00:00Z";
const event = { kind: "webhook_changed", created_at: at, detail: { old_url: "https://example.invalid/hook", new_url: null, secret_changed: false } };
describe("disabled-account cleanup emails", () => {
  it("silences callback removal only when the store and owner were already disabled", () => {
    expect(isDisabledAccountCleanup(event, before, before)).toBe(true);
  });
  it("keeps warnings for active merchants and stores", () => {
    expect(isDisabledAccountCleanup(event, null, before)).toBe(false);
    expect(isDisabledAccountCleanup(event, before, null)).toBe(false);
  });
  it("keeps warnings for an added callback or secret change", () => {
    expect(isDisabledAccountCleanup({ ...event, detail: { ...event.detail, new_url: "https://example.invalid/new" } }, before, before)).toBe(false);
    expect(isDisabledAccountCleanup({ ...event, detail: { ...event.detail, secret_changed: true } }, before, before)).toBe(false);
  });
  it("keeps events that happened before deactivation", () => {
    expect(isDisabledAccountCleanup(event, "2026-12-14T20:00:00Z", before)).toBe(false);
    expect(isDisabledAccountCleanup(event, before, "2026-12-14T20:00:00Z")).toBe(false);
  });
  it("keeps every other security warning", () => {
    expect(isDisabledAccountCleanup({ ...event, kind: "payout_address_changed" }, before, before)).toBe(false);
    expect(isDisabledAccountCleanup({ ...event, detail: null }, before, before)).toBe(false);
  });
});