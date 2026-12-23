import { describe, expect, it } from "vitest";
import {
  PLATFORM_KEY_CLASH_COLUMNS,
  buildPlatformKeyClashFilter,
  platformKeyClashes,
} from "./platform-key-guard";

describe("platform fee key guard", () => {
  it("checks every column a merchant wallet key can live in", () => {
    expect(PLATFORM_KEY_CLASH_COLUMNS).toEqual([
      "xpub",
      "xpub_or_address",
      "pending_xpub",
      "pending_xpub_or_address",
    ]);
  });

  it("matches the platform key against each merchant column", () => {
    expect(buildPlatformKeyClashFilter("xpubTESTKEY")).toBe(
      "xpub.eq.xpubTESTKEY,xpub_or_address.eq.xpubTESTKEY,pending_xpub.eq.xpubTESTKEY,pending_xpub_or_address.eq.xpubTESTKEY",
    );
  });

  it("treats any matching merchant row as a collision", () => {
    expect(platformKeyClashes([{ id: "store-1" }])).toBe(true);
    expect(platformKeyClashes([])).toBe(false);
    expect(platformKeyClashes(null)).toBe(false);
    expect(platformKeyClashes(undefined)).toBe(false);
  });
});
