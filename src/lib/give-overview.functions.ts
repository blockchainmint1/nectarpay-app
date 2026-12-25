// Merchant Give page: which sales were Give sales and where the money went.
//
// Any signed-in member may call this. What comes back is decided by the
// database's store-team rules, because the sales are read as the caller.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const input = z.object({
  range: z.enum(["30d", "90d", "365d", "all"]),
  storeId: z.string().uuid().nullish(),
});

export type { GiveOverview } from "./give-overview.server";

export const getGiveOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => input.parse(d))
  .handler(async ({ data, context }) => {
    const { buildGiveOverview } = await import("./give-overview.server");
    return buildGiveOverview(context.supabase as never, data);
  });
