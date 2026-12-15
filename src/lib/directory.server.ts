// Server-only: reads the public merchant directory through the publishable key.
// The SQL function returns a safe projection (city-pin stores carry no name/contact).
import { createClient } from "@supabase/supabase-js";
import { EGIVING_DISCOUNT_PCT } from "@/lib/egiving";

export type DirectoryStore = {
  id: string;
  slug: string | null;
  listing: "full" | "online" | "city_only";
  status: "live";
  name: string | null;
  category: string | null;
  description: string | null;
  logo_url: string | null;
  presence: "physical" | "online" | "both";
  address: {
    street: string | null;
    city: string | null;
    region: string | null;
    postal_code: string | null;
    country: string | null;
  };
  location: { lat: number; lng: number; precision: "exact" | "city" } | null;
  phone: string | null;
  website: string | null;
  hours: string | null;
  accepts: string[];
  egiving: { accepted: boolean; discount_pct: number | null };
  updated_at: string;
};

export type DirectoryFeed = {
  generated_at: string;
  since: string | null;
  count: number;
  stores: DirectoryStore[];
  // Deliberately one value: partners are not told whether a store closed or just stopped listing.
  removed: { id: string; status: "removed"; removed_at: string }[];
};

export async function loadDirectory(since: string | null): Promise<DirectoryFeed> {
  const url = process.env["SUPABASE_URL"]!;
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
  const { data, error } = await sb.rpc("get_public_directory", { _since: since ?? undefined });
  if (error) throw new Error(error.message);
  const feed = data as unknown as DirectoryFeed;
  // Only stores that can actually take a payment belong in a "where to spend" directory.
  const alias: Record<string, string> = { TRON: "TRX", SOL: "SOL" };
  feed.stores = (feed.stores ?? [])
    .map((s) => {
      const accepted = s.egiving?.accepted === true;
      return {
        ...s,
        accepts: [...new Set(s.accepts.map((c) => alias[c] ?? c))].sort(),
        // The discount is fixed in code; never trust the stored per-store value.
        egiving: { accepted, discount_pct: accepted ? EGIVING_DISCOUNT_PCT : null },
      };
    })
    .filter((s) => s.accepts.length > 0);
  feed.removed = feed.removed ?? [];
  feed.count = feed.stores.length;
  return feed;
}
