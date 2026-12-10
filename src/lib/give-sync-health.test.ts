import { describe, expect, it } from "vitest";
import { shouldAlertStaleGiveSync } from "./give-sync-health";

const now = new Date("2026-12-10T12:00:00Z");
describe("stale NectarGive list alert", () => {
  it("stays quiet within 24 hours of the last good list", () => {
    expect(shouldAlertStaleGiveSync("2026-12-09T13:00:00Z", null, now)).toBe(false);
  });
  it("alerts once no list has landed for 24 hours", () => {
    expect(shouldAlertStaleGiveSync("2026-12-09T11:59:00Z", null, now)).toBe(true);
  });
  it("does not repeat within a day of the last alert", () => {
    expect(shouldAlertStaleGiveSync("2026-12-01T00:00:00Z", "2026-12-10T01:00:00Z", now)).toBe(false);
  });
  it("repeats daily while the outage lasts", () => {
    expect(shouldAlertStaleGiveSync("2026-12-01T00:00:00Z", "2026-12-09T11:00:00Z", now)).toBe(true);
  });
  it("alerts again for a new outage after recovery", () => {
    expect(shouldAlertStaleGiveSync("2026-12-09T10:00:00Z", "2026-12-05T00:00:00Z", now)).toBe(true);
  });
});
