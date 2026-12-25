# NectarPay Give page | Pre-deployment audit

[1689b694eed662dbf1baf4d41dcef653e0d4d3be](https://github.com/blockchainmint1/nectarpay-app/commit/1689b694eed662dbf1baf4d41dcef653e0d4d3be) · claude/pre-cutover-hardening · /give

**Verdict — Changes requested** for this implementation only. [Compare with parent 3b154b1](https://github.com/blockchainmint1/nectarpay-app/compare/3b154b1ad457e2303871a097ccb0bb5613b8a039...1689b694eed662dbf1baf4d41dcef653e0d4d3be). This review covers the Give change, not the entire development branch.

**Release order** — Confirm the target contains the parent’s Give reporting, recipient registry and store access dependencies. Resolve the checks below in staging. Apply migration 0091 before enabling split reads or writes, then validate backfill and role behavior before exposing the page. Return the revised implementation SHA for review before owner release.

**Recommendation — Hold release** until the team can show that all eligible sales progress through reconciliation, partial reports are identified, and the intended roles have been verified. No production data or application code was changed.

## Decisions requested

1. **Move historical reads to a background job.** Enqueue new sales on confirmation and run a resumable historical backfill. Serve saved results immediately. A page visit can request a refresh, but leaving the page should never stop progress. Keep the existing per-invoice uniqueness and bounded concurrency.
2. **Default sale detail and its CSV to owners and managers.** A timestamp, store, amount, cause and explorer link can connect a choice to a known purchase even without customer fields. Offer authorized staff aggregate results only. Consider combining very small cause groups if the goal is to keep individual choices private. Document whether platform admins need detail and test that policy separately. This is a proposed product decision, not evidence of improper access.

## Evidence and scope

Read-only review of the pinned source, migration and tests. Isolated Node 24 checks used the commit’s split, summary, overview and pagination code, with mocked database responses and an empty resolver for the pending case. The fixture’s token output indices and amounts were decoded locally with the three destination roles supplied. No live explorer, production records, migration execution, browser session or full suite was used. The local screenshot and separate handoff file were unavailable. The reported 30 browser checks, 630 tests and clean type check remain developer evidence.

| Isolated check | Observed |
|---|---|
| [Payment fixture](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/__fixtures__/give-payment-tx.json) | 3.60 TSD merchant + 0.32 cause + 0.08 program = 4.00 TSD. The 3.60 figure is the merchant portion. |
| 501 resolved $4 sales | 501 in summary, 500 returned for the sales table and its CSV |
| 10,001 resolved $4 sales | 10,000 counted. $40,000 displayed against $40,004 expected |
| One $4 sale awaiting a split | One sale and $4 gross included, all three split totals zero |

## Findings and acceptance tests

### G01 · High · Unresolved sales can block the queue

The [overview](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-overview.server.ts#L124-L137) submits missing rows newest first. The [resolver](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.server.ts#L32-L71) takes the first 25 before checking for confirmed transactions. With 25 persistently unreadable sales at the front, sale 26 never gets a turn. The [page](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/routes/_authenticated.give.tsx#L54-L59) stops interval polling at 40 data updates, so even ideal automatic polling covers at most 1,000 new splits in that window. Five sequential groups of five [lookups](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.server.ts#L77-L85) with [eight-second timeouts](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-sale-report.server.ts#L15-L25) can consume roughly 40 seconds before database overhead. These are code-derived bounds.

**Change** — Track attempts, next retry, reason and last success per invoice. Back off failed items independently, claim due work once across workers and surface stalled cases for review. Display resolved, waiting and needs-review counts. Show the last update when polling ends.

**Pass when** — With the first 25 lookups unavailable, later sales still resolve. Closing all browsers, restarting a worker and opening two tabs leave one durable result per invoice. Test over 1,000 unsaved rows and explorer recovery.

### G02 · High · Summary and sales CSV cover different populations

The [overview limits](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-overview.server.ts#L20-L22) cap the input at 10,000 and return 500 details. The [CSV](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/routes/_authenticated.give.tsx#L200-L231) uses that returned list. The page mentions the visible row limit but claims full totals. The cause table also inherits the 10,000 ceiling.

**Change** — Aggregate the whole filtered population server-side. Page details independently and stream complete filtered exports. Until available, disclose the exact cutoff on totals and downloads. Distinguish missing splits from excluded rows.

**Pass when** — Reconcile both exports, cards and source counts for 499/500/501 and 9,999/10,000/10,001 rows. Include a distinctive oldest payment and repeated timestamps.

### G03 · High · First confirmed transaction becomes the permanent split

The [resolver](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.server.ts#L39-L54) selects the earliest confirmed transaction per invoice, including overpaid invoices. [Saving](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.server.ts#L99-L123) retains the first result. The [classifier](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.ts#L44-L66) skips missing addresses and treats every remaining non-merchant, non-program output as a cause. The fixture verifies the normal case. Whether multiple transactions or other output types occur in production is unknown.

**Change** — Establish and test the protocol guarantee of one complete qualifying payment per sale, or reconcile all qualifying transfers by transaction. Validate output mapping, recipient classification and split totals before finalizing. Preserve retired causes using historical evidence. Route ambiguous payments to review and define an audited repair path.

**Pass when** — Test two partial transfers, an overpayment, equal confirmation times, a missing output address, a retired cause and a retry after incomplete explorer data. Each result must reconcile or remain explicitly unresolved.

### G04 · Medium · Date filtering and display use different clocks

[Filtering and ordering](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-overview.server.ts#L76-L86) use invoice creation. [Displayed dates](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-overview.server.ts#L110-L136) switch to payment time when available. A sale created 31 days ago and paid today can disappear from the 30-day view.

**Change** — Use one documented paid-time basis for range, ordering, display and export. Define the fallback while awaiting chain data. Test a payment across a range boundary and midnight in the merchant’s timezone.

### G05 · Medium · Pending notice and currency labels need precision

The [summary](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-shares.ts#L134-L162) includes pending sales in gross and count. The [notice](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/routes/_authenticated.give.tsx#L112-L135) says totals exclude them. Gross comes from invoice fiat amounts and is formatted as USD, while the three shares come from TSD outputs. A USD-only Give invariant was not independently established.

**Change** — Say “Sales include all paid Give invoices. Splits are available for X of Y sales.” Label invoice gross and TSD shares separately. Enforce USD-only eligibility or group gross by currency. Test fully pending, partially resolved and fully resolved views plus a non-USD fixture.

### G06 · Medium · Release decision · Role scope and migration

[Migration 0091](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/drizzle/migrations/0091_give_sale_shares.sql#L8-L32) adds one row per invoice, numeric shares, a store index and cascading deletes. It grants authenticated reads under the existing positive store-access rule and reserves writes for the service role. The [server function](https://github.com/blockchainmint1/nectarpay-app/blob/1689b694eed662dbf1baf4d41dcef653e0d4d3be/src/lib/give-overview.functions.ts#L16-L23) uses the caller’s client. The selected fields contain no direct customer details. The current design targets store team members generally.

**Change** — If adopting the narrower policy above, align database reads, server responses, detail links and CSV permissions. Provide separate aggregate results for eligible staff. Confirm whether deleting invoices or stores should also remove historical split records.

**Pass when** — In staging, record expected and actual summary, detail, export and write permissions for owner, manager, limited staff, unrelated merchant and platform admin. Include a user with different roles at two stores. Verify migration ordering, existing invoices without splits, repeated processing and rollback on a disposable copy.

## Developer release checklist

- [ ] Measure eligible historical sales, missing splits and multi-transaction counts per store before sizing the backfill.
- [ ] Demonstrate G01–G03 with reconciliation fixtures and outage recovery.
- [ ] Verify G04–G05 against the rendered page and downloaded files.
- [ ] Record the approved G06 policy and staging results.
- [ ] Attach the revised commit, test output, sample exports and remaining unresolved counts for re-review.

