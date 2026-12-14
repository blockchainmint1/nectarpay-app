// Public, unauthenticated invoice lookup for the customer-facing checkout page.
// Returns only safe DTO fields — never owner_id, never webhook secrets.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { assertNoInvoicePayments } from "./invoice-payment-safety";

const InputSchema = z.object({ id: z.string().min(4).max(64) });

export interface CheckoutPaymentOption {
  /** Chain key (e.g. "eth", "tron"). */
  chain: string;
  /** Token symbol if this option is a stablecoin (e.g. "USDC"), null for native. */
  tokenSymbol: string | null;
  /** Stable id used in selectInvoiceChain — "chain" or "chain:SYMBOL". */
  key: string;
  /** Display label e.g. "Ethereum" or "USDC on Base". */
  label: string;
}

export const getPublicInvoice = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data }) => {
    const { readPublicInvoice } = await import("./checkout.server");
    return readPublicInvoice(data);
  });



// Customer-side payment picker. Accepts either a bare chain key ("eth") or
// a chain+token combo ("eth:USDC"). Derives the receiving address + quote
// on demand.
const SelectSchema = z.object({
  id: z.string().min(4).max(64),
  /** "chain" or "chain:SYMBOL" */
  option: z.string().min(2).max(32),
});


export const selectInvoiceChain = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => SelectSchema.parse(d))
  .handler(async ({ data }) => {
    const { selectPublicInvoiceChain } = await import("./checkout.server");
    return selectPublicInvoiceChain(data);
  });

// Reset selection so the customer can re-pick. Only allowed while pending
// and before any transaction has been observed.
const ClearSchema = z.object({ id: z.string().min(4).max(64) });
export const clearInvoiceChain = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ClearSchema.parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inv, error } = await supabaseAdmin
      .from("invoices")
      .select("id, status, expires_at, chain, token_symbol")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!inv) throw new Error("Invoice not found.");
    const { data: stickerGuard, error: guardError } = await supabaseAdmin.from("sticker_invoice_guards").select("invoice_id").eq("invoice_id", inv.id).maybeSingle();
    if (guardError) throw new Error("Could not verify invoice type.");
    if (stickerGuard) throw new Error("Sticker payments are fixed to TSD on TEXITcoin.");
    if (inv.status !== "pending") throw new Error("Invoice is no longer pending.");
    if (new Date(inv.expires_at).getTime() < Date.now()) {
      throw new Error("Invoice has expired.");
    }
    const activity = await supabaseAdmin
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("invoice_id", inv.id);
    assertNoInvoicePayments(activity);
    let update = supabaseAdmin
      .from("invoices")
      .update({
        chain: null,
        token_symbol: null,
        address: null,
        crypto_amount: null,
        rate: null,
        derivation_index: null,
        address_index: null,
      })
      .eq("id", inv.id).eq("status", "pending").gt("expires_at", new Date().toISOString());
    update = inv.chain === null ? update.is("chain", null) : update.eq("chain", inv.chain);
    update = inv.token_symbol === null ? update.is("token_symbol", null) : update.eq("token_symbol", inv.token_symbol);
    const { data: updated, error: updErr } = await update.select("id");
    if (updErr || !updated?.length) throw new Error("Invoice changed during selection. Please reload.");
    return { ok: true as const };
  });
