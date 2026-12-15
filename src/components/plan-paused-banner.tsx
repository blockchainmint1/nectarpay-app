import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle } from "lucide-react";

import { getPlanPauseStatus } from "@/lib/billing.functions";

/** Shown to a store owner whose plan is used up or blocked, so the pause is never a surprise. */
export function PlanPausedBanner() {
  const load = useServerFn(getPlanPauseStatus);
  const { data } = useQuery({
    queryKey: ["plan-pause-status"],
    queryFn: () => load(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!data?.paused) return null;
  return (
    <div
      role="alert"
      className="mx-4 mt-4 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm md:mx-8"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
      <p className="min-w-0">
        <strong>New sales are paused.</strong> Your stores have reached the NectarPay plan limit, so terminals,
        payment links and invoices can't start new sales. Past sales and payouts are not affected.{" "}
        <Link to="/billing" className="font-semibold underline underline-offset-2">
          Upgrade under Billing
        </Link>{" "}
        to start selling again.
      </p>
    </div>
  );
}
