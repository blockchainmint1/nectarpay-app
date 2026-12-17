import { createFileRoute } from "@tanstack/react-router";

// Public, unauthenticated endpoint used by the landing page to increment
// affiliate click counts. The underlying SECURITY DEFINER RPC is not
// executable by `anon` — we call it here with the service-role client after
// validating the code shape.
const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const Route = createFileRoute("/api/public/affiliate/click")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = (await request.json().catch(() => null)) as
            | { code?: unknown }
            | null;
          const code = typeof body?.code === "string" ? body.code : "";
          if (!CODE_RE.test(code)) {
            return new Response("Bad Request", { status: 400 });
          }
          const { supabaseAdmin } = await import(
            "@/integrations/supabase/client.server"
          );
          // One visitor counts once per code per hour; if the counter can't be
          // read, the click is not counted rather than counted without limit.
          const { clientIpFromHeaders } = await import("@/lib/fast-enroll");
          const { bumpPublicRate } = await import("@/lib/public-rate.server");
          const { AFFILIATE_CLICK_WINDOW_SEC, affiliateClickCounts } = await import("@/lib/public-file-rules");
          const ip = clientIpFromHeaders((name) => request.headers.get(name)) ?? "unknown";
          const hits = await bumpPublicRate("affiliate_click", `${code}:${ip}`, AFFILIATE_CLICK_WINDOW_SEC);
          if (!affiliateClickCounts(hits)) return new Response("ok", { status: 200 });
          await supabaseAdmin.rpc("increment_affiliate_click", { _code: code });
          return new Response("ok", { status: 200 });
        } catch {
          // Fire-and-forget; never leak details.
          return new Response("ok", { status: 200 });
        }
      },
    },
  },
});
