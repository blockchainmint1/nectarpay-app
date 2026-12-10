// Server-only: fills in map pins for listed stores from their street address,
// so the public directory sends coordinates partners can show.
import { geocodeQuery, pickGeocodeResult } from "./store-geocode";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/google_maps";
const RETRY_FAILED_DAYS = 7;
const REFRESH_DAYS = 30; // Google allows keeping geocoded coordinates up to 30 days

async function geocode(query: string): Promise<{ lat: number; lng: number } | null> {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const mapsKey = process.env["GOOGLE_MAPS_API_KEY"];
  if (!lovableKey || !mapsKey) throw new Error("Google Maps connection is not configured");
  const res = await fetch(`${GATEWAY_URL}/maps/api/geocode/json?address=${encodeURIComponent(query)}`, {
    headers: { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": mapsKey },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    console.error(`[store-geocode] gateway ${res.status}: ${(await res.text()).slice(0, 300)}`);
    throw new Error(`Geocoder returned ${res.status}`);
  }
  return pickGeocodeResult(await res.json());
}

export async function placeMissingStorePins(budget = 5): Promise<{ placed: number; failed: number }> {
  const { supabaseAdmin: sb } = await import("@/integrations/supabase/client.server");
  const now = Date.now();
  const retryBefore = new Date(now - RETRY_FAILED_DAYS * 86400_000).toISOString();
  const refreshBefore = new Date(now - REFRESH_DAYS * 86400_000).toISOString();
  const { data, error } = await sb
    .from("stores")
    .select("id, business_address, business_city, business_region, business_postal_code, business_country, business_lat, business_geocoded_at")
    .eq("listing_visibility", "full")
    .neq("business_presence", "online")
    .is("deactivated_at", null)
    .not("business_address", "is", null)
    .or(`business_geocode_tried_at.is.null,business_geocode_tried_at.lt.${retryBefore}`)
    .or(`business_lat.is.null,business_geocoded_at.lt.${refreshBefore}`)
    .limit(budget);
  if (error) throw new Error(error.message);
  let placed = 0;
  let failed = 0;
  for (const row of data ?? []) {
    // A pin typed in by hand (no geocoded time) is never replaced.
    if (row.business_lat != null && !row.business_geocoded_at) continue;
    const query = geocodeQuery(row);
    const stamp = new Date().toISOString();
    const hit = query ? await geocode(query) : null;
    const patch = hit
      ? { business_lat: hit.lat, business_lng: hit.lng, business_geocoded_at: stamp, business_geocode_tried_at: stamp }
      : { business_geocode_tried_at: stamp };
    const { error: upErr } = await sb.from("stores").update(patch).eq("id", row.id);
    if (upErr) throw new Error(upErr.message);
    if (hit) placed += 1;
    else failed += 1;
  }
  return { placed, failed };
}
