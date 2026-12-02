import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fastConsentSchema, fastConsentRecord } from "@/lib/fast-consent";
import { parseSignatureDataUrl } from "@/lib/sale-signature";
import { fastSignatureDataUrl, removeFastSignature, storeFastSignature } from "@/lib/fast-consent.server";
import {
  coinIdMatchesAddress,
  clientIpFromHeaders,
  ENROLL_IP_MAX,
  ENROLL_IP_WINDOW_MIN,
  honeypotFilled,
  ipWithinLimit,
  isTxcAddress,
  normalizeCoinId,
  normalizeWebsite,
} from "@/lib/fast-enroll";

const CSC_LOOKUP = "https://admin.coldstoragecoins.com/api/public/v5/coin-details";

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Response("Forbidden", { status: 403 });
}

export type CoinCheck =
  | { ok: true; coinId: string; address: string; chain: string | null; product: string | null; taken: boolean }
  | { ok: false; message: string };

async function lookupCoin(coinId: string): Promise<CoinCheck> {
  const res = await fetch(CSC_LOOKUP, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicKey: coinId }),
  });
  if (res.status === 404) return { ok: false, message: "No Cold Storage Coin has that ID. Check upper and lower case." };
  if (!res.ok) return { ok: false, message: "Couldn't reach Cold Storage Coins right now. Try again." };
  const body: any = await res.json().catch(() => null);
  const coin = body?.coin ?? body;
  const address: string | undefined = coin?.publicKey;
  if (!address || !isTxcAddress(address)) return { ok: false, message: "That coin isn't a TEXITcoin coin, so it can't receive TSD." };
  if (!coinIdMatchesAddress(coinId, address)) return { ok: false, message: "Coin ID and wallet address don't match. Check upper and lower case." };
  return { ok: true, coinId, address, chain: coin?.blockchainName ?? coin?.blockchainCode ?? null, product: body?.displayValues?.name ?? null, taken: false };
}

/** The visitor's address, as reported by the proxy in front of the app. */
function visitorIp(): string | null {
  return clientIpFromHeaders((name) => getRequestHeader(name) ?? null);
}

/**
 * Public: the enrollment page needs no NectarPay account, so a merchant or a rep
 * on an iPad can check a coin before writing anything down.
 */
export const checkFastCoin = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ coinId: z.string().max(20) }).parse(d))
  .handler(async ({ data }): Promise<CoinCheck> => {
    const coinId = normalizeCoinId(data.coinId);
    if (!coinId) return { ok: false, message: "Coin IDs are exactly 6 letters or numbers." };
    const r = await lookupCoin(coinId);
    if (!r.ok) return r;
    const { coinTaken } = await import("@/lib/fast-enroll.server");
    const taken = await coinTaken(coinId).catch((err) => {
      console.error("coin-taken lookup failed", err);
      return false;
    });
    return { ...r, taken };
  });

const opt = (n: number) => z.string().trim().max(n).optional().transform((v) => v || null);
const Enroll = z.object({
  coinId: z.string().max(20),
  businessName: z.string().trim().min(1).max(120),
  contactName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(255),
  phone: opt(40),
  website: z.string().max(300).optional().default(""),
  description: opt(1000),
  category: opt(80),
  street: opt(200),
  city: opt(120),
  region: opt(120),
  postalCode: opt(20),
  country: opt(120),
  egivingOptIn: z.boolean(),
  companyUrl: z.string().max(200).optional().default(""),
}).merge(fastConsentSchema);

/**
 * Public: saves the enrollment as pending for an admin to review. The coin is
 * re-verified server-side — nothing the browser claims about the wallet is trusted —
 * and the address is recorded so one visitor can't fill the queue with submissions.
 */
export const submitFastEnrollment = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Enroll.parse(d))
  .handler(async ({ data }) => {
    const coinId = normalizeCoinId(data.coinId);
    if (!coinId) throw new Error("Coin IDs are exactly 6 letters or numbers.");
    const site = normalizeWebsite(data.website);
    if (!site.ok) throw new Error(site.message);
    const coin = await lookupCoin(coinId);
    if (!coin.ok) throw new Error(coin.message);

    const { coinTaken, enrollmentsFromIp } = await import("@/lib/fast-enroll.server");

    if (await coinTaken(coinId)) throw new Error("That coin is already assigned to another merchant.");

    if (honeypotFilled(data.companyUrl)) {
      // A script filled the field no person can see. Answer as if it worked, save nothing.
      return { id: "", coin_id: coinId, tsd_address: coin.address, live: false, emailed: false };
    }

    const ip = visitorIp();
    if (ip) {
      const recent = await enrollmentsFromIp(ip, ENROLL_IP_WINDOW_MIN).catch((err) => {
        console.error("enrollment throttle lookup failed", err);
        return 0;
      });
      if (!ipWithinLimit(recent, ENROLL_IP_MAX)) {
        throw new Error("Too many enrollments from here right now. Try again in a little while.");
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!parseSignatureDataUrl(data.signature)) throw new Error("Please add your signature.");
    const enrollmentId = crypto.randomUUID();
    const signaturePath = await storeFastSignature(enrollmentId, data.signature);
    if (!signaturePath) throw new Error("Couldn't save your signature. Please try again.");
    const { data: row, error } = await supabaseAdmin
      .from("fast_enrollments")
      .insert({
        id: enrollmentId,
        coin_id: coinId,
        tsd_address: coin.address,
        business_name: data.businessName,
        contact_name: data.contactName,
        email: data.email.toLowerCase(),
        phone: data.phone,
        website: site.value,
        business_description: data.description,
        category: data.category,
        street: data.street,
        city: data.city,
        region: data.region,
        postal_code: data.postalCode,
        country: data.country,
        egiving_opt_in: data.egivingOptIn,
        directory_opt_in: data.directoryOptIn,
        signature_path: signaturePath,
        signed_at: new Date().toISOString(),
        consent_record: fastConsentRecord(data.directoryOptIn),
        ip,
      })
      .select("id, coin_id, tsd_address")
      .single();
    if (error) {
      await removeFastSignature(signaturePath);
      if (error.code === "23505") throw new Error("That coin is already assigned to another merchant.");
      throw new Error("Couldn't save the enrollment.");
    }
    // The coin was verified twice above, so the sticker goes live right away.
    const { activateAndWelcome } = await import("@/lib/fast-welcome.server");
    const live = await activateAndWelcome(row.id);
    return { ...row, live: !!live.storeId, emailed: live.emailed };
  });

/** Admin only: the review queue for enrollments coming in from the public page. */
export const listFastEnrollments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data } = await context.supabase
      .from("fast_enrollments")
      .select(
        "id, coin_id, tsd_address, business_name, contact_name, email, phone, website, category, street, city, region, postal_code, country, egiving_opt_in, directory_opt_in, directory_approved_at, released_at, signature_path, signed_at, consent_record, status, ip, created_at, store_id, activated_at, welcome_sent_at, welcome_error",
      )
      .order("created_at", { ascending: false })
      .limit(200);
    return data ?? [];
  });

/** An administrator manages the starter store until the merchant claims an account. */
export const activateFastEnrollment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error: readError } = await supabaseAdmin.from("fast_enrollments").select("coin_id, tsd_address").eq("id", data.id).single();
    if (readError || !row) throw new Error("Enrollment not found.");
    const checked = await lookupCoin(row.coin_id);
    if (!checked.ok || checked.address !== row.tsd_address) throw new Error("Coin verification failed. Nothing activated.");
    const { activateAndWelcome } = await import("@/lib/fast-welcome.server");
    const live = await activateAndWelcome(data.id);
    if (!live.storeId) throw new Error("Activation failed. Nothing changed.");
    return { storeId: live.storeId, emailed: live.emailed };
  });

/**
 * Admin only: the merchant's signature image plus the exact agreement version
 * they ticked, kept for reference after the fact. The file itself stays in the
 * private bucket — this hands it to a caller already confirmed as an admin.
 */
export const fastEnrollmentSignature = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error: readError } = await supabaseAdmin
      .from("fast_enrollments")
      .select("signature_path, signed_at, consent_record")
      .eq("id", data.id)
      .single();
    if (readError || !row) throw new Error("Enrollment not found.");
    if (!row.signature_path) return { dataUrl: null, signedAt: null, consent: null };
    const dataUrl = await fastSignatureDataUrl(row.signature_path);
    if (!dataUrl) throw new Error("The signature file could not be read.");
    return { dataUrl, signedAt: row.signed_at, consent: row.consent_record ?? null };
  });

/** Privileged review, never ownership assigned from a submitted email. */
export const reviewFastEnrollment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), action: z.enum(["approve_directory", "release"]) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { data: mfa, error: mfaError } = await context.supabase.rpc("mfa_ok");
    if (mfaError || mfa !== true) throw new Error("Complete two-step verification before reviewing this enrollment.");
    const { starterManagerId } = await import("./fast-welcome.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("review_fast_enrollment", {
      _id: data.id, _action: data.action, _actor: context.userId, _manager: starterManagerId(),
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
