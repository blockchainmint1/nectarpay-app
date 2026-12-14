/** Retain the event, but do not email routine shutdown of an already-disabled account. */
export function isDisabledAccountCleanup(
  event: { kind: string; created_at: string; detail: Record<string, unknown> | null },
  storeDisabledAt: string | null,
  ownerDisabledAt: string | null,
): boolean {
  const detail = event.detail;
  if (event.kind !== "webhook_changed" || !detail || !storeDisabledAt || !ownerDisabledAt) return false;
  if (detail["new_url"] !== null || detail["secret_changed"] !== false) return false;
  const occurred = Date.parse(event.created_at);
  return Date.parse(storeDisabledAt) <= occurred && Date.parse(ownerDisabledAt) <= occurred;
}