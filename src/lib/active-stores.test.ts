import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { activeStores } from "./active-stores";

describe("everyday store visibility", () => {
  it("excludes disabled stores without deleting their evidence", async () => {
    const evidence = [
      { id: "active", name: "Real merchant", deactivated_at: null },
      { id: "disabled", name: "Probe store", deactivated_at: "2026-12-14T19:00:00Z" },
    ];
    const client = createClient("https://example.test", "publishable-test-key", {
      global: { fetch: async (input, init) => {
        expect(init?.method ?? "GET").toBe("GET");
        const url = new URL(String(input));
        const rows = url.searchParams.get("deactivated_at") === "is.null"
          ? evidence.filter((row) => row.deactivated_at === null) : evidence;
        return new Response(JSON.stringify(rows), { headers: { "Content-Type": "application/json" } });
      } },
    });
    const visible = await activeStores(client.from("stores").select("id, name")).order("name");
    expect(visible.error).toBeNull();
    expect(visible.data?.map((row) => row.id)).toEqual(["active"]);
    const audit = await client.from("stores").select("id, name");
    expect(audit.data?.map((row) => row.id)).toEqual(["active", "disabled"]);
    expect(evidence).toHaveLength(2);
  });
});