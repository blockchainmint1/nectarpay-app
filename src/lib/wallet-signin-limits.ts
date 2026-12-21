// Limits on wallet sign-in per visitor address. A new wallet is an instant
// account with no email and no robot check, so new accounts are capped.
export const WALLET_CHALLENGE_WINDOW_SECONDS = 600;
export const WALLET_CHALLENGE_MAX_PER_WINDOW = 30;
export const WALLET_SIGNUP_WINDOW_SECONDS = 86_400;
export const WALLET_SIGNUP_MAX_PER_WINDOW = 3;

/** Trusted visitor address set by the hosting edge; never a client-supplied forwarding list. */
export function walletVisitorAddress(get: (name: string) => string | null): string {
  return get("cf-connecting-ip")?.trim() || "unknown";
}

export function walletChallengeAllowed(countInWindow: number): boolean {
  return countInWindow <= WALLET_CHALLENGE_MAX_PER_WINDOW;
}

export function newWalletAccountAllowed(countInWindow: number): boolean {
  return countInWindow <= WALLET_SIGNUP_MAX_PER_WINDOW;
}
