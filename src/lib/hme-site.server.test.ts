import { afterEach, expect, test, vi } from "vitest";
import { hmeSiteCode } from "./hme-site.server";

afterEach(() => vi.unstubAllEnvs());

test("uses the configured Honest Money site code", () => {
  vi.stubEnv("HME_SITE_CODE", "configured-site");
  expect(hmeSiteCode()).toBe("configured-site");
});

test("falls back to nectarpay when the site code is blank", () => {
  vi.stubEnv("HME_SITE_CODE", "  ");
  expect(hmeSiteCode()).toBe("nectarpay");
});
