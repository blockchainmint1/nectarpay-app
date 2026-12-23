// Pure limits for public (no sign-in) actions that create rows or spend
// third-party credits. No server imports, so tests can use them.
//
// Each entry: how many calls one subject may make inside the window. Counts
// include the current call, so `allowed(count)` is `count <= max`.
export const PUBLIC_START_LIMITS = {
  /** Virtual-terminal links: one visitor starting payments. */
  terminalVisitor: { max: 20, windowSeconds: 10 * 60 },
  /** Virtual-terminal links: all visitors of one link. */
  terminalLink: { max: 200, windowSeconds: 60 * 60 },
  /** Terminal Kit checkout: one visitor placing orders. */
  kitVisitor: { max: 5, windowSeconds: 60 * 60 },
  /** "Alert me about merchants near me" sign-ups: one visitor. */
  merchantAlertVisitor: { max: 5, windowSeconds: 60 * 60 },
  /** Tangem tap-to-pay intents: one visitor (each builds a transaction through the RPC). */
  tangemVisitor: { max: 30, windowSeconds: 10 * 60 },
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
