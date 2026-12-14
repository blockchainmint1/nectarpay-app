import { describe, expect, it } from "vitest";
import { describeSecurityEvent, ownerShouldHear } from "./security-events";

describe("invoice email cap alert", () => {
  it("goes to admins only, never the (possibly abusive) store owner", () => {
    expect(ownerShouldHear("invoice_email_cap_reached")).toBe(false);
  });
  it("names the cap that was hit", () => {
    const m = describeSecurityEvent(
      { kind: "invoice_email_cap_reached", detail: { cap: 10 }, created_at: "2026-12-14T19:00:00Z" },
      { storeName: "New Shop" },
    );
    expect(m.lines.join(" ")).toContain("10 invoice emails per day");
  });
});
