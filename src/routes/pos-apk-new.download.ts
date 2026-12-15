// /pos-apk-new/download — streams the NectarPOS test APK from CDN storage.
// Sets the proper Android package content type and attachment filename so
// the terminal's browser saves it as an installable .apk.

import { createFileRoute } from "@tanstack/react-router";
import apkAsset from "@/assets/nectar-pos.apk.asset.json";
import { CANONICAL_APP_ORIGIN, TRUSTED_APP_ORIGINS } from "@/lib/trusted-origins";

const APK_FILENAME = "nectar-pos-0.1.202610271433.apk";

export const Route = createFileRoute("/pos-apk-new/download")({
  server: {
    handlers: {
      GET: async () => {
        // Always fetched from NectarPay's own address, never from the address the
        // request claims to be for; a redirect is followed only to another NectarPay address.
        let target = new URL(apkAsset.url, CANONICAL_APP_ORIGIN);
        let upstream: Response | null = null;
        for (let hop = 0; hop < 3; hop++) {
          const res = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
          if (res.status < 300 || res.status >= 400) {
            upstream = res;
            break;
          }
          const location = res.headers.get("location");
          const next = location ? new URL(location, target) : null;
          if (!next || next.protocol !== "https:" || !TRUSTED_APP_ORIGINS.includes(next.origin)) break;
          target = next;
        }
        if (!upstream || !upstream.ok || !upstream.body) {
          return new Response("Download unavailable, try again", { status: 502 });
        }
        return new Response(upstream.body, {
          headers: {
            "Content-Type": "application/vnd.android.package-archive",
            "Content-Disposition": `attachment; filename="${APK_FILENAME}"`,
            "Content-Length": String(apkAsset.size),
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
