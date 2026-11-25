import { QrLookup } from "./qr-lookup";
import { verifyStickerSignature, stickerResponseSignature } from "./sticker-partner";
import { EGIVING_DISCOUNT_PCT, EGIVING_PROGRAM_ADDRESS } from "./egiving";

/**
 * Signed partner lookup for a scanned register/checkout QR. The QR only points
 * (sale id or address); store, Give status and discount always come from here.
 */
export async function handleQrLookup(request: Request) {
  const json = (body: unknown, status: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: "Request too large." }, 413);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: partners, error } = await supabaseAdmin.from("card_partners").select("id, name, secret, uses_legacy_secret, is_default, active");
  if (error) return json({ error: "Partner authentication unavailable." }, 503);
  const pid = request.headers.get("x-hme-partner");
  const partner = (partners ?? []).find((p) => p.active && (pid ? p.id === pid : p.is_default));
  const secret = partner && (partner.secret || (partner.uses_legacy_secret ? process.env["NFC_PAY_SECRET"] : undefined));
  if (!partner || !secret || !verifyStickerSignature(secret, raw, request.headers.get("x-hme-timestamp") ?? "", request.headers.get("x-hme-signature") ?? "")) return json({ error: "Invalid partner signature." }, 401);
  const signed = (body: unknown, status = 200) => {
    const text = JSON.stringify(body);
    const ts = String(Math.floor(Date.now() / 1000));
    return new Response(text, { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-HME-Timestamp": ts, "X-HME-Signature": stickerResponseSignature(secret, raw, text, ts) } });
  };
  let input: { request_id: string; invoice_id?: string; address?: string };
  try { input = QrLookup.parse(JSON.parse(raw)); }
  catch { return signed({ error: "Supply request_id plus invoice_id or address." }, 400); }

  const invoiceSelect =
    "id, store_id, status, fiat_amount, fiat_currency, chain, token_symbol, crypto_amount, address, expires_at, wallet_event, stores(name, website, business_logo_url, url_slug, egiving_enabled)";

  type LookupInvoice = {
    id: string;
    store_id: string;
    status: string;
    fiat_amount: number | string;
    fiat_currency: string;
    chain: string | null;
    token_symbol: string | null;
    crypto_amount: number | string | null;
    address: string | null;
    expires_at: string;
    wallet_event: string | null;
    stores: unknown;
  };

  let inv: LookupInvoice | null = null;
  if (input.invoice_id) {
    if (input.invoice_id === "demo") return signed({ request_id: input.request_id, error: "Sale not found." }, 404);
    const { data, error: invErr } = await supabaseAdmin
      .from("invoices")
      .select(invoiceSelect)
      .eq("id", input.invoice_id)
      .maybeSingle();
    if (invErr) return signed({ request_id: input.request_id, error: "Lookup unavailable." }, 503);
    inv = data as LookupInvoice | null;
  } else if (input.address) {
    // Plain address QR: fetch the open sale + store in a single query.
    const { data: open, error: e } = await supabaseAdmin
      .from("invoices")
      .select(invoiceSelect)
      .eq("address", input.address)
      .in("status", ["pending", "detected", "underpaid"])
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(2);
    if (e) return signed({ error: "Lookup unavailable." }, 503);
    if (open && open.length === 1) inv = open[0] as LookupInvoice;
    else if (!open?.length) {
      const { data: sticker } = await supabaseAdmin.from("fast_enrollments").select("coin_id").eq("tsd_address", input.address).eq("status", "activated").maybeSingle();
      if (sticker) return signed({ request_id: input.request_id, kind: "sticker", code: sticker.coin_id, next: "Call /api/public/v1/stickers/lookup with this code." });
      return signed({ request_id: input.request_id, error: "No open NectarPay sale for this address." }, 404);
    } else return signed({ request_id: input.request_id, error: "Several open sales use this address; scan the register's full code." }, 409);
  }

  if (!inv) return signed({ request_id: input.request_id, error: "Sale not found." }, 404);

  // Authenticated partner wallet just scanned this open sale — single atomic update
  // (1 DB trip instead of 5) so the POS switches to live progress without slowing the scan.
  if (!inv.wallet_event && (inv.status === "pending" || inv.status === "detected" || inv.status === "underpaid")) {
    await supabaseAdmin
      .from("invoices")
      .update({
        wallet_event: "paying",
        wallet_event_at: new Date().toISOString(),
        wallet_partner_name: partner.name,
      })
      .eq("id", inv.id)
      .is("wallet_event", null)
      .in("status", ["pending", "detected", "underpaid"]);
  }

  const st = (inv.stores ?? null) as { name: string; website: string | null; business_logo_url: string | null; url_slug: string | null; egiving_enabled: boolean | null } | null;
  const fiatAmount = Number(inv.fiat_amount);
  const egiving = st?.egiving_enabled
    ? (() => {
        const pct = EGIVING_DISCOUNT_PCT;
        const minimum = Math.round(fiatAmount * (1 - pct / 100) * 100) / 100;
        return {
          accepted: true as const,
          discountPct: pct,
          merchantMinimumUsd: minimum,
          discountUsd: Math.round((fiatAmount - minimum) * 100) / 100,
          program_address: EGIVING_PROGRAM_ADDRESS,
        };
      })()
    : { accepted: false as const };

  return signed({
    request_id: input.request_id, kind: "invoice", invoice_id: inv.id, status: inv.status,
    fiat_amount: fiatAmount, currency: inv.fiat_currency, chain: inv.chain, token_symbol: inv.token_symbol,
    crypto_amount: inv.crypto_amount == null ? null : Number(inv.crypto_amount), address: inv.address, expires_at: inv.expires_at,
    merchant: st ? { id: inv.store_id, name: st.name, website: st.website, logo_url: st.business_logo_url, slug: st.url_slug } : null,
    egiving,
    checkout_url: `https://app.nectar-pay.com/i/${inv.id}`,
  });
}
