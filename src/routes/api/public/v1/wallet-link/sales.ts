// BeeKeeper sales locator — a signed, read-only hint that says how far the
// linked wallet must scan. It never reports a balance or authorizes a payment.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { canonicalizeWalletLinkPayload } from "@/lib/wallet-link-protocol";
import { verifyTxcSignature } from "@/lib/wallet-signature.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
} as const;

const ISSUED_AT_TOLERANCE_MS = 5 * 60_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

const PayloadSchema = z.object({
  v: z.literal(1),
  type: z.literal("hm-link-sales"),
  nonce: z.string().regex(/^[0-9a-fA-F]{32}$/),
  issued_at: z.string().min(10).max(40),
});

const SubmitBody = z.object({
  payload: PayloadSchema,
  signature: z.string().min(40).max(200),
  address: z.string().min(20).max(80),
});

export const Route = createFileRoute("/api/public/v1/wallet-link/sales")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),

      POST: async ({ request }) => {
        try {
          const raw = await request.json().catch(() => null);
          const parsed = SubmitBody.safeParse(raw);
          if (!parsed.success) {
            return json(
              { error: "Bad request body.", details: parsed.error.flatten() },
              400,
            );
          }
          const { payload, signature, address } = parsed.data;
          const identityAddress = address.trim();
          const issuedAt = Date.parse(payload.issued_at);
          if (Number.isNaN(issuedAt)) return json({ error: "Bad issued_at." }, 400);
          if (Math.abs(Date.now() - issuedAt) > ISSUED_AT_TOLERANCE_MS) {
            return json({ error: "Stale or future-dated payload. Re-sign and retry." }, 410);
          }

          // Count the visitor before the signature check, so signature work and
          // the lookups behind it cannot be driven without limit from one address.
          {
            const { limitPublicStart, publicVisitorSubject, PublicStartLimited } = await import("@/lib/public-start-rate.server");
            try {
              await limitPublicStart("walletLinkVisitor", publicVisitorSubject((name) => request.headers.get(name)));
            } catch (err) {
              if (err instanceof PublicStartLimited) return json({ error: err.message }, 429);
              throw err;
            }
          }

          const signatureOk = verifyTxcSignature({
            address: identityAddress,
            message: canonicalizeWalletLinkPayload(payload),
            signature,
          });
          if (!signatureOk) return json({ error: "Invalid signature." }, 401);

          const { claimWalletLinkSalesNonce, locateWalletLinkSales } = await import(
            "@/lib/wallet-link-sales.server"
          );
          const claimed = await claimWalletLinkSalesNonce(payload.nonce, issuedAt);
          if (!claimed) {
            return json({ error: "This signed request was already used. Re-sign and retry." }, 409);
          }

          return json(await locateWalletLinkSales(identityAddress));
        } catch (error) {
          console.error(
            "[wallet-link-sales] request failed",
            error instanceof Error ? error.message : "unknown error",
          );
          return json({ error: "Could not locate wallet sales right now." }, 500);
        }
      },
    },
  },
});
