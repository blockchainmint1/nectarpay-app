import { bumpPublicRate } from "./public-rate.server";
import { clientIpFromHeaders } from "./fast-enroll";
import {
  PUBLIC_START_LIMITS,
  publicStartAllowed,
  type PublicStartLimit,
} from "./public-start-limits";

export class PublicStartLimited extends Error {
  constructor(
    message = "Too many requests from this device. Please wait a few minutes and try again.",
  ) {
    super(message);
  }
}

/**
 * Counts one public call against a limit and refuses when the window is full.
 * `failOpen` lets a shopper-facing action proceed when the counter cannot be
 * read (a payment must not fail because a counter is down); actions that spend
 * credits leave it false and refuse instead.
 */
export async function limitPublicStart(
  limit: PublicStartLimit,
  subject: string,
  opts: { failOpen?: boolean } = {},
): Promise<void> {
  let count: number;
  try {
    count = await bumpPublicRate(
      `public_start_${limit}`,
      subject,
      PUBLIC_START_LIMITS[limit].windowSeconds,
    );
  } catch (err) {
    console.error(
      `[public-start] ${limit} counter failed`,
      err instanceof Error ? err.message : "unknown",
    );
    if (opts.failOpen) return;
    throw new PublicStartLimited(
      "This action is temporarily unavailable. Please try again in a moment.",
    );
  }
  if (!publicStartAllowed(limit, count)) throw new PublicStartLimited();
}

/** Visitor address for public counters; "unknown" when the proxy gave none. */
export function publicVisitorSubject(get: (name: string) => string | null): string {
  return clientIpFromHeaders(get) ?? "unknown";
}
