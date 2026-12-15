// POST /api/public/v1/terminals/invoice  (HMAC-signed)
// Creates a chain-less invoice on behalf of a paired terminal. The customer
// picks the chain on the hosted /i/<id> checkout page.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { VALID_CHAIN_SET } from "@/lib/chains/networks";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Terminal-Id, X-Timestamp, X-Signature",
} as const;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

const Body = z.object({
  amount_cents: z.number().int().positive().max(100_000_000),
  currency: z.string().min(3).max(8).default("USD"),
  memo: z.string().max(512).optional().nullable(),
  expires_in_seconds: z.number().int().min(60).max(86_400).optional(),
  /** Optional pre-selected payment option. "chain" (e.g. "btc") or "chain:SYMBOL" ("eth:USDC").
   *  Omit / null to leave open — customer picks on the QR page. */
  option: z.string().min(2).max(32).optional().nullable(),
});

const VALID_CHAINS = VALID_CHAIN_SET;
const VALID_STABLES = new Set(["USDC", "USDT", "PYUSD", "DAI", "TSD"]);

export const Route = createFileRoute("/api/public/v1/terminals/invoice")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        try {
          const rawBody = await request.text();
          const { verifyTerminalSignature } = await import("@/lib/terminals.server");
          const auth = await verifyTerminalSignature(request, rawBody);
          if (!auth.ok) return json({ error: auth.error }, auth.status);

          const parsed = (() => { try { return JSON.parse(rawBody); } catch { return null; } })();
          const v = Body.safeParse(parsed);
          if (!v.success) return json({ error: v.error.issues[0]?.message ?? "Bad body" }, 400);
          const body = v.data;
          const fiatAmount = body.amount_cents / 100;

          // Validate any pre-selected option up front so we can derive in
          // parallel with the store lookup and insert the invoice in one step.
          let preselectedChain: string | null = null;
          let preselectedToken: string | null = null;
          if (body.option) {
            const [chainRaw, tokenRaw] = body.option.split(":");
            const chain = (chainRaw ?? "").toLowerCase();
            const tokenSymbol = tokenRaw ? tokenRaw.toUpperCase() : null;
            if (!VALID_CHAINS.has(chain)) return json({ error: "Unsupported chain." }, 400);
            if (tokenSymbol && !VALID_STABLES.has(tokenSymbol)) return json({ error: "Unsupported token." }, 400);
            preselectedChain = chain;
            preselectedToken = tokenSymbol;
          }

          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const storePromise = supabaseAdmin
            .from("stores")
            .select("id, fiat_currency, invoice_ttl_seconds, preferred_evm_chain")
            .eq("id", auth.terminal.store_id)
            .maybeSingle();

          let initialDerived: Awaited<ReturnType<typeof import("@/lib/invoice-derive.server").deriveInvoiceAddress>> | null = null;
          if (preselectedChain) {
            try {
              const { deriveInvoiceAddress } = await import("@/lib/invoice-derive.server");
              const [storeRes, derived] = await Promise.all([
                storePromise,
                deriveInvoiceAddress(
                  auth.terminal.store_id,
                  preselectedChain as never,
                  fiatAmount,
                  preselectedToken,
                  null,
                ),
              ]);
              if (!storeRes.data) return json({ error: "Store not found." }, 404);
              initialDerived = derived;
            } catch (e) {
              return json({ error: e instanceof Error ? e.message : "Could not derive address" }, 500);
            }
          }

          const { data: store } = await storePromise;
          if (!store) return json({ error: "Store not found." }, 404);

          const ttl = body.expires_in_seconds ?? store.invoice_ttl_seconds ?? 900;
          const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
          const currency = body.currency || store.fiat_currency;
          const memoBits = [`terminal:${auth.terminal.id}`, body.memo || null].filter(Boolean) as string[];

          let inserted: { id: string } | null = null;
          let insErr: { code?: string; message: string } | null = null;
          let finalDerived = initialDerived;
          if (preselectedChain && finalDerived) {
            const { isOpenAmountCollision, OPEN_AMOUNT_ATTEMPTS } = await import("@/lib/open-amount-collision");
            const { deriveInvoiceAddress } = await import("@/lib/invoice-derive.server");
            for (let attempt = 0; attempt < OPEN_AMOUNT_ATTEMPTS; attempt++) {
              if (attempt > 0) {
                finalDerived = await deriveInvoiceAddress(
                  store.id,
                  preselectedChain as never,
                  fiatAmount,
                  preselectedToken,
                  null,
                );
              }
              const res = await supabaseAdmin
                .from("invoices")
                .insert({
                  store_id: store.id,
                  chain: preselectedChain as never,
                  token_symbol: preselectedToken,
                  fiat_amount: fiatAmount,
                  fiat_currency: currency,
                  crypto_amount: finalDerived.cryptoAmount,
                  rate: finalDerived.rate,
                  address: finalDerived.address,
                  derivation_index: finalDerived.index,
                  address_index: finalDerived.index,
                  status: "pending",
                  description: memoBits.join(" | "),
                  expires_at: expiresAt,
                })
                .select("id")
                .single();
              inserted = res.data;
              insErr = res.error;
              if (!isOpenAmountCollision(insErr)) break;
            }
          } else {
            const res = await supabaseAdmin
              .from("invoices")
              .insert({
                store_id: store.id,
                chain: null,
                fiat_amount: fiatAmount,
                fiat_currency: currency,
                crypto_amount: null,
                rate: null,
                address: null,
                derivation_index: null,
                address_index: null,
                status: "pending",
                description: memoBits.join(" | "),
                expires_at: expiresAt,
              })
              .select("id")
              .single();
            inserted = res.data;
            insErr = res.error;
          }
          if (insErr || !inserted) {
            const { isPlanLimitError, saleErrorMessage } = await import("@/lib/plan-limit");
            return json({ error: saleErrorMessage(insErr, "merchant", "Insert failed."), ...(isPlanLimitError(insErr) ? { code: "plan_limit" } : {}) }, isPlanLimitError(insErr) ? 402 : 500);
          }

          const origin = new URL(request.url).origin;

          // Mint tap-handoff nonce and update terminal last_seen_at in parallel.
          // Skip external GeoIP lookup during sale creation (status polls handle it)
          // so the QR code never stalls on third-party GeoIP APIs.
          const [tap] = await Promise.all([
            (async (): Promise<Awaited<ReturnType<typeof import("@/lib/tap-handoff.server").issueTapHandoff>> | null> => {
              try {
                const { issueTapHandoff } = await import("@/lib/tap-handoff.server");
                return await issueTapHandoff(inserted.id, origin);
              } catch (e) {
                console.error("[terminal-invoice] tap handoff issue failed:", e);
                return null;
              }
            })(),
            (async () => {
              const { touchTerminalSeen } = await import("@/lib/terminal-geo.server");
              await touchTerminalSeen(
                request,
                auth.terminal as Parameters<typeof touchTerminalSeen>[1],
                { skipGeoIp: true },
              );
            })(),
          ]);

          return json({
            id: inserted.id,
            checkout_url: `${origin}/i/${inserted.id}`,
            fiat_amount: fiatAmount,
            currency,
            status: "pending",
            chain: preselectedChain,
            token_symbol: preselectedToken,
            address: finalDerived?.address ?? null,
            crypto_amount: finalDerived?.cryptoAmount ?? null,
            expires_at: expiresAt,
            preferred_evm_chain: (store as { preferred_evm_chain?: string }).preferred_evm_chain ?? "base",
            tap_url: tap?.tap_url ?? null,
            tap_universal_url: tap?.tap_universal_url ?? null,
            tap_expires_at: tap?.expires_at ?? null,
          }, 201);


        } catch (err) {
          return json({ error: err instanceof Error ? err.message : "Server error" }, 500);
        }
      },
    },
  },
});
