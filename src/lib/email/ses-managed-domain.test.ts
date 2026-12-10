import { describe, expect, it } from "vitest";
import { isManagedDomainMissing } from "./ses.server";

describe("isManagedDomainMissing", () => {
  it("treats a missing managed sender domain as no unsubscribe record", () => {
    expect(isManagedDomainMissing({ code: "domain_not_found", status: 404 })).toBe(true);
    expect(isManagedDomainMissing({ status: 404, message: 'Email API error: 404 {"type":"domain_not_found"}' })).toBe(true);
  });
  it("does not swallow other failures", () => {
    expect(isManagedDomainMissing({ code: "unauthorized", status: 401 })).toBe(false);
    expect(isManagedDomainMissing({ status: 500, message: "boom" })).toBe(false);
    expect(isManagedDomainMissing(null)).toBe(false);
  });
});
