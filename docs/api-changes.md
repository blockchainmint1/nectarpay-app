# Public API changes

## 2026-12-15

### Live stats: `GET /api/public/v1/stats/live` and `GET /api/public/v1/live-stats`
`transactions.recent[]` no longer includes `id` (the NectarPay sale ID). Every other field is unchanged, including the public on-chain `tx_hash`. If you keyed rows on `id`, key on `created_at` plus `tx_hash` instead.

### Directory: `GET /api/public/v1/directory?since=…`
Entries in `removed[]` now always carry `"status": "removed"`. The former values `closed` and `unlisted` are no longer sent. Every removal is still reported; remove the listed IDs from your copy as before.

### Invoices and terminal sales
When a store's plan is used up or blocked, creating a sale returns HTTP 402 with `"code": "plan_limit"` (previously a 500 with the same message).
