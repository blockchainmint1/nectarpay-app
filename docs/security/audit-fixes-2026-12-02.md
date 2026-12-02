# NectarPay — approved audit fixes

Scope: B4-2 donation feed, safer B4-1 sticker holds, B4-3 webhook preflight and redirect refusal. Instant Fast Start, possession requirements and unrelated backlog are unchanged. Not published; third-party audit remains required.

## Donation feed
- Migration 0063 applies snapshots atomically while locking the singleton sync record. Signed HTTP handler validates partner/HMAC and body schema before invoking this service-role-only function.
- `sent_at` must be newer than the last accepted timestamp; duplicates/older snapshots receive 409. Future timestamps beyond five minutes are refused. Newer queued snapshots supersede previous review requests.
- Existing institution replacement destinations wait four hours; the current address remains selectable during the hold. Repeat snapshots for the same pending destination update details without extending its timer. Name/details updates remain automatic.
- Existing local blocks are preserved by address and slug. Program rows cannot be overwritten. A destination already assigned to another institution is refused.
- Removing **more than 50%** of currently active unblocked institutions queues the complete snapshot for admin review. This includes an empty snapshot when the list is nonempty. Smaller removals remain automatic and generate security events. Approval applies the full reviewed snapshot, not only removals.
- Admin → Give shows pending replacement addresses, activation times, cancellation, and named organizations proposed for removal. Review/cancel server functions check role and mfa_ok() with caller's own authenticated client before admin writes.
- Migration 0064 uses protected role rows for the second check inside service-role RPCs; existing has_role() intentionally refuses impersonation and cannot validate an actor under a service-role call. Browser execution grants on privileged RPCs remain revoked.
- Changes, cancellation, activation and deactivation write durable donation_feed_changed events dispatched using existing forced admin notifications. Test events were rolled back; no live email/Telegram delivery was exercised.
- Existing watcher cadence promotes due replacements; no new scheduled job. Activation can occur on the next watcher tick after four hours, not necessarily to the second.
- Settlement reads active addresses or retired addresses for invoices created before retirement, always excluding blocked recipients. New invoices cannot use the retired destination. Previously retired rows are not retroactively grandfathered.

## Sticker starts
- Prefer cf-connecting-ip, then first X-Forwarded-For entry only as fallback. Existing burst budgets retained.
- Five minutes of inactivity may release an abandoned pending invoice's **hold**, never cancel/expire its original invoice or shorten its 15-minute checkout window.
- Cheap busy lookup remains before code-budget and explorer spending. Fresh/recently viewed/wallet-active/detected/underpaid bills remain busy. Before releasing: reject unseen mempool transactions, run existing on-chain scanner, and atomically recheck inactivity, status and absence of recorded transactions.
- A subsequent sale with the same full amount cannot overlap any still-open bill. Different-amount successors preserve exact matching, prior-transaction snapshots, original payment windows and one-txid claims.
- A returned old shopper or wallet progress may restore busy behavior; no claim of complete deliberate denial-of-service prevention. An attacker who keeps viewing a bill can still hold it. This safety-first tradeoff avoids discarding legitimate payments.

## Webhooks
- Use fixed Cloudflare DNS-over-HTTPS endpoint for fresh A and AAAA checks before every outbound signed POST. ipaddr.js rejects non-unicast/private/reserved/mapped-private addresses. DNS failures/no answers fail closed. Existing outbox handles retries.
- Fetch uses redirect: manual; 3xx is not success and cannot forward sale payload or signing headers to an unchecked destination. Merchants must configure final callback URLs.
- **Residual:** this is DNS preflight, not transport-level DNS pinning. Fetch resolves the name independently; a rebinding/TOCTOU gap remains. Do not mark B4-3 fully eliminated without an audited transport/proxy pinning solution.
- **Release gate:** sandbox DNS cannot resolve cloudflare-dns.com (or dns.google); actual published-runtime resolver reachability and real merchant callbacks remain unverified. A resolver outage delays confirmations to merchants via retries; payment settlement itself remains independent. Do not publish without verifying resolver access and representative merchant callback delivery.

## Verification
- 57 Vitest files, **338 tests passed**, standalone config with two workers; latest observed preview build OK.
- Rollback-only database transactions exercised hold/activation, repeat/older rejection, blocked recipients, retirement-time invoice eligibility, queued bulk removal, approve/reject/cancel, service-only grants, 15-minute sticker window, idle release, same-amount refusal, different-amount successor and viewed/wallet-active refusal. All passed; no fixture persisted.
- Retained reproducible SQL: scripts/security/donation-feed-regression.sql and sticker-hold-regression.sql.
- Public donation list returned 200 with program address and one cause. Unsigned institution update returned 401.
- Restored requester session successfully opened merchant dashboard but /admin/give redirected there. Admin UI action flow remains unverified; do not infer admin success from unit tests or signed-out checks.
- No actual wallet transfer or live notification was manufactured for testing.

## Deployment and compatibility
- Migrations 0063 and 0064 are already applied to the shared project database; source changes are not published. Generated types include new columns/RPCs. Existing live donation HTTP handler remains old until publication and can bypass new RPC protections; audit and publish the reviewed application together promptly, after release gates above.
- No source secret is added. Source package excludes .env, repository metadata, installed packages, generated builds, APKs and generated plugin archives; platform-supplied environment configuration is required to run it.
- Full source package and handoff identify exact commit externally. GitHub sync was not changed or claimed verified.
