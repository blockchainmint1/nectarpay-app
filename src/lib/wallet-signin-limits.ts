import { clientIpFromHeaders } from "./fast-enroll";

// Limits on wallet sign-in per visitor address. A new wallet is an instant
// account with no email and no robot check, so new accounts are capped.
export const WALLET_CHALLENGE_WINDOW_SECONDS = 600;
export const WALLET_CHALLENGE_MAX_PER_WINDOW = 30;
export const WALLET_SIGNUP_WINDOW_SECONDS = 86_400;
export const WALLET_SIGNUP_MAX_PER_WINDOW = 1;

/**
 * Visitor address as the front door reports it. The proxy (Cloudflare on the
 * old host, Caddy on the self-hosted one) deletes client-supplied address
 * headers and writes its own, so the first forwarded hop is trustworthy there.
 * "unknown" only when no address header is present at all.
 */
export function walletVisitorAddress(get: (name: string) => string | null): string {
  return clientIpFromHeaders(get) ?? "unknown";
}

export function walletChallengeAllowed(countInWindow: number): boolean {
  return countInWindow <= WALLET_CHALLENGE_MAX_PER_WINDOW;
}

export function newWalletAccountAllowed(countInWindow: number): boolean {
  return countInWindow <= WALLET_SIGNUP_MAX_PER_WINDOW;
}
