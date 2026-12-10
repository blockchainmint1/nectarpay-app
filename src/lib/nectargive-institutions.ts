import { z } from "zod";
import { EGIVING_PROGRAM_ADDRESS } from "./egiving";

/** NectarGive's original signed-contract partner ID. */
export const NECTARGIVE_PARTNER_ID = "446c19d0-d1b6-4bc1-84d7-c46585cb78ae";
export const NECTARGIVE_CARD_DOMAIN = "wallet.give.nectar-pay.com";

export type NectarGivePartnerIdentity = {
  id: string;
  active: boolean;
  card_domains: string[];
  secret: string | null;
};

/**
 * Resolve the replacement admin-managed wallet without breaking Chad's original contract.
 * The original ID is an alias only when exactly one active NectarGive wallet exists;
 * every request still has to authenticate with that wallet's current secret.
 */
export function selectNectarGivePartner(
  requestedPartnerId: string,
  partners: NectarGivePartnerIdentity[],
): NectarGivePartnerIdentity | null {
  const eligible = partners.filter(
    (partner) =>
      partner.active &&
      Boolean(partner.secret) &&
      partner.card_domains.includes(NECTARGIVE_CARD_DOMAIN),
  );
  if (requestedPartnerId === NECTARGIVE_PARTNER_ID) {
    return eligible.length === 1 ? (eligible[0] ?? null) : null;
  }
  return eligible.find((partner) => partner.id === requestedPartnerId) ?? null;
}

export const INSTITUTION_CATEGORIES = [
  "church",
  "school",
  "booster_club",
  "nonprofit",
  "other",
] as const;

export type InstitutionCategory = (typeof INSTITUTION_CATEGORIES)[number];

export const INSTITUTION_CATEGORY_LABEL: Record<InstitutionCategory, string> = {
  church: "Church",
  school: "School",
  booster_club: "Booster club",
  nonprofit: "Nonprofit",
  other: "Other",
};

const TXC_ADDRESS_RE = /^[A-Za-z0-9]{25,90}$/;

const optionalText = (max: number) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((v) => {
      if (typeof v !== "string") return null;
      const t = v.trim();
      return t.length ? t : null;
    })
    .refine((v) => v === null || v.length <= max, `Must be at most ${max} characters.`);

const optionalUrl = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    return t.length ? t : null;
  })
  .refine((v) => v === null || (/^https?:\/\/\S+$/i.test(v) && v.length <= 500), "Must be a valid http(s) URL.");

export const InstitutionItemSchema = z
  .object({
    slug: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    category: z.enum(INSTITUTION_CATEGORIES),
    active: z.boolean(),
    page_url: optionalUrl,
    give_url: optionalUrl,
    donation_address: z
      .union([z.string(), z.null(), z.undefined()])
      .transform((v) => {
        if (typeof v !== "string") return null;
        const t = v.trim();
        return t.length ? t : null;
      })
      .refine((v) => v === null || TXC_ADDRESS_RE.test(v), "Invalid donation_address format."),
    coin_id: optionalText(64),
    website: optionalUrl,
    logo_url: optionalUrl,
  })
  .refine((item) => !item.active || item.donation_address !== null, {
    message: "Active institutions must include a valid donation_address.",
    path: ["donation_address"],
  })
  .refine((item) => item.donation_address !== EGIVING_PROGRAM_ADDRESS, {
    message: "Institution donation_address cannot match the fixed program wallet.",
    path: ["donation_address"],
  });

export const InstitutionsSnapshotSchema = z
  .object({
    type: z.literal("institutions.snapshot"),
    version: z.literal(1),
    sent_at: z
      .string()
      .trim()
      .min(1)
      .refine((s) => Number.isFinite(Date.parse(s)), "sent_at must be a valid timestamp."),
    count: z.number().int().min(0).max(5000),
    institutions: z.array(InstitutionItemSchema).max(5000),
  })
  .superRefine((data, ctx) => {
    if (data.count !== data.institutions.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "count must match institutions.length.",
        path: ["count"],
      });
    }
    const seenSlugs = new Set<string>();
    const seenAddresses = new Set<string>();
    for (let i = 0; i < data.institutions.length; i++) {
      const inst = data.institutions[i];
      if (!inst) continue;
      const slugKey = inst.slug.toLowerCase();
      if (seenSlugs.has(slugKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate slug "${inst.slug}" in snapshot.`,
          path: ["institutions", i, "slug"],
        });
      }
      seenSlugs.add(slugKey);
      if (inst.donation_address) {
        if (seenAddresses.has(inst.donation_address)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate donation_address "${inst.donation_address}" in snapshot.`,
            path: ["institutions", i, "donation_address"],
          });
        }
        seenAddresses.add(inst.donation_address);
      }
    }
  });

export type InstitutionsSnapshot = z.infer<typeof InstitutionsSnapshotSchema>;

export type ExistingRecipientRow = {
  address: string;
  kind: string;
  slug: string | null;
  active: boolean;
  blocked?: boolean;
};

export type UpsertRecipientRow = {
  address: string;
  kind: "church";
  name: string;
  slug: string;
  category: InstitutionCategory;
  active: boolean;
  blocked: boolean;
  source: "nectargive";
  synced_at: string;
  page_url: string | null;
  give_url: string | null;
  coin_id: string | null;
  website: string | null;
  logo_url: string | null;
};

/**
 * Legacy preview planner only; NEVER use this result to write recipients.
 * Production writes must use the atomic apply_nectargive_snapshot RPC.
 * Converts a validated NectarGive snapshot + existing DB rows
 * into the exact addresses to soft-deactivate and rows to upsert.
 *
 * Rules:
 * - Never touches `kind === "program"` rows.
 * - Upserts every institution with a donation_address by slug/address.
 * - If a slug's donation_address changes, the old address is soft-deactivated (not deleted).
 * - Any existing church row missing from the snapshot is soft-deactivated (not deleted).
 */
export function planInstitutionSync(
  snapshot: InstitutionsSnapshot,
  existing: ExistingRecipientRow[],
  nowIso: string,
): { deactivateAddresses: string[]; upsertRows: UpsertRecipientRow[] } {
  const churches = existing.filter((r) => r.kind === "church");
  const deactivateSet = new Set<string>();
  const snapshotAddresses = new Set<string>();
  const upsertRows: UpsertRecipientRow[] = [];

  for (const inst of snapshot.institutions) {
    const slugKey = inst.slug.toLowerCase();
    for (const prev of churches) {
      if (prev.slug && prev.slug.toLowerCase() === slugKey && prev.address !== inst.donation_address) {
        if (prev.active) deactivateSet.add(prev.address);
      }
    }
    if (!inst.donation_address) continue;
    snapshotAddresses.add(inst.donation_address);
    upsertRows.push({
      address: inst.donation_address,
      kind: "church",
      name: inst.name,
      slug: inst.slug,
      category: inst.category,
      active: inst.active && !churches.some((r) => r.blocked && (r.address === inst.donation_address || r.slug?.toLowerCase() === slugKey)),
      blocked: churches.some((r) => r.blocked && (r.address === inst.donation_address || r.slug?.toLowerCase() === slugKey)),
      source: "nectargive",
      synced_at: nowIso,
      page_url: inst.page_url,
      give_url: inst.give_url,
      coin_id: inst.coin_id,
      website: inst.website,
      logo_url: inst.logo_url,
    });
  }

  // Any institution that disappeared from the snapshot is hidden (never deleted).
  for (const prev of churches) {
    if (prev.active && !snapshotAddresses.has(prev.address)) {
      deactivateSet.add(prev.address);
    }
  }

  return {
    deactivateAddresses: Array.from(deactivateSet),
    upsertRows,
  };
}