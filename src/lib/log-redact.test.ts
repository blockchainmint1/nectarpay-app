import { describe, expect, it } from "vitest";
import { logEmailDomain, logTail } from "./log-redact";

describe("log redaction", () => {
  it("keeps only the last four characters", () => {
    expect(logTail("TXC1qexampleaddress9f3k")).toBe("…9f3k");
    expect(logTail("203.0.113.42")).toBe("…3.42");
    expect(logTail("ab")).toBe("…ab");
  });
  it("never echoes a non-string", () => {
    expect(logTail(null)).toBe("?");
    expect(logTail({ address: "x" })).toBe("?");
    expect(logTail("")).toBe("?");
  });
  it("keeps only the email domain", () => {
    expect(logEmailDomain("bobby@example.com")).toBe("…@example.com");
    expect(logEmailDomain("not-an-email")).toBe("?");
  });
});
