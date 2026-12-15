import { describe, expect, it } from "vitest";
import { inviteQuotaRefusal, inviteStoreListHtml } from "./store-invite-email";

describe("multi-store invitation email", () => {
  it("escapes store names in the list", () => {
    const html = inviteStoreListHtml(['<img src=x onerror="alert(1)">', "Tom & Jerry's"]);
    expect(html).toBe(
      "<li>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</li><li>Tom &amp; Jerry&#39;s</li>",
    );
    expect(html).not.toContain("<img");
  });
});

describe("invitation daily limit", () => {
  it("lets an allowed invitation through", () => {
    expect(inviteQuotaRefusal({ allowed: true, reason: "ok", cap: 20 })).toBeNull();
  });
  it("refuses at the per-person limit and says nothing changed", () => {
    const msg = inviteQuotaRefusal({ allowed: false, reason: "inviter", cap: 20 });
    expect(msg).toContain("20");
    expect(msg).toContain("Nothing was changed");
  });
  it("refuses at the per-store limit", () => {
    expect(inviteQuotaRefusal({ allowed: false, reason: "store", cap: 10 })).toContain("10");
  });
  it("refuses when the answer is missing or unclear", () => {
    expect(inviteQuotaRefusal(null)).not.toBeNull();
    expect(inviteQuotaRefusal({})).not.toBeNull();
    expect(inviteQuotaRefusal({ allowed: false, reason: "unavailable", cap: 0 })).not.toBeNull();
  });
});
