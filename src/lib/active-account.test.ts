import { describe, expect, it } from "vitest";
import { activeCallerVerdict } from "./active-account";

describe("closed-account check for server functions", () => {
  it("allows only an explicit yes", () => {
    expect(activeCallerVerdict(true, null, 200)).toBe("active");
  });
  it("refuses a closed or banned account", () => {
    expect(activeCallerVerdict(false, null, 200)).toBe("closed");
  });
  it("leaves bad tokens to the normal sign-in check", () => {
    expect(activeCallerVerdict(null, { code: "PGRST301", message: "JWT expired" }, 401)).toBe("invalid-token");
    expect(activeCallerVerdict(null, { code: "42501", message: "permission denied" }, 403)).toBe("invalid-token");
  });
  it("never treats an inconclusive answer as allowed", () => {
    expect(activeCallerVerdict(null, { message: "timeout" }, 500)).toBe("unavailable");
    expect(activeCallerVerdict(null, null, 200)).toBe("unavailable");
    expect(activeCallerVerdict("true", null, 200)).toBe("unavailable");
    expect(activeCallerVerdict(true, { message: "weird" }, 200)).toBe("unavailable");
  });
});
