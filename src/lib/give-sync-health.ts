// Pure rule: when to warn admins that NectarGive's donation list stopped arriving.
export const GIVE_SYNC_STALE_MS = 24 * 60 * 60 * 1000;

export function shouldAlertStaleGiveSync(
  lastSyncedAt: string | null,
  staleAlertedAt: string | null,
  now: Date = new Date(),
): boolean {
  if (!lastSyncedAt) return false; // never connected yet: nothing to lose
  const synced = Date.parse(lastSyncedAt);
  if (!Number.isFinite(synced) || now.getTime() - synced < GIVE_SYNC_STALE_MS) return false;
  if (!staleAlertedAt) return true;
  const alerted = Date.parse(staleAlertedAt);
  // Repeat once a day while the outage lasts.
  return !Number.isFinite(alerted) || alerted < synced || now.getTime() - alerted >= GIVE_SYNC_STALE_MS;
}
