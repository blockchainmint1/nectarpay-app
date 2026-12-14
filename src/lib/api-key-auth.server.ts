// Bearer API-key authentication for the public v1 REST API.
// Server-only: loaded with a dynamic import inside route handlers.

import { apiJson, API_RATE_LIMIT_PER_MIN } from "@/lib/public-api";

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface ApiKeyRow {
  id: string;
  store_id: string;
}

/**
 * Verifies `Authorization: Bearer sk_live_…` and returns the key row plus the
 * admin client. On failure the caller should return `result.error` verbatim.
 */
export async function authenticateApiKey(request: Request): Promise<
  | { error: Response }
  | {
      keyRow: ApiKeyRow;
      supabaseAdmin: Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];
    }
> {
  const auth = request.headers.get("authorization") || "";
  const m = auth.match(/^Bearer\s+(sk_(?:live|test)_[A-Za-z0-9_-]+)$/);
  if (!m) return { error: apiJson({ error: "Missing or malformed Authorization header." }, 401) };
  const fullKey = m[1];
  const prefix = fullKey.slice(0, 16);
  const keyHash = await sha256Hex(fullKey);

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: keyRow } = await supabaseAdmin
    .from("api_keys")
    .select("id, store_id, secret_hash, revoked_at")
    .eq("prefix", prefix)
    .maybeSingle();

  if (!keyRow || keyRow.revoked_at || keyRow.secret_hash !== keyHash) {
    return {
      error: apiJson(
        {
          error:
            "Invalid API key. Keys authenticate only against https://app.nectar-pay.com — check your API base URL.",
          api_base: "https://app.nectar-pay.com",
        },
        401,
      ),
    };
  }

  const limited = await enforceApiRateLimits(supabaseAdmin, keyRow.id, keyRow.store_id);
  if (limited) return { error: limited };

  await supabaseAdmin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", keyRow.id);

  return { keyRow: { id: keyRow.id, store_id: keyRow.store_id }, supabaseAdmin };
}

/** Per-store cap across all of a store's keys, so extra keys don't multiply the limit. */
export const API_STORE_RATE_LIMIT_PER_MIN = 600;

/**
 * Per-key and per-store request limits. Every v1 handler that accepts an API
 * key must call this (authenticateApiKey does). Returns a 429 response or null.
 */
export async function enforceApiRateLimits(
  supabaseAdmin: Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"],
  keyId: string,
  storeId: string,
): Promise<Response | null> {
  const retry = String(60 - new Date().getUTCSeconds());
  const tooMany = (msg: string, limit: number) =>
    apiJson({ error: `${msg} Try again in ${retry} seconds.`, retry_after_seconds: Number(retry) }, 429, {
      "Retry-After": retry,
      "X-RateLimit-Limit": String(limit),
      "X-RateLimit-Remaining": "0",
    });
  const { data: hits } = await supabaseAdmin.rpc("api_rate_hit" as never, { _key_id: keyId } as never);
  if (typeof hits === "number" && hits > API_RATE_LIMIT_PER_MIN) {
    return tooMany(`Too many requests. Limit is ${API_RATE_LIMIT_PER_MIN} per minute per key.`, API_RATE_LIMIT_PER_MIN);
  }
  const { data: storeHits } = await supabaseAdmin.rpc("api_store_rate_hit" as never, { _store_id: storeId } as never);
  if (typeof storeHits === "number" && storeHits > API_STORE_RATE_LIMIT_PER_MIN) {
    return tooMany(`Too many requests. Limit is ${API_STORE_RATE_LIMIT_PER_MIN} per minute per store across all keys.`, API_STORE_RATE_LIMIT_PER_MIN);
  }
  return null;
}
