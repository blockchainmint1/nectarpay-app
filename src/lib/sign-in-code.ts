// Emailed sign-in codes: shared rules for the browser and the server.
export const SIGN_IN_CODE_WINDOW_SECONDS = 600;
export const SIGN_IN_CODE_MAX_PER_RECIPIENT = 3;
export const SIGN_IN_CODE_MAX_PER_ADDRESS = 10;

export type SignInCodeError = "ROBOT_CHECK" | "RATE_LIMITED" | "BLOCKED" | "UNDELIVERABLE" | "BAD_REQUEST" | "SEND_FAILED";
export type SignInCodeResult = { ok: true } | { ok: false; error: SignInCodeError };

/** Sign-in links may only return to NectarPay's own addresses, never one the caller names freely. */
const SIGN_IN_ORIGINS = [
  "https://app.nectar-pay.com",
];

/** Returns the link target, or null when the origin or path is not ours. */
export function signInRedirect(origin: string, path: string, allowLocal = false): string | null {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
  if (!SIGN_IN_ORIGINS.includes(origin) && !(allowLocal && local)) return null;
  // One leading slash only: "//host" and "/\host" leave the site, and control characters can hide either.
  if (!/^\/(?![/\\])[\x21-\x7e]*$/.test(path) || path.includes("\\") || path.length > 1000) return null;
  return `${origin}${path}`;
}

/** Wallet logins use a private placeholder address that no inbox owns; they never get an emailed code. */
export function isWalletLoginEmail(email: string): boolean {
  return /@(?:[a-z0-9-]+\.)*payhme\.local$/i.test(email.trim());
}

export function signInCodeAllowed(recipientCount: number, addressCount: number | null): boolean {
  if (recipientCount > SIGN_IN_CODE_MAX_PER_RECIPIENT) return false;
  // An unknown visitor address is never capped as one shared visitor; the recipient cap and robot check still apply.
  return addressCount === null || addressCount <= SIGN_IN_CODE_MAX_PER_ADDRESS;
}

export function signInCodeMessage(error: SignInCodeError): string {
  switch (error) {
    case "ROBOT_CHECK": return "The robot check didn't pass. Please try it again.";
    case "RATE_LIMITED": return "Too many codes requested. Please wait 10 minutes and try again.";
    case "BLOCKED": return "That email address can't be used here. Please use a regular inbox.";
    case "UNDELIVERABLE": return "We can't deliver email to that address. Try Google sign-in, or contact support.";
    case "BAD_REQUEST": return "Enter a valid email";
    case "SEND_FAILED": return "We couldn't send your code. Please try again in a moment.";
  }
}

/**
 * The code as it is shown in the email and on the sign-in screen: two equal
 * groups ("1234 5678"), so it is easy to read across and type. A code that is
 * not all digits, or not an even length, is returned unchanged. The sign-in
 * screens strip the space, so a pasted "1234 5678" works.
 */
export function formatSignInCode(code: string, separator = " "): string {
  const digits = code.trim();
  if (!/^\d{6,10}$/.test(digits) || digits.length % 2 !== 0) return digits;
  const half = digits.length / 2;
  return `${digits.slice(0, half)}${separator}${digits.slice(half)}`;
}
