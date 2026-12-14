/** Client-safe decisions shared by public payment handlers and their UI. */
export function publicAmountAllowed(amount: number, terminal: {
  allow_custom_amount: boolean; preset_amounts: readonly (number | string)[] | null;
  min_amount: number | string; max_amount: number | string;
}) {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isFinite(amount) && rounded > 0 && rounded >= Number(terminal.min_amount)
    && rounded <= Number(terminal.max_amount)
    && (terminal.allow_custom_amount || (terminal.preset_amounts ?? []).some(preset => Number(preset) === rounded));
}

export function assertCheckoutContactAllowed(invoice: {
  status: string; expires_at: string; customer_email: string | null; buyer_email: string | null;
}, email: string, now = Date.now()) {
  const paid = ["confirmed", "overpaid"].includes(invoice.status);
  if (!paid && (!["pending", "detected", "underpaid"].includes(invoice.status) || Date.parse(invoice.expires_at) <= now)) throw new Error("This invoice is closed.");
  if (invoice.customer_email && invoice.customer_email.toLowerCase() !== email) throw new Error("A receipt email has already been saved for this invoice.");
  if (invoice.buyer_email && invoice.buyer_email.toLowerCase() !== email) throw new Error("Use the email associated with this invoice.");
  if (paid && !invoice.customer_email && !invoice.buyer_email) throw new Error("For privacy, a receipt email must be saved before payment. Please contact the merchant for a receipt.");
  return paid;
}

export type ScreeningLevel = "none" | "basic" | "advanced";
export function effectiveScreeningLevel(invoice: { kyc_level_override: ScreeningLevel | null; fiat_amount: number | string }, store: { kyc_level: ScreeningLevel; kyc_threshold_usd: number | string | null }): ScreeningLevel {
  const level = invoice.kyc_level_override ?? store.kyc_level;
  return level === "none" && store.kyc_threshold_usd != null && Number(invoice.fiat_amount) >= Number(store.kyc_threshold_usd) ? "basic" : level;
}

export function basicScreeningStatus(input: {
  checks: readonly string[]; walletAddress?: string | undefined; requireEmail: boolean; email?: string | undefined;
  sanctionsFlag: boolean | null; riskScore: number | null; countryCode: string | null; ipBlocked: boolean;
}): "passed" | "failed" | "pending" {
  if (input.sanctionsFlag === true || (input.riskScore != null && input.riskScore >= 60) || input.ipBlocked) return "failed";
  if ((input.requireEmail && !input.email)
    || (input.checks.some(check => check === "sanctions" || check === "risk") && !input.walletAddress)
    || (input.checks.includes("sanctions") && input.sanctionsFlag === null)
    || (input.checks.includes("risk") && input.riskScore === null)
    || (input.checks.includes("geo") && (!/^[A-Z]{2}$/.test(input.countryCode ?? "") || ["XX", "T1"].includes(input.countryCode ?? "")))) return "pending";
  return "passed";
}
