import { describe, expect, it } from "vitest";
import {
  isWalletLoginEmail,
  signInCodeAllowed,
  signInRedirect,
  SIGN_IN_CODE_MAX_PER_ADDRESS,
  SIGN_IN_CODE_MAX_PER_RECIPIENT,
} from "./sign-in-code";

describe("emailed sign-in code rules", () => {
  it("only links back to NectarPay's own addresses", () => {
    expect(signInRedirect("https://app.nectar-pay.com", "/dashboard")).toBe("https://app.nectar-pay.com/dashboard");
    expect(signInRedirect("https://evil.example", "/dashboard")).toBeNull();
    expect(signInRedirect("https://app.nectar-pay.com.evil.example", "/")).toBeNull();
    expect(signInRedirect("http://app.nectar-pay.com", "/")).toBeNull();
  });

  it("refuses paths that leave the site", () => {
    for (const path of ["//evil.example", "/\\evil.example", "https://evil.example", "dashboard", "/a\nb", "/a b", ""]) {
      expect(signInRedirect("https://app.nectar-pay.com", path)).toBeNull();
    }
  });

  it("allows localhost only when explicitly permitted", () => {
    expect(signInRedirect("http://localhost:8080", "/start")).toBeNull();
    expect(signInRedirect("http://localhost:8080", "/start", true)).toBe("http://localhost:8080/start");
  });

  it("never emails a code to a wallet-login placeholder address", () => {
    expect(isWalletLoginEmail("tabc@wallet.payhme.local")).toBe(true);
    expect(isWalletLoginEmail("X@PAYHME.LOCAL")).toBe(true);
    expect(isWalletLoginEmail("merchant@gmail.com")).toBe(false);
    expect(isWalletLoginEmail("merchant@notpayhme.local")).toBe(false);
  });

  it("caps codes at 3 per recipient and 10 per visitor address in 10 minutes", () => {
    expect(SIGN_IN_CODE_MAX_PER_RECIPIENT).toBe(3);
    expect(SIGN_IN_CODE_MAX_PER_ADDRESS).toBe(10);
    expect(signInCodeAllowed(3, 10)).toBe(true);
    expect(signInCodeAllowed(4, 1)).toBe(false);
    expect(signInCodeAllowed(1, 11)).toBe(false);
  });

  it("does not treat an unknown visitor address as one shared visitor", () => {
    expect(signInCodeAllowed(1, null)).toBe(true);
    expect(signInCodeAllowed(4, null)).toBe(false);
  });
});
