// Merchant Give page: which sales were Give sales and where the money went.
//
// Any signed-in member may call these. What comes back is decided by the
// database's store-team rules, because everything is read as the caller.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { GIVE_PAGE_MAX } from "./give-shares";

const filters = z.object({
  range: z.enum(["30d", "90d", "365d", "all"]),
  storeId: z.string().uuid().nullish(),
});
const page = filters.extend({
  offset: z.number().int().min(0).max(1_000_000),
  limit: z.number().int().min(1).max(GIVE_PAGE_MAX),
});
const nudge = z.object({ storeId: z.string().uuid().nullish() });

export type { GiveOverview } from "./give-overview.server";

/** Totals and the cause table, over every sale in the filter. */
export const getGiveOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => filters.parse(d))
  .handler(async ({ data, context }) => {
    const { buildGiveOverview } = await import("./give-overview.server");
    return buildGiveOverview(context.supabase as never, data);
  });

/** One page of the sale list (also used, page after page, by the export). */
export const getGiveSales = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => page.parse(d))
  .handler(async ({ data, context }) => {
    const { readGiveSales } = await import("./give-overview.server");
    return readGiveSales(context.supabase as never, data);
  });

/** Ask the background reader to look at this member's unread sales now. */
export const nudgeGiveSales = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => nudge.parse(d))
  .handler(async ({ data, context }) => {
    const { nudgeGiveShares } = await import("./give-overview.server");
    return nudgeGiveShares(context.supabase as never, data);
  });
