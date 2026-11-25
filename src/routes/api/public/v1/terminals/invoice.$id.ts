// GET /api/public/v1/terminals/invoice/:id  (HMAC-signed)
// Polls invoice status. Scoped to the calling terminal's store.

import { createFileRoute } from "@tanstack/react-router";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Terminal-Id, X-Timestamp, X-Signature",
} as const;

// Throttle live explorer scans per invoice so 1.5s POS polls stay fast (~0.5s)
// instead of piling up simultaneous blockchain requests.
const HOT_SCAN_MIN_INTERVAL_MS = 5_000;
const lastHotScanByInvoice = new Map<string, number>();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

export const Route = createFileRoute("/api/public/v1/terminals/invoice/$id")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      GET: async ({ request, params }) => {
        try {
          const { verifyTerminalSignature } = await import("@/lib/terminals.server");
          // GET has no body — sign over empty string.
          const auth = await verifyTerminalSignature(request, "");
          if (!auth.ok) return json({ error: auth.error }, auth.status);

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const [invRes, initialTxsRes] = await Promise.all([
            supabaseAdmin
              .from("invoices")
              .select("id, store_id, status, chain, crypto_amount, address, fiat_amount, fiat_currency, expires_at, updated_at, token_symbol, rate, payment_program, discount_usd, discount_pct, wallet_event, wallet_event_at, wallet_partner_name, wallet_txid, wallet_submitted_at")
              .eq("id", params.id)
              .maybeSingle(),
            supabaseAdmin
              .from("transactions")
              .select("tx_hash, amount, token_symbol, confirmed_at, first_seen_at")
              .eq("invoice_id", params.id)
              .order("first_seen_at", { ascending: true }),
          ]);
          const inv = invRes.data;
          if (!inv) return json({ error: "Invoice not found." }, 404);
          if (inv.store_id !== auth.terminal.store_id) return json({ error: "Forbidden." }, 403);

          let didHotScan = false;
          const now = Date.now();
          const lastScan = lastHotScanByInvoice.get(inv.id) ?? 0;
          if (
            ["pending", "detected", "underpaid"].includes(inv.status) &&
            inv.chain &&
            now - lastScan >= HOT_SCAN_MIN_INTERVAL_MS
          ) {
            lastHotScanByInvoice.set(inv.id, now);
            if (["eth", "base", "bsc"].includes(inv.chain)) {
              didHotScan = true;
              const { scanEvmInvoiceNow } = await import("@/lib/watcher.functions");
              await scanEvmInvoiceNow(inv.id).catch((e) => {
                console.error("[terminal-invoice] hot EVM scan failed:", e);
              });
            } else {
              const { isBtcLikeChain } = await import("@/lib/chains/networks");
              if (isBtcLikeChain(inv.chain)) {
                didHotScan = true;
                const { scanBtcLikeInvoiceNow } = await import("@/lib/watcher.functions");
                await scanBtcLikeInvoiceNow(inv.id).catch((e) => {
                  console.error("[terminal-invoice] hot UTXO scan failed:", e);
                });
              }
            }
          }

          let invoice = inv;
          let allTxs = initialTxsRes.data ?? [];
          if (didHotScan) {
            const [freshInvRes, freshTxsRes] = await Promise.all([
              supabaseAdmin
                .from("invoices")
                .select("id, store_id, status, chain, crypto_amount, address, fiat_amount, fiat_currency, expires_at, updated_at, token_symbol, rate, payment_program, discount_usd, discount_pct, wallet_event, wallet_event_at, wallet_partner_name, wallet_txid, wallet_submitted_at")
                .eq("id", params.id)
                .maybeSingle(),
              supabaseAdmin
                .from("transactions")
                .select("tx_hash, amount, token_symbol, confirmed_at, first_seen_at")
                .eq("invoice_id", params.id)
                .order("first_seen_at", { ascending: true }),
            ]);
            if (freshInvRes.data) invoice = freshInvRes.data;
            if (freshTxsRes.data) allTxs = freshTxsRes.data;
          }

          const tx = allTxs[0] ?? null;
          const confirmedTxs = allTxs.filter((t) => t.confirmed_at != null);
          const isStable = !!invoice.token_symbol;
          const lockedRate = invoice.rate == null ? 0 : Number(invoice.rate);
          let paidUsd = 0;
          let paidCrypto = 0;
          for (const t of confirmedTxs ?? []) {
            const amt = Number(t.amount);
            if (!Number.isFinite(amt) || amt <= 0) continue;
            paidCrypto += amt;
            paidUsd += isStable ? amt : amt * lockedRate;
          }
          const owedUsd = Number(invoice.fiat_amount);
          const discountUsd = invoice.discount_usd == null ? 0 : Number(invoice.discount_usd);
          const dueUsd = Math.max(0, owedUsd - discountUsd - paidUsd);
          const owedCrypto = invoice.crypto_amount == null ? null : Number(invoice.crypto_amount);
          const dueCrypto = owedCrypto == null ? null : Math.max(0, owedCrypto - paidCrypto);

          return json({
            id: invoice.id,
            status: invoice.status,
            chain: invoice.chain,
            crypto_amount: invoice.crypto_amount,
            address: invoice.address,
            tx_hash: tx?.tx_hash ?? null,
            paid_at: tx?.confirmed_at ?? null,
            fiat_amount: invoice.fiat_amount,
            currency: invoice.fiat_currency,
            expires_at: invoice.expires_at,
            token_symbol: invoice.token_symbol,
            paid_usd: Number(paidUsd.toFixed(4)),
            due_usd: Number(dueUsd.toFixed(4)),
            paid_crypto: paidCrypto,
            due_crypto: dueCrypto,
            payment_program: invoice.payment_program ?? null,
            discount_usd: invoice.payment_program ? discountUsd : null,
            discount_pct: invoice.discount_pct == null ? null : Number(invoice.discount_pct),
            wallet_progress: invoice.wallet_event
              ? {
                  event: invoice.wallet_event,
                  event_at: invoice.wallet_event_at,
                  partner_name: invoice.wallet_partner_name,
                  txid: invoice.wallet_txid,
                  submitted_at: invoice.wallet_submitted_at,
                }
              : null,
          });

        } catch (err) {
          return json({ error: err instanceof Error ? err.message : "Server error" }, 500);
        }
      },
    },
  },
});
