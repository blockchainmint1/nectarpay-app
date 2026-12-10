import { describe, expect, it } from "vitest";
import { createHmac } from "crypto";
import { EGIVING_PROGRAM_ADDRESS } from "./egiving";
import { verifyStickerSignature } from "./sticker-partner";
import {
  InstitutionsSnapshotSchema,
  NECTARGIVE_CARD_DOMAIN,
  NECTARGIVE_PARTNER_ID,
  planInstitutionSync,
  selectNectarGivePartner,
  type ExistingRecipientRow,
} from "./nectargive-institutions";

const ADDR_A = "TZu6R47xxhF36YoaG7dxqE8U2TdvZQb1cX";
const ADDR_B = "TTESTChurchAddress222222222222222222";
const ADDR_C = "TTESTSchoolAddress333333333333333333";

function makeSnapshot(overrides: Record<string, unknown> = {}) {
  const institutions = (overrides["institutions"] as unknown[]) ?? [
    {
      slug: "ccv",
      name: "Christ Church of the Valley",
      category: "church",
      active: true,
      page_url: "https://give.nectar-pay.com/i/ccv",
      give_url: "https://give.nectar-pay.com/give/ccv",
      donation_address: ADDR_A,
      coin_id: "CCV001",
      website: "https://ccv.church",
      logo_url: "https://give.nectar-pay.com/logos/ccv.png",
    },
  ];
  return {
    type: "institutions.snapshot",
    version: 1,
    sent_at: "2026-11-25T17:30:00Z",
    count: institutions.length,
    institutions,
    ...overrides,
  };
}

describe("NectarGive institution snapshot validation", () => {
  it("accepts a valid full snapshot with all five categories", () => {
    const raw = makeSnapshot({
      institutions: [
        { slug: "ccv", name: "CCV", category: "church", active: true, page_url: null, give_url: null, donation_address: ADDR_A, coin_id: null, website: null, logo_url: null },
        { slug: "lincoln", name: "Lincoln High", category: "school", active: true, page_url: null, give_url: null, donation_address: ADDR_B, coin_id: null, website: null, logo_url: null },
        { slug: "eagles", name: "Eagles Boosters", category: "booster_club", active: false, page_url: null, give_url: null, donation_address: ADDR_C, coin_id: null, website: null, logo_url: null },
      ],
    });
    const parsed = InstitutionsSnapshotSchema.parse(raw);
    expect(parsed.count).toBe(3);
    expect(parsed.institutions[0]?.slug).toBe("ccv");
  });

  it("rejects when count does not match institutions.length", () => {
    const parsed = InstitutionsSnapshotSchema.safeParse(makeSnapshot({ count: 99 }));
    expect(parsed.success).toBe(false);
  });

  it("rejects an active institution missing donation_address", () => {
    const parsed = InstitutionsSnapshotSchema.safeParse(
      makeSnapshot({
        institutions: [
          { slug: "ccv", name: "CCV", category: "church", active: true, page_url: null, give_url: null, donation_address: null, coin_id: null, website: null, logo_url: null },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  it("rejects any institution trying to use the fixed program wallet address", () => {
    const parsed = InstitutionsSnapshotSchema.safeParse(
      makeSnapshot({
        institutions: [
          { slug: "bad", name: "Bad", category: "other", active: true, page_url: null, give_url: null, donation_address: EGIVING_PROGRAM_ADDRESS, coin_id: null, website: null, logo_url: null },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  it("rejects duplicate slugs in the same snapshot", () => {
    const parsed = InstitutionsSnapshotSchema.safeParse(
      makeSnapshot({
        institutions: [
          { slug: "ccv", name: "CCV", category: "church", active: true, page_url: null, give_url: null, donation_address: ADDR_A, coin_id: null, website: null, logo_url: null },
          { slug: "CCV", name: "CCV 2", category: "church", active: true, page_url: null, give_url: null, donation_address: ADDR_B, coin_id: null, website: null, logo_url: null },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });
});

describe("planInstitutionSync", () => {
  const now = "2026-11-25T17:30:00.000Z";

  it("upserts active/inactive institutions, hides disappeared ones, and never touches program rows", () => {
    const existing: ExistingRecipientRow[] = [
      { address: EGIVING_PROGRAM_ADDRESS, kind: "program", slug: null, active: true },
      { address: ADDR_A, kind: "church", slug: "ccv", active: true },
      { address: ADDR_B, kind: "church", slug: "removed-org", active: true },
    ];
    const snapshot = InstitutionsSnapshotSchema.parse(
      makeSnapshot({
        institutions: [
          { slug: "ccv", name: "Christ Church of the Valley", category: "church", active: true, page_url: null, give_url: null, donation_address: ADDR_A, coin_id: null, website: null, logo_url: null },
          { slug: "lincoln", name: "Lincoln High", category: "school", active: false, page_url: null, give_url: null, donation_address: ADDR_C, coin_id: null, website: null, logo_url: null },
        ],
      }),
    );
    const plan = planInstitutionSync(snapshot, existing, now);
    expect(plan.deactivateAddresses).toEqual([ADDR_B]);
    expect(plan.deactivateAddresses).not.toContain(EGIVING_PROGRAM_ADDRESS);
    expect(plan.upsertRows).toHaveLength(2);
    expect(plan.upsertRows.find((r) => r.slug === "ccv")?.active).toBe(true);
    expect(plan.upsertRows.find((r) => r.slug === "lincoln")?.active).toBe(false);
  });

  it("soft-deactivates the old address when a slug rotates its donation_address", () => {
    const existing: ExistingRecipientRow[] = [
      { address: ADDR_A, kind: "church", slug: "ccv", active: true },
    ];
    const snapshot = InstitutionsSnapshotSchema.parse(
      makeSnapshot({
        institutions: [
          { slug: "ccv", name: "Christ Church of the Valley", category: "church", active: true, page_url: null, give_url: null, donation_address: ADDR_B, coin_id: null, website: null, logo_url: null },
        ],
      }),
    );
    const plan = planInstitutionSync(snapshot, existing, now);
    expect(plan.deactivateAddresses).toEqual([ADDR_A]);
    expect(plan.upsertRows).toHaveLength(1);
    expect(plan.upsertRows[0]?.address).toBe(ADDR_B);
  });

  it("is idempotent when the same snapshot repeats", () => {
    const existing: ExistingRecipientRow[] = [
      { address: ADDR_A, kind: "church", slug: "ccv", active: true },
    ];
    const snapshot = InstitutionsSnapshotSchema.parse(makeSnapshot());
    const plan = planInstitutionSync(snapshot, existing, now);
    expect(plan.deactivateAddresses).toEqual([]);
    expect(plan.upsertRows).toHaveLength(1);
    expect(plan.upsertRows[0]?.address).toBe(ADDR_A);
  });
});

describe("NectarGive partner HMAC contract", () => {
  const replacementPartner = {
    id: "1938b5ee-82aa-436c-918e-785b401d81d7",
    active: true,
    card_domains: [NECTARGIVE_CARD_DOMAIN],
    secret: "test-secret-value-at-least-24-chars",
  };

  it("preserves an existing local block instead of accepting the feed's active flag", () => {
    const snapshot = InstitutionsSnapshotSchema.parse(makeSnapshot());
    const plan = planInstitutionSync(snapshot, [{ address: ADDR_A, kind: "church", slug: "ccv", active: false, blocked: true }], "2026-12-02T00:00:00Z");
    expect(plan.upsertRows[0]?.blocked).toBe(true);
    expect(plan.upsertRows[0]?.active).toBe(false);
  });

  it("accepts Chad's original partner ID with the replacement admin-managed wallet", () => {
    expect(selectNectarGivePartner(NECTARGIVE_PARTNER_ID, [replacementPartner])).toBe(replacementPartner);
  });

  it("accepts the current admin wallet ID and rejects an unrelated ID", () => {
    expect(selectNectarGivePartner(replacementPartner.id, [replacementPartner])).toBe(replacementPartner);
    expect(selectNectarGivePartner("75a5d16d-b29c-4702-aa5e-727860024f49", [replacementPartner])).toBeNull();
  });

  it("rejects inactive, wrong-domain, missing-key, and ambiguous legacy wallet configurations", () => {
    expect(selectNectarGivePartner(NECTARGIVE_PARTNER_ID, [{ ...replacementPartner, active: false }])).toBeNull();
    expect(selectNectarGivePartner(NECTARGIVE_PARTNER_ID, [{ ...replacementPartner, card_domains: ["cryptopop.org"] }])).toBeNull();
    expect(selectNectarGivePartner(NECTARGIVE_PARTNER_ID, [{ ...replacementPartner, secret: null }])).toBeNull();
    expect(selectNectarGivePartner(NECTARGIVE_PARTNER_ID, [replacementPartner, { ...replacementPartner, id: "another-current-id" }])).toBeNull();
  });

  it("uses NectarGive's original contract ID and verifies <timestamp>.<raw body> within 5 minutes", () => {
    expect(NECTARGIVE_PARTNER_ID).toBe("446c19d0-d1b6-4bc1-84d7-c46585cb78ae");
    const secret = "test-secret-value-at-least-24-chars";
    const raw = JSON.stringify(makeSnapshot());
    const now = 1764091800000;
    const ts = String(Math.floor(now / 1000));
    const sig = createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
    expect(verifyStickerSignature(secret, raw, ts, sig, now)).toBe(true);
    expect(verifyStickerSignature(secret, raw, String(Math.floor(now / 1000) - 301), sig, now)).toBe(false);
    expect(verifyStickerSignature(secret, `${raw} `, ts, sig, now)).toBe(false);
  });
});