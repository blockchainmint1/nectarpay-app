import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/partner/v1/institutions")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleInstitutionsSnapshot } = await import("@/lib/nectargive-institutions.server");
        return handleInstitutionsSnapshot(request);
      },
    },
  },
});