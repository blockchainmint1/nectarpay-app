import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PUBLIC_START_LIMITS, publicStartAllowed } from "./public-start-limits";

const read = (path: string) => readFileSync(path, "utf8");

describe("public start limits", () => {
  it("allows the limit and refuses one more", () => {
    for (const key of Object.keys(PUBLIC_START_LIMITS) as (keyof typeof PUBLIC_START_LIMITS)[]) {
      const max = PUBLIC_START_LIMITS[key].max;
      expect(publicStartAllowed(key, max)).toBe(true);
      expect(publicStartAllowed(key, max + 1)).toBe(false);
    }
  });

  it("is checked before any row is written or any outside call is made", () => {
    const cases: Array<[string, string, string]> = [
      ["src/lib/public-terminal.functions.ts", '"terminalVisitor"', '.from("invoices")'],
      ["src/lib/kit-checkout.functions.ts", '"kitVisitor"', '.from("invoices")'],
      [
        "src/lib/merchant-alerts.functions.ts",
        '"merchantAlertVisitor"',
        '.from("merchant_alerts")',
      ],
      ["src/lib/tangem-pay.functions.ts", '"tangemVisitor"', "buildUsdcTransferTx({"],
      ["src/lib/kyc.functions.ts", '"kycInvoice"', "public.chainalysis.com"],
      [
        "src/routes/api/public/v1/wallet-link/sales.ts",
        '"walletLinkVisitor"',
        "verifyTxcSignature({",
      ],
      [
        "src/routes/api/public/v1/wallet-link/status.ts",
        '"walletLinkVisitor"',
        "verifyTxcSignature({",
      ],
    ];
    for (const [file, marker, work] of cases) {
      const src = read(file);
      expect(src.indexOf(marker), `${file} has no limit`).toBeGreaterThan(-1);
      expect(src.indexOf(marker), `${file} limits too late`).toBeLessThan(src.indexOf(work));
    }
  });

  it("only moves an open sale to detected after a tap-to-pay broadcast", () => {
    const src = read("src/lib/tangem-pay.functions.ts");
    const i = src.indexOf('.update({ status: "detected" })');
    expect(i).toBeGreaterThan(-1);
    expect(src.slice(i, i + 160)).toContain('.eq("status", "pending")');
  });
});
