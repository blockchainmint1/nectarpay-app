// Plain-English alert text for risky account changes (security_events rows).
// Pure so wording and coverage are unit-tested.

export type SecurityEventKind =
  | "webhook_changed"
  | "admin_granted"
  | "store_admin_added"
  | "api_key_created"
  | "terminal_paired"
  | "code_lockout"
  | "payout_address_changed"
  | "payout_address_cancelled"
  | "card_partner_changed"
  | "fast_start_review"
  | "donation_feed_changed"
  | "donation_feed_stale"
  | "invoice_email_cap_warning"
  | "invoice_email_cap_reached";

export interface SecurityEventRow {
  kind: string;
  detail: Record<string, unknown> | null;
  created_at: string;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function describeSecurityEvent(
  e: SecurityEventRow,
  ctx: { storeName?: string | null; actorEmail?: string | null; subjectEmail?: string | null },
): { subject: string; lines: string[] } {
  const store = ctx.storeName ? `"${ctx.storeName}"` : "a store";
  const who = ctx.actorEmail ?? "an unknown account";
  const d = e.detail ?? {};
  const when = `When: ${new Date(e.created_at).toUTCString()}`;
  switch (e.kind as SecurityEventKind) {
    case "donation_feed_changed": {
      if (d.action === "added") {
        return {
          subject: "New charitable organization added to NectarGive",
          lines: [`Organization: ${s(d.name) ?? s(d.slug) ?? "New organization"}`, `Donation address: ${s(d.new_address) ?? "(none)"}`, d.active ? "Available immediately to shoppers." : "Not currently available to shoppers.", when, "Review Admin → Give if this was unexpected."],
        };
      }
      if (d.action === "list_removal_pending") {
        return {
          subject: "⚠️ Donation-list removals need your approval",
          lines: [`This update would remove ${Number(d.removed_count ?? 0)} organizations.`, `Across the last 24 hours: ${Number(d.rolling_removed_count ?? d.removed_count ?? 0)} of ${Number(d.baseline_total ?? 0)} organizations.`, "This update has not been applied. Review it in Admin → Give.", when],
        };
      }
      return {
        subject: "⚠️ Donation recipient safety update",
        lines: [`Action: ${s(d.action) ?? "changed"}`, `Organization: ${s(d.slug) ?? "donation list"}`, `Previous address: ${s(d.old_address) ?? "(none)"}`, `Proposed address: ${s(d.new_address) ?? "(none)"}`, `Activation: ${s(d.activates_at) ?? "See Admin → Give"}`, when, "Review Admin → Give if this was unexpected."],
      };
    }
    case "donation_feed_stale":
      return {
        subject: "⚠️ NectarGive donation list has not arrived in 24 hours",
        lines: [
          `Last good list: ${s(d.last_synced_at) ?? "never"}`,
          `Refused updates so far: ${Number(d.rejected_count ?? 0)}${d.last_rejected_status ? ` (last error ${Number(d.last_rejected_status)} at ${s(d.last_rejected_at) ?? "unknown time"})` : ""}`,
          ...(s(d.last_error) ? [`Last problem: ${s(d.last_error)}`] : []),
          "New or changed organizations will not reach shoppers until this is fixed.",
          when,
        ],
      };
    case "invoice_email_cap_warning":
      return {
        subject: `⚠️ ${store} used half its daily invoice-email allowance`,
        lines: [
          `Daily allowance: ${Number(d.cap ?? 0)} invoice emails`,
          "Half the allowance has been used today (UTC). Emails are still allowed within the remaining allowance.",
          "Review this store if this activity is unexpected.",
          when,
        ],
      };
    case "invoice_email_cap_reached":
      return {
        subject: `⚠️ ${store} hit its daily invoice-email limit`,
        lines: [
          `Limit: ${Number(d.cap ?? 0)} invoice emails per day`,
          "Further invoice emails from this store are blocked until tomorrow (UTC).",
          "A normal store rarely gets here. If it's new or unfamiliar, review it in Admin.",
          when,
        ],
      };
    case "fast_start_review":
      return {
        subject: "Fast Start enrollment reviewed",
        lines: [`Action: ${s(d.action) ?? "review"}`, `Coin: ${s(d.coin_id) ?? "unknown"}`, `Changed by: ${who}`, when],
      };
    case "webhook_changed":
      return {
        subject: `⚠️ Payment callback settings changed on ${store}`,
        lines: [
          `Changed by: ${who}`,
          `Callback link: ${s(d.old_url) ?? "(none)"} → ${s(d.new_url) ?? "(none)"}`,
          d.secret_changed ? "The callback signing secret was also changed." : "The signing secret was not changed.",
          when,
          "",
          "Whoever holds this secret can tell your website an order was paid. If this wasn't you, sign in and reset it.",
        ],
      };
    case "admin_granted":
      return {
        subject: "⚠️ New NectarPay platform admin",
        lines: [`Admin rights given to: ${ctx.subjectEmail ?? s(d.user_id) ?? "unknown"}`, `By: ${who}`, when],
      };
    case "store_admin_added":
      return {
        subject: `⚠️ New full-access team member on ${store}`,
        lines: [`Added: ${ctx.subjectEmail ?? s(d.user_id) ?? "unknown"}`, `By: ${who}`, when, "", "Full-access members can change wallet keys."],
      };
    case "api_key_created":
      return {
        subject: `New API key on ${store}`,
        lines: [`Key: ${s(d.label) ?? "(no name)"} (${s(d.prefix) ?? "?"}…)`, `Created by: ${who}`, when, "", "If this wasn't you, revoke it on the store's API keys page."],
      };
    case "terminal_paired":
      return {
        subject: `New payment terminal paired to ${store}`,
        lines: [`Terminal: ${s(d.label) ?? "(no name)"}${s(d.device_model) ? ` · ${s(d.device_model)}` : ""}`, when, "", "If you don't recognise it, revoke it on the store's Terminals page."],
      };
    case "code_lockout":
      return {
        subject: `⚠️ Wallet-key code guessed wrong 5 times on ${store}`,
        lines: [`Account: ${who}`, when, "", "Someone tried to change this store's wallet keys and failed the emailed code. The code is now locked."],
      };
    case "payout_address_changed":
      return d.scheduled
        ? {
            subject: `⚠️ Tap-to-pay payout address change on ${store}`,
            lines: [
              `Requested by: ${who}`,
              `Current: ${s(d.old_address) ?? "(none)"}`,
              `New: ${s(d.new_address) ?? "(none)"}`,
              `Takes over: ${s(d.activates_at) ? new Date(String(d.activates_at)).toUTCString() : "in 4 hours"}`,
              when,
              "",
              "Tap-to-pay USDC keeps going to the current address until then. If this wasn't you, sign in and cancel it on the store's Tap-to-Pay page.",
            ],
          }
        : {
            subject: `⚠️ Tap-to-pay payout address removed on ${store}`,
            lines: [`Removed by: ${who}`, `Was: ${s(d.old_address) ?? "(none)"}`, when],
          };
    case "payout_address_cancelled":
      return {
        subject: `Tap-to-pay payout address change cancelled on ${store}`,
        lines: [`Cancelled by: ${who}`, when, "", "The current payout address stays."],
      };
    case "card_partner_changed": {
      const action = s(d.action) ?? "updated";
      const partner = s(d.name) ?? s(d.partner_id) ?? "a wallet partner";
      const fp = s(d.fingerprint);
      return {
        subject: `⚠️ Wallet partner ${action}: ${partner}`,
        lines: [
          `Partner: ${partner}`,
          `Changed by: ${who}`,
          d.secret_changed
            ? `Signing key was replaced${fp ? ` (fingerprint ${fp})` : ""}.`
            : "Signing key was not changed.",
          when,
          "",
          "If this wasn't expected, check Admin → Give right away.",
        ],
      };
    }
    default:
      return { subject: `Security event on ${store}`, lines: [`Type: ${e.kind}`, `By: ${who}`, when] };
  }
}

/** Store owners hear about their own store's events; admins hear about everything. */
export function ownerShouldHear(kind: string): boolean {
  return kind !== "admin_granted" && kind !== "card_partner_changed" && kind !== "fast_start_review" && kind !== "donation_feed_changed" && kind !== "donation_feed_stale" && kind !== "invoice_email_cap_reached" && kind !== "invoice_email_cap_warning";
}
