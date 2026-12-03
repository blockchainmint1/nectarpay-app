# Donation feed: instant additions and rolling removal review

> Follow-up: migration 0066 supersedes the removal denominator described below. Review found that additions before the first removal could inflate it; the established-identity guard now excludes recent additions from both sides and reconstructs the census without trusting old baseline totals. See donation-established-followup-2026-12-03.md for the current rule and verification.

## Approved scope

Bobby selected **Alerts + rolling review**: new charitable organizations remain instant with administrator alerts; repeated removals over the preceding 24 hours use the existing approval process. No four-hour hold was added to first-time recipients. Replacement addresses still wait four hours.

## Implementation

- Migration `0065_donation_added_alerts_rolling_review.sql` replaces the existing atomic snapshot RPC and adds the service-only `donation_removal_stats(jsonb)` helper plus a partial event-history index. No public table or recipient data was added by the migration.
- A previously unknown destination creates an `added` security event in the same transaction as its recipient row. An unchanged recipient does not create another added event. The existing dispatcher sends these events to platform administrators using forced notifications; mute switches do not suppress them. Alert delivery occurs through the existing watcher/notification queue, not synchronously inside the partner HTTP request.
- Either **more than 50% in one snapshot**, or **more than 50% cumulatively within the preceding 24 hours**, queues the entire snapshot for existing Admin → Give review. Exactly 50% remains allowed, preserving the previous threshold. A snapshot awaiting review applies no changes, including any additions included in that same snapshot.
- Cumulative removals count distinct case-normalized organization slugs, with an address fallback for legacy rows. Duplicate events do not spend the budget twice. The baseline is the active, unblocked count before the earliest unapproved removal still in the window, so subsequent additions cannot dilute it.
- Historical events predating this change have no baseline; the transitional fallback reconstructs it from current active recipients plus distinct recent removals. This is not an exact historical census if additions occurred before baseline recording existed. Those legacy events age out after 24 hours.
- Current deactivations record their own pre-update active count. This refreshes the baseline as earlier events leave the sliding window. Events at exactly 24 hours old are outside the window. Approved removals and cancellation of an already-inactive pending hold are excluded.
- No-removal updates do not need approval merely because previous history remains in the window. Rejected reviews do not erase history; newer snapshots still face the same guard and supersede the prior pending review.
- The existing sync-state row lock serializes replay checks, statistics, review creation, recipient writes and events. Monotonic timestamps, local blocks, fixed program address, invoice-scoped retirement history and service-only access remain intact.

## Validation performed

- All **338 Vitest tests across 57 files passed**, using the standalone configuration with two workers.
- `scripts/security/donation-rolling-regression.sql` passed against the real database functions in a rollback-only transaction. It checks immediate activation, one queued alert, unchanged-feed deduplication, 3-of-11 then cumulative 6-of-11 review, twenty intervening additions not diluting the baseline, pending/rejected/approved review behavior, replay rejection, exact-half and sixth-removal boundaries, case-insensitive event deduplication, 24-hour expiry, inactive-hold exclusion and service-only execution grants.
- The existing `scripts/security/donation-feed-regression.sql` also passed, covering four-hour holds, repeat destination timing, replay rejection, promotion, pre-retirement invoice settlement, local blocks and admin review.
- The actual local public causes endpoint returned **200**, with its signed envelope and fixed program-address field intact. The correct partner snapshot endpoint returned **401** for an unsigned request. An initial probe used an incorrect endpoint and returned 404; it was corrected before verification.
- Database read-back confirmed the helper, added event and rolling gate exist after migration. Zero rolling-test recipients/events persisted, and the live active charitable-organization count remained one after rollback.
- Latest observed preview build status: **build OK**; no new runtime errors were observed.

## Deployment and remaining limitations

The database migration is already applied to the shared live database, so its protections apply to the previously published handler without a website publish. The friendlier new alert wording is saved in app code but **was not published in this task**; the existing live formatter still supplies action, slug and address information.

No real recipient was added or removed for testing, and no test alert was delivered to an actual inbox. Forced-alert queuing is verified; real inbox/Telegram delivery and signed partner HTTP ingestion of a new real organization were not exercised. Admin browser approval remains unverified because the available session previously lacked effective admin access; real database review operations and existing admin/MFA regression tests passed. No new browser control was added.

Carry-forward findings from the prior audit are unchanged: published webhook DNS resolver reachability and real merchant callbacks still need verification; DNS preflight is not transport-level pinning and does not eliminate rebinding/TOCTOU. Fast Start and sticker behavior were not changed in this task. Third-party evaluation remains required before publishing the app-code changes.