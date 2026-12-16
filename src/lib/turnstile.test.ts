import { describe, expect, it } from "vitest";
import { configureTurnstileScript, requireTurnstileToken, turnstileSiteKey } from "./turnstile";

describe("Turnstile email-code readiness", () => {
  it("refuses a missing or expired token", () => {
    expect(() => requireTurnstileToken("")).toThrow("Complete the robot check");
    expect(() => requireTurnstileToken("  ")).toThrow();
  });
  it("passes the completed token to Cloud Auth unchanged", () => {
    expect(requireTurnstileToken("test-completed-token")).toBe("test-completed-token");
  });
  it("rejects oversized tokens", () => {
    expect(() => requireTurnstileToken("a".repeat(2049))).toThrow();
  });
  it("fails closed when the designated site key is missing", () => {
    expect(() => turnstileSiteKey(undefined)).toThrow("unavailable");
  });
  it("accepts only the designated public key's expected characters", () => {
    expect(turnstileSiteKey("0x4-example-site-key")).toBe("0x4-example-site-key");
    expect(() => turnstileSiteKey("<script>bad-key</script>")).toThrow();
  });
  it("loads the script without async or defer so turnstile.ready works", () => {
    const script: Parameters<typeof configureTurnstileScript>[0] = {
      src: "", async: true, defer: true, dataset: {},
    };
    configureTurnstileScript(script);
    expect(script.src).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    expect(script.async).toBe(false);
    expect(script.defer).toBe(false);
    expect(script.dataset["nectarTurnstile"]).toBe("true");
  });
});
