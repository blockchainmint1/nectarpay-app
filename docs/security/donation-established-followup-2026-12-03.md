# Donation feed: established-recipient removal budget

## Approved rule

New charitable organizations remain instant and still queue compulsory administrator alerts. They must not increase permission to remove established organizations for 24 hours. More than half of the established active list in one update, or more than half cumulatively over 24 hours, queues the whole snapshot for existing admin approval. Exactly half remains allowed. No completed payment or merchant setting is changed.

## Change

Migration `0066_donation_established_removal_budget.sql` replaces only the service-only `donation_removal_stats(jsonb)` helper. No new table, policy, endpoint, UI control, job or public grant is introduced. The existing feed lock still surrounds the check and snapshot writes.

- Organization identities use normalized slugs, with address fallback for legacy rows. Birth is the earliest authoritative `added` event for that identity/address; rows without one use `created_at`. Historical destinations retain identity age, so four-hour replacement promotion does not reset an established organization to new.
- Both proposed and recent removal counts exclude identities first seen within 24 hours. Active established identities plus distinct established removals in the window reconstruct the census. Approved removals remain in that census but never spend the unapproved budget; inactive hold cancellations and blocked rows do not count.
- Unlike the auditor's suggested earliest-event baseline, the helper does not trust any historical `baseline_total`: those events can already contain the diluted denominator. Reconstruction closes that transitional loophole without rewriting audit history. Unioned identities avoid double-counting a reactivated organization.
- Additions-only updates remain instant; no-removal updates cannot trigger review merely from old history. Pending review still applies nothing. Replay, rejection, superseding and approved application remain on the existing paths.

## Surfaces inspected

| Surface | Result |
| --- | --- |
| Signed partner institutions route and `handleInstitutionsSnapshot` | Calls the atomic shared RPC; receives the corrected helper without a new handler. |
| `apply_nectargive_snapshot` | Both omitted and explicit inactive recipients face the same helper before writes; old event baseline values are now informational only. |
| Admin Give recipient/review panel | Reads existing pending snapshots and invokes the existing authenticated review operation; no separate removal budget. |
| `reviewDonationSnapshot` and `review_donation_snapshot` | Existing verified admin/MFA guard and serialized explicit approval retained. |
| Watcher and `promote_due_donation_addresses` | Promotion is not a list deletion; retained old row preserves identity birth. |
| Public causes endpoint and `get_public_egiving_causes` | Reads active, unblocked recipients; unchanged and read-only. |
| Security alert formatter/dispatcher | Existing added and pending-review events retained; no new notification channel. |
| `donation_settlement_recipients` | Invoice-scoped retirement history remains unchanged; settled sales are untouched. |

## Verification and release limits

- Reproduced the reported failure before applying the change: after 20 additions, removing six of 11 established recipients returned `baseline_total: 31` and `requires_review: false` from the actual database helper. The failing transaction rolled back.
- The new `scripts/security/donation-established-regression.sql` checks 20 instant additions and 20 alert events, six-of-11 review, all-11 review, pending snapshots applying nothing, excluding recent additions from both sides and from prior removal history, legacy creation-date fallback, and preserving identity age after address replacement. All passed in the actual database with rollback.
- The existing `donation-rolling-regression.sql` passed with fixture birth dates adjusted for the established-age rule: 3-then-6-of-11 review despite intervening additions, deduplication, replay, superseding, rejection, approval, exact-half, sixth-removal, 24-hour expiry, inactive-hold exclusion and service-only grants. `donation-feed-regression.sql` also passed, covering replacement timing, promotion, local blocks, old-invoice settlement and review.
- All **338 Vitest tests across 57 files passed**, standalone configuration with two workers. Latest preview signal: **build OK**.
- Database read-back confirmed the new helper. Afterwards the live active charitable-organization count remained **one**, with **zero** established/rolling/audit test recipients or matching test events persisted. Helper execution remains forbidden to anonymous and ordinary signed-in clients, allowed only to the service role.
- Published public causes returned **200**; unsigned partner updates returned **401**. Live build endpoint reported `1796261942778`; no website publish occurred in this task.

No live recipient addition/removal, real alert delivery, or real signed partner snapshot ingestion was exercised. Admin browser approval was not re-verified; database approval/rejection and existing authenticated admin/MFA tests passed. The migration affects the shared database immediately and protects callers using the shared RPC; the current source handler does, but a build number alone does not prove published handler contents. Previously recorded admin browser-access and webhook resolver/merchant-callback checks remain release limitations, not changes introduced here. Third-party evaluation remains required before publication.