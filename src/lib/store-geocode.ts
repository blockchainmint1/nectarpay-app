// Pure helpers for turning a store's saved address into a map pin.
export type StoreAddress = {
  business_address: string | null;
  business_city: string | null;
  business_region: string | null;
  business_postal_code: string | null;
  business_country: string | null;
};

/** One-line address for the geocoder, or null when there is no street to pin. */
export function geocodeQuery(a: StoreAddress): string | null {
  const street = (a.business_address ?? "").trim();
  if (!street) return null;
  const parts = [street, a.business_city, a.business_region, a.business_postal_code, a.business_country]
    .map((p) => (p ?? "").trim().replace(/\s+/g, " "))
    .filter(Boolean);
  const q = parts.join(", ").slice(0, 300);
  return q.length >= 6 ? q : null;
}

/** Accept only a precise, in-range result from Google's geocoder. */
export function pickGeocodeResult(json: unknown): { lat: number; lng: number } | null {
  const j = json as { status?: string; results?: { geometry?: { location?: { lat?: unknown; lng?: unknown }; location_type?: string } }[] };
  if (j?.status !== "OK" || !j.results?.length) return null;
  const g = j.results[0]?.geometry;
  const lat = Number(g?.location?.lat);
  const lng = Number(g?.location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (g?.location_type === "APPROXIMATE") return null;
  return { lat, lng };
}
