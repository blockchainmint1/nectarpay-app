import { describe, expect, it } from "vitest";
import { CANONICAL_APP_ORIGIN, trustedAppOrigin } from "./trusted-origins";

describe("trusted app origins", () => {
  it("accepts the three approved addresses", () => {
    expect(trustedAppOrigin("https://app.nectar-pay.com")).toBe(CANONICAL_APP_ORIGIN);
    expect(trustedAppOrigin("https://app.nectar-pay.com/")).toBe(CANONICAL_APP_ORIGIN);
    expect(trustedAppOrigin("https://nectarpay-app.lovable.app")).toBe("https://nectarpay-app.lovable.app");
    expect(trustedAppOrigin("https://id-preview--faa7c23e-4f75-4eed-8c8c-23234e4242f7.lovable.app")).toBe(
      "https://id-preview--faa7c23e-4f75-4eed-8c8c-23234e4242f7.lovable.app",
    );
  });

  it("refuses anything else", () => {
    for (const bad of [
      "http://app.nectar-pay.com",
      "https://app.nectar-pay.com:8443",
      "https://user:pw@app.nectar-pay.com",
      "https://app.nectar-pay.com/steal",
      "https://app.nectar-pay.com/?x=1",
      "https://app.nectar-pay.com.evil.example",
      "https://evil.example",
      "https://other.lovable.app",
      "//app.nectar-pay.com",
      "app.nectar-pay.com",
      "javascript:alert(1)",
      "",
      null,
      undefined,
    ]) {
      expect(trustedAppOrigin(bad)).toBeNull();
    }
  });

  it("allows the page's own origin only on an exact match", () => {
    expect(trustedAppOrigin("http://localhost:8080", "http://localhost:8080")).toBe("http://localhost:8080");
    expect(trustedAppOrigin("http://localhost:8080/", "http://localhost:8080")).toBe("http://localhost:8080");
    expect(trustedAppOrigin("http://localhost:8081", "http://localhost:8080")).toBeNull();
    expect(trustedAppOrigin("http://localhost:8080.evil.example", "http://localhost:8080")).toBeNull();
  });
});
