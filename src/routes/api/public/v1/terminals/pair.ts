// POST /api/public/v1/terminals/pair
// Exchanges a one-shot pairing code for terminal credentials.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
} as const;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

const Body = z.object({
  code: z.string().min(4).max(16),
  // Hardware identity reported by the native shell (APK 0.1.19+). Optional so
  // older terminals and browser pairing keep working.
  device_serial: z.string().max(120).nullish(),
  device_model: z.string().max(120).nullish(),
  device_android_id: z.string().max(120).nullish(),
  app_version: z.string().max(40).nullish(),
});

export const Route = createFileRoute("/api/public/v1/terminals/pair")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        try {
          const raw = await request.json().catch(() => null);
          const parse = Body.safeParse(raw);
          if (!parse.success) return json({ error: "Bad request body." }, 400);

          const code = parse.data.code.trim().toUpperCase();
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

          const { data: codeRow } = await supabaseAdmin
            .from("terminal_pairing_codes")
            .select("id, store_id, label, expires_at, consumed_at")
            .eq("code", code)
            .maybeSingle();
          if (!codeRow) return json({ error: "Unknown pairing code." }, 404);
          if (codeRow.consumed_at) return json({ error: "Pairing code already used." }, 410);
          if (new Date(codeRow.expires_at).getTime() < Date.now()) {
            return json({ error: "Pairing code expired." }, 410);
          }

          const { data: store } = await supabaseAdmin
            .from("stores")
            .select("id, name, deactivated_at")
            .eq("id", codeRow.store_id)
            .maybeSingle();
          if (!store || store.deactivated_at) return json({ error: "Store not found." }, 404);

          // Claim the code before creating anything. Exactly one request wins,
          // so one code can never produce more than one terminal.
          const claimedAt = new Date().toISOString();
          const { data: claimed, error: claimErr } = await supabaseAdmin
            .from("terminal_pairing_codes")
            .update({ consumed_at: claimedAt })
            .eq("id", codeRow.id)
            .is("consumed_at", null)
            .gt("expires_at", claimedAt)
            .select("id");
          if (claimErr) return json({ error: "Could not pair. Please try again." }, 500);
          if (!claimed?.length) return json({ error: "Pairing code already used." }, 410);

          const { generateHmacSecretHex } = await import("@/lib/terminals.server");
          const secret = generateHmacSecretHex(32);

          // Insert terminal first.
          const { data: terminal, error: tErr } = await supabaseAdmin
            .from("terminals")
            .insert({
              store_id: codeRow.store_id,
              label: codeRow.label,
              hmac_secret_hash: secret, // see comment in terminals.server.ts re: storage
              last_seen_at: new Date().toISOString(),
              device_serial: parse.data.device_serial ?? null,
              device_model: parse.data.device_model ?? null,
              device_android_id: parse.data.device_android_id ?? null,
              app_version: parse.data.app_version ?? null,
            })
            .select("id")
            .single();
          // The code stays used even if this fails; the merchant issues a new one.
          if (tErr || !terminal) return json({ error: "Could not pair. Ask for a new pairing code." }, 500);

          await supabaseAdmin
            .from("terminal_pairing_codes")
            .update({ consumed_terminal_id: terminal.id })
            .eq("id", codeRow.id);

          // Best-effort GeoIP on first pair so the merchant pin shows up immediately.
          {
            const { touchTerminalSeen } = await import("@/lib/terminal-geo.server");
            await touchTerminalSeen(request, { id: terminal.id, last_seen_ip: null, geoip_updated_at: null });
          }

          const origin = new URL(request.url).origin;
          return json({
            terminal_id: terminal.id,
            hmac_secret: secret,
            store_id: store.id,
            store_name: store.name,
            api_base: origin,
          }, 201);
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : "Server error" }, 500);
        }
      },
    },
  },
});
