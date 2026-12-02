import { describe, expect, it } from "vitest";
import { isPublicWebhookUrl, isSafeHttpUrl, safeHttpUrl, safePublicWebhookUrl } from "./safe-url";

describe("shopper redirect links", () => {
  it("allows normal web links", () => {
    expect(safeHttpUrl("https://store.example.com/thanks")).toBe("https://store.example.com/thanks");
    expect(isSafeHttpUrl("http://shop.test/ok?x=1")).toBe(true);
  });

  it("refuses script and local-content links", () => {
    for (const bad of [
      "javascript:alert(1)",
      " JavaScript:window.__canary='x'",
      "java\tscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "blob:https://app.nectar-pay.com/x",
      "//evil.example.com",
      "",
      null,
    ]) {
      expect(safeHttpUrl(bad as string | null)).toBeNull();
    }
  });
});

describe("store webhook callback links", () => {
  it("allows normal public merchant webhook URLs", () => {
    expect(safePublicWebhookUrl("https://mine.honest.money/api/public/nectarpay/webhook")).toBe(
      "https://mine.honest.money/api/public/nectarpay/webhook",
    );
    expect(isPublicWebhookUrl("https://seeds.honest.money/api/public/nectarpay/webhook")).toBe(true);
  });

  it("blocks localhost, cloud metadata, private IP ranges, IPv6, and embedded credentials", () => {
    for (const bad of [
      "http://127.0.0.1/",
      "http://127.0.0.1:8080/hook",
      "http://localhost/hook",
      "https://sub.localhost/hook",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/hook",
      "http://172.16.0.1/hook",
      "http://192.168.1.10/hook",
      "http://100.64.0.1/hook",
      "http://0.0.0.0/hook",
      "http://[::1]/hook",
      "http://metadata.internal/hook",
      "http://printer.local/hook",
      "http://intranet/hook",
      "https://user:pass@example.com/hook",
      "http://2130706433/hook",
    ]) {
      expect(safePublicWebhookUrl(bad), bad).toBeNull();
    }
  });
});
