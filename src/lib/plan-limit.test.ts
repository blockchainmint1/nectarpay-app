import { describe, expect, it } from "vitest";
import {
  MERCHANT_PLAN_PAUSED_MESSAGE,
  SHOPPER_PLAN_PAUSED_MESSAGE,
  isPlanLimitError,
  saleErrorMessage,
} from "./plan-limit";

describe("plan-limit refusals", () => {
  it("recognises the database refusal", () => {
    expect(isPlanLimitError({ code: "P0402", message: "x" })).toBe(true);
    expect(isPlanLimitError({ message: MERCHANT_PLAN_PAUSED_MESSAGE })).toBe(true);
    expect(isPlanLimitError({ code: "23505", message: "duplicate" })).toBe(false);
    expect(isPlanLimitError(null)).toBe(false);
  });
  it("tells the merchant to upgrade and tells the shopper nothing about plans", () => {
    expect(saleErrorMessage({ code: "P0402", message: "raw" }, "merchant", "f")).toBe(MERCHANT_PLAN_PAUSED_MESSAGE);
    const shopper = saleErrorMessage({ code: "P0402", message: "raw" }, "shopper", "f");
    expect(shopper).toBe(SHOPPER_PLAN_PAUSED_MESSAGE);
    expect(shopper).not.toMatch(/plan|billing|upgrade/i);
  });
  it("keeps other failures as they were", () => {
    expect(saleErrorMessage({ code: "23505", message: "duplicate" }, "merchant", "Insert failed.")).toBe("duplicate");
    expect(saleErrorMessage({ code: "23505", message: "duplicate" }, "shopper", "Could not start payment.")).toBe(
      "Could not start payment.",
    );
    expect(saleErrorMessage(null, "merchant", "Insert failed.")).toBe("Insert failed.");
  });
});
