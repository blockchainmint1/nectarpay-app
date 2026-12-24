// Pure limits for public (no sign-in) actions that create rows or spend
// third-party credits. No server imports, so tests can use them.
//
// Each entry: how many calls one subject may make inside the window. Counts
// include the current call, so `allowed(count)` is `count <= max`.
//
// A "visitor" is a network address, and a whole shop or congregation shares
// one behind its Wi-Fi. Limits on things real crowds do at once (paying a
// link, tapping a card at the till) are sized for that crowd: they stop a
// flood, not a busy Sunday.
export const PUBLIC_START_LIMITS = {
  /** Virtual-terminal links: one network address starting payments (a giving link on shared Wi-Fi counts as one). */
  terminalVisitor: { max: 120, windowSeconds: 10 * 60 },
  /** Virtual-terminal links: all visitors of one link. */
  terminalLink: { max: 1500, windowSeconds: 60 * 60 },
  /** Terminal Kit checkout: one visitor placing orders. */
  kitVisitor: { max: 5, windowSeconds: 60 * 60 },
  /** "Alert me about merchants near me" sign-ups: one visitor. */
  merchantAlertVisitor: { max: 5, windowSeconds: 60 * 60 },
  /** Tangem tap-to-pay intents: one network address, i.e. every till in one shop (each builds a transaction through the RPC). */
  tangemVisitor: { max: 120, windowSeconds: 10 * 60 },
  /** Tangem tap-to-pay intents: one invoice. */
  tangemInvoice: { max: 10, windowSeconds: 10 * 60 },
  /** Basic shopper screening: one invoice (each run calls outside services). */
  kycInvoice: { max: 5, windowSeconds: 10 * 60 },
  /** Wallet-link status and sales lookups: one visitor, counted before the signature is checked. */
  walletLinkVisitor: { max: 60, windowSeconds: 10 * 60 },
} as const;

export type PublicStartLimit = keyof typeof PUBLIC_START_LIMITS;

export function publicStartAllowed(limit: PublicStartLimit, countInWindow: number): boolean {
  return countInWindow <= PUBLIC_START_LIMITS[limit].max;
}
