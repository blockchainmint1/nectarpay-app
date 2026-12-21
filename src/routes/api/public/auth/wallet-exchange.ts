import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import { z } from "zod";
import { matchesWalletBrowser } from "@/lib/wallet-browser-binding.server";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
} as const;

const bodySchema = z.object({
  id: z.string().uuid(),
  token: z.string().length(64),
});

const SYNTHETIC_EMAIL_DOMAIN = "wallet.payhme.local";

function eqConstantTime(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  if (A.length !== B.length) return false;
  return timingSafeEqual(A, B);
}

export const Route = createFileRoute("/api/public/auth/wallet-exchange")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "invalid json" }, { status: 400, headers: CORS });
        }
        const parsed = bodySchema.safeParse(body);
        if (!parsed.success) {
          return Response.json({ error: "invalid payload" }, { status: 400, headers: CORS });
        }
        const { id, token } = parsed.data;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: ch, error: chErr } = await supabaseAdmin
          .from("wallet_login_challenges")
          .select("id, status, one_time_token, wallet_address, expires_at, browser_binding_hash")
          .eq("id", id)
          .single();

        if (chErr || !ch || !ch.one_time_token || !ch.wallet_address) {
          return Response.json({ error: "unknown" }, { status: 404, headers: CORS });
        }
        if (!matchesWalletBrowser(request, id, ch.browser_binding_hash)) {
          return Response.json({ error: "sign-in browser mismatch" }, { status: 403, headers: CORS });
        }
        if (ch.status !== "signed") {
          return Response.json({ error: "not ready" }, { status: 409, headers: CORS });
        }
        if (new Date(ch.expires_at).getTime() < Date.now()) {
          return Response.json({ error: "expired" }, { status: 410, headers: CORS });
        }
        if (!eqConstantTime(ch.one_time_token, token)) {
          return Response.json({ error: "bad token" }, { status: 401, headers: CORS });
        }

        // Claim before any account or session side effects. Exactly one exchange wins.
        const { data: consumed, error: claimError } = await supabaseAdmin
          .from("wallet_login_challenges")
          .update({ status: "consumed", one_time_token: null, consumed_at: new Date().toISOString() })
          .eq("id", id).eq("status", "signed").eq("one_time_token", token)
          .gt("expires_at", new Date().toISOString()).select("id");
        if (claimError || !consumed?.length) {
          return Response.json({ error: "sign-in already used or expired; please restart" }, { status: 409, headers: CORS });
        }

        const address = ch.wallet_address;
        const lowerAddr = address.toLowerCase();
        const synthEmail = `${lowerAddr}@${SYNTHETIC_EMAIL_DOMAIN}`;

        // 1. Find or create the user
        let userId: string | null = null;
        const { data: existingWallet } = await supabaseAdmin
          .from("wallet_accounts")
          .select("user_id")
          .eq("wallet_address", address)
          .maybeSingle();

        if (existingWallet?.user_id) {
          userId = existingWallet.user_id;
        } else {
          // A wallet NectarPay has never seen becomes a new account: cap those per
          // visitor address per day, and refuse when the count cannot be checked.
          const { bumpPublicRate } = await import("@/lib/public-rate.server");
          const limits = await import("@/lib/wallet-signin-limits");
          let count: number;
          try {
            count = await bumpPublicRate("wallet-signup", limits.walletVisitorAddress((n) => request.headers.get(n)), limits.WALLET_SIGNUP_WINDOW_SECONDS);
          } catch {
            return Response.json({ error: "Wallet sign-in is busy. Please try again in a moment." }, { status: 503, headers: CORS });
          }
          if (!limits.newWalletAccountAllowed(count)) {
            return Response.json({ error: "Too many new wallet accounts from this network today. Please try again tomorrow or sign in with email." }, { status: 429, headers: CORS });
          }
          const created = await supabaseAdmin.auth.admin.createUser({
            email: synthEmail,
            email_confirm: true,
            user_metadata: { wallet_address: address, chain: "TXC" },
          });
          if (created.error || !created.data.user) {
            console.error("[wallet-exchange] createUser failed:", created.error);
            return Response.json(
              { error: "could not create user" },
              { status: 500, headers: CORS },
            );
          }
          userId = created.data.user.id;
          await supabaseAdmin
            .from("wallet_accounts")
            .insert({ wallet_address: address, user_id: userId, chain: "TXC" });
        }

        // 2. Admin comes only from an explicit, unrevoked role row. A configuration list never grants it.
        const { data: adminRole } = await supabaseAdmin
          .from("user_roles")
          .select("role")
          .eq("user_id", userId)
          .eq("role", "admin")
          .is("revoked_at", null)
          .maybeSingle();
        const isAdmin = Boolean(adminRole);

        // 3. Update last_login (the challenge was already atomically consumed).
        await supabaseAdmin
            .from("wallet_accounts")
            .update({ last_login_at: new Date().toISOString() })
            .eq("wallet_address", address);

        // 4. Generate a magic link → client uses token_hash to verify and get a session
        const link = await supabaseAdmin.auth.admin.generateLink({
          type: "magiclink",
          email: synthEmail,
        });
        if (link.error || !link.data?.properties) {
          console.error("[wallet-exchange] generateLink failed:", link.error);
          return Response.json(
            { error: "could not issue session" },
            { status: 500, headers: CORS },
          );
        }

        return Response.json(
          {
            email: synthEmail,
            token_hash: link.data.properties.hashed_token,
            wallet_address: address,
            is_admin: isAdmin,
          },
          { headers: CORS },
        );
      },
    },
  },
});
