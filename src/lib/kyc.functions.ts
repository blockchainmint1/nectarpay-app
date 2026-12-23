// KYC / fraud-check server functions.
//
// Privacy posture: we NEVER store buyer PII (names, documents, selfies).
// Only pass/fail outcomes, opaque provider reference IDs, wallet sanctions
// flags, numeric risk scores, and country codes are persisted.

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { getRequestHeader } from "@tanstack/react-start/server";
import { basicScreeningStatus, effectiveScreeningLevel } from "./checkout-safety";

// OFAC / comprehensively-sanctioned country ISO-3166-1 alpha-2 codes.
const SANCTIONED_COUNTRIES = new Set([
  "CU", "IR", "KP", "SY", // comprehensive
  "RU", "BY",             // sectoral / extensive
]);

const PROVIDER_LABELS: Record<string, string> = {
  none: "None",
  sumsub: "Sumsub",
  persona: "Persona",
  didit: "Didit",
  veriff: "Veriff",
};

// ---------- Public: invoice KYC requirement ----------

export const getInvoiceKycRequirement = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ invoiceId: z.string().min(8) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inv } = await supabaseAdmin
      .from("invoices")
      .select("id, store_id, fiat_amount, fiat_currency, kyc_level_override, kyc_status, kyc_reference")
      .eq("id", data.invoiceId)
      .maybeSingle();
    if (!inv) return { found: false as const };

    const { data: store } = await supabaseAdmin
      .from("stores")
      .select(
        "kyc_level, kyc_threshold_usd, kyc_basic_checks, kyc_basic_require_email, kyc_advanced_provider",
      )
      .eq("id", inv.store_id)
      .maybeSingle();
    if (!store) return { found: false as const };

    const level = effectiveScreeningLevel(inv, store);

    return {
      found: true as const,
      level,
      status: inv.kyc_status,
      reference: inv.kyc_reference,
      basicChecks: store.kyc_basic_checks ?? [],
      requireEmail: store.kyc_basic_require_email,
      advancedProvider: store.kyc_advanced_provider,
      providerLabel: PROVIDER_LABELS[store.kyc_advanced_provider] ?? store.kyc_advanced_provider,
    };
  });

// ---------- Public: basic check (sanctions + risk + geo) ----------

const BasicInput = z.object({
  invoiceId: z.string().min(8),
  walletAddress: z.string().min(20).max(128).optional(),
  email: z.string().email().max(255).optional(),
});

export const runBasicKyc = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => BasicInput.parse(d))
  .handler(async ({ data, context }) => {
    const ip = getRequestHeader("cf-connecting-ip") ?? null;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inv } = await supabaseAdmin
      .from("invoices")
      .select("id, store_id, status, expires_at, kyc_status, kyc_level_override, fiat_amount")
      .eq("id", data.invoiceId)
      .maybeSingle();
    if (!inv) throw new Error("Invoice not found");
    // Only an open, unexpired sale that hasn't already passed screening can be
    // (re)checked — a decided result can't be overwritten by someone else.
    if (inv.status !== "pending" || new Date(inv.expires_at).getTime() < Date.now()) {
      throw new Error("This invoice is no longer open.");
    }
    if (inv.kyc_status === "passed") throw new Error("Verification already completed.");

    const { data: store } = await supabaseAdmin
      .from("stores")
      .select("kyc_level, kyc_threshold_usd, kyc_basic_checks, kyc_basic_require_email")
      .eq("id", inv.store_id)
      .maybeSingle();
    if (!store) throw new Error("Merchant screening settings unavailable.");
    if (effectiveScreeningLevel(inv, store) !== "basic") throw new Error("Basic screening cannot satisfy this invoice’s verification policy.");
    // Each run calls outside screening services and writes an audit row.
    {
      const { limitPublicStart } = await import("@/lib/public-start-rate.server");
      await limitPublicStart("kycInvoice", inv.id);
    }
    const checks: string[] = store.kyc_basic_checks ?? ["sanctions", "risk", "geo"];

    // 1. Sanctions screen (Chainalysis free public API)
    let sanctionsFlag: boolean | null = null;
    if (checks.includes("sanctions") && data.walletAddress) {
      try {
        const res = await fetch(`https://public.chainalysis.com/api/v1/address/${encodeURIComponent(data.walletAddress)}`, {
          headers: { Accept: "application/json" },
        });
        if (res.ok) {
          const json = (await res.json()) as { identifications?: unknown[] };
          sanctionsFlag = Array.isArray(json.identifications) ? json.identifications.length > 0 : null;
        }
      } catch { /* ignore network error; treat as inconclusive */ }
    }

    // 2. Wallet risk score (GoPlus free API — EVM + Solana)
    let riskScore: number | null = null;
    let riskLabel: string | null = null;
    if (checks.includes("risk") && data.walletAddress) {
      try {
        const url = `https://api.gopluslabs.io/api/v1/address_security/${encodeURIComponent(data.walletAddress)}?chain_id=1`;
        const res = await fetch(url, { headers: { Accept: "application/json" } });
        if (res.ok) {
          const json = (await res.json()) as { code?: number; result?: Record<string, string> };
          const flags = json.result ?? {};
          // Sum of "1" values across known risk fields → simple 0-100ish score.
          const risky = Object.entries(flags).filter(([, v]) => v === "1");
          if (json.code === 1 && Object.keys(flags).length > 0) riskScore = Math.min(100, risky.length * 20);
          if (risky.length > 0) riskLabel = risky.map(([k]) => k).slice(0, 3).join(", ");
        }
      } catch { /* ignore */ }
    }

    // 3. Geo block (best-effort via Cloudflare header or ipapi.co fallback)
    let countryCode: string | null = getRequestHeader("cf-ipcountry")?.toUpperCase() ?? null;
    let ipBlocked = false;
    if (checks.includes("geo")) {
      if (!countryCode && ip) {
        try {
          const r = await fetch(`https://ipapi.co/${ip}/country/`);
          if (r.ok) countryCode = (await r.text()).trim().slice(0, 2).toUpperCase();
        } catch { /* ignore */ }
      }
      if (countryCode && SANCTIONED_COUNTRIES.has(countryCode)) ipBlocked = true;
    }

    const status = basicScreeningStatus({ checks, ...(data.walletAddress ? { walletAddress: data.walletAddress } : {}), ...(data.email ? { email: data.email } : {}),
      requireEmail: store.kyc_basic_require_email, sanctionsFlag, riskScore, countryCode, ipBlocked });

    const { error: auditError } = await supabaseAdmin.from("kyc_verifications").insert({
      invoice_id: inv.id,
      level: "basic",
      provider: "none",
      status,
      wallet_address: data.walletAddress ?? null,
      sanctions_flag: sanctionsFlag,
      risk_score: riskScore,
      risk_label: riskLabel,
      country_code: countryCode,
      ip_blocked: ipBlocked,
      email_verified: null,
    });

    if (auditError) throw new Error("Could not record verification.");
    let update = supabaseAdmin.from("invoices").update({ kyc_status: status })
      .eq("id", inv.id).eq("status", "pending").gt("expires_at", new Date().toISOString());
    update = inv.kyc_status === null ? update.is("kyc_status", null) : update.eq("kyc_status", inv.kyc_status);
    const { data: updated, error: updateError } = await update.select("id");
    if (updateError || !updated?.length) throw new Error("Invoice changed during verification. Please reload.");

    return {
      status,
      sanctionsFlag,
      riskScore,
      riskLabel,
      countryCode,
      ipBlocked,
      reasons: [
        sanctionsFlag === true ? "Wallet appears on a sanctions list." : null,
        riskScore != null && riskScore >= 60 ? `Wallet risk score ${riskScore}/100 (${riskLabel}).` : null,
        ipBlocked ? `Payments from ${countryCode} are blocked by this merchant.` : null,
        store.kyc_basic_require_email && !data.email ? "Email required." : null,
        status === "pending" ? "Verification is incomplete. Required checks must finish successfully; please retry." : null,
      ].filter(Boolean) as string[],
    };
  });

// ---------- Public: advanced KYC handoff (BYO provider) ----------
//
// Provider integration is incomplete. Fail without reading keys, creating
// references, writing screening state, or sending a shopper to a stub URL.
const AdvancedInput = z.object({ invoiceId: z.string().min(8), returnUrl: z.string().url() });
export const startAdvancedKyc = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => AdvancedInput.parse(d))
  .handler(async (): Promise<{ redirectUrl: string; reference: string }> => {
    throw new Error("Advanced identity verification is not available yet. Please contact the merchant.");
  });

// ---------- Authenticated: store KYC settings ----------

const SaveSettingsInput = z.object({
  storeId: z.string().uuid(),
  kycLevel: z.enum(["none", "basic", "advanced"]),
  kycThresholdUsd: z.number().nonnegative().nullable(),
  kycBasicChecks: z.array(z.enum(["sanctions", "risk", "geo"])),
  kycBasicRequireEmail: z.boolean(),
  kycAdvancedProvider: z.enum(["none", "sumsub", "persona", "didit", "veriff"]),
  // undefined = leave existing secret unchanged; null = clear it; string = set new value
  kycAdvancedApiKey: z.string().max(512).nullable().optional(),
  kycAdvancedAppToken: z.string().max(512).nullable().optional(),
});

export const saveStoreKycSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveSettingsInput.parse(d))
  .handler(async ({ data, context }) => {
    const { assertStoreSecretAccess } = await import("@/lib/store-secret-access.functions");
    await assertStoreSecretAccess(context.supabase, data.storeId);
    const update: {
      kyc_level: typeof data.kycLevel;
      kyc_threshold_usd: number | null;
      kyc_basic_checks: string[];
      kyc_basic_require_email: boolean;
      kyc_advanced_provider: typeof data.kycAdvancedProvider;
      kyc_advanced_api_key?: string | null;
      kyc_advanced_app_token?: string | null;
    } = {
      kyc_level: data.kycLevel,
      kyc_threshold_usd: data.kycThresholdUsd,
      kyc_basic_checks: data.kycBasicChecks,
      kyc_basic_require_email: data.kycBasicRequireEmail,
      kyc_advanced_provider: data.kycAdvancedProvider,
    };
    if (data.kycAdvancedApiKey !== undefined) update.kyc_advanced_api_key = data.kycAdvancedApiKey;
    if (data.kycAdvancedAppToken !== undefined) update.kyc_advanced_app_token = data.kycAdvancedAppToken;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("stores")
      .update(update)
      .eq("id", data.storeId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const getStoreKycSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ storeId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    // Verify ownership using the user-scoped client (RLS enforced).
    const { data: own, error: ownErr } = await context.supabase
      .from("stores")
      .select("id")
      .eq("id", data.storeId)
      .maybeSingle();
    if (ownErr) throw new Error(ownErr.message);
    if (!own) throw new Error("Store not found");
    // Screening rules are visible only to people who can change them.
    const { assertStoreSecretAccess } = await import("@/lib/store-secret-access.functions");
    await assertStoreSecretAccess(context.supabase, data.storeId);

    // Read sensitive columns via admin, but never return the raw secrets
    // to the client. Only return "is it set" booleans.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: store, error } = await supabaseAdmin
      .from("stores")
      .select(
        "kyc_level, kyc_threshold_usd, kyc_basic_checks, kyc_basic_require_email, kyc_advanced_provider, kyc_advanced_api_key, kyc_advanced_app_token",
      )
      .eq("id", data.storeId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!store) return null;
    return {
      kyc_level: store.kyc_level,
      kyc_threshold_usd: store.kyc_threshold_usd,
      kyc_basic_checks: store.kyc_basic_checks,
      kyc_basic_require_email: store.kyc_basic_require_email,
      kyc_advanced_provider: store.kyc_advanced_provider,
      kyc_advanced_api_key_set: Boolean(store.kyc_advanced_api_key),
      kyc_advanced_app_token_set: Boolean(store.kyc_advanced_app_token),
    };
  });
