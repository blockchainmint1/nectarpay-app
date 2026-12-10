import { createFileRoute } from "@tanstack/react-router";
import { pollRates } from "@/lib/rates.functions";
import { requireCronAuth } from "@/lib/cron-auth.server";

export const Route = createFileRoute("/api/public/cron/rates")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const unauthorized = await requireCronAuth(request);
        if (unauthorized) return unauthorized;
        try {
          const result = await pollRates();
          let pins: unknown = null;
          try {
            const { placeMissingStorePins } = await import("@/lib/store-geocode.server");
            pins = await placeMissingStorePins(5);
          } catch (e) {
            console.error("[store-geocode]", (e as Error).message);
          }
          try {
            const { checkGiveSyncHealth } = await import("@/lib/give-sync-health.server");
            await checkGiveSyncHealth();
          } catch (e) {
            console.error("[give-sync-health]", (e as Error).message);
          }
          return Response.json({ ok: true, ...result, pins });
        } catch (e) {
          return Response.json(
            { ok: false, error: (e as Error).message },
            { status: 500 },
          );
        }
      },
      GET: async ({ request }) => {
        const unauthorized = await requireCronAuth(request);
        if (unauthorized) return unauthorized;
        const result = await pollRates();
        return Response.json({ ok: true, ...result });
      },
    },
  },
});
