// Free-tier clock: started once, never restarted by switching the metric.
// Why: re-picking the metric used to reset the start date, giving an endless trial.
export function freeTierStartPatch(existingStartedAt: string | null | undefined, now: Date = new Date()): { free_tier_started_at?: string } {
  return existingStartedAt ? {} : { free_tier_started_at: now.toISOString() };
}

// The measure can be re-picked only while the free allowance is still open.
// Why: switching it after running out reopened sales without paying.
export function freeTierMetricChangeAllowed(current: string | null | undefined, next: string, allowanceOpen: boolean): boolean {
  if (!current || current === next) return true;
  return allowanceOpen;
}
export const FREE_TIER_METRIC_LOCKED_MESSAGE =
  "Your free allowance is used up, so its measure can no longer be changed. Choose a paid plan to keep taking sales.";
