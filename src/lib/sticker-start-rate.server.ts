import { bumpPublicRate } from "./public-rate.server";
import { STICKER_START_LIMITS, stickerStartAllowed } from "./sticker-start-policy";

export class StickerStartLimited extends Error {
  constructor() { super("Too many payment starts. Please wait a few minutes before trying again."); }
}

export async function checkStickerStartRate(subject: string, code?: string) {
  // Code budgets run only after the cheap busy check. Repeated busy requests
  // must not consume a merchant's shared budget and extend the lock artificially.
  const count = await bumpPublicRate(code ? "sticker_start_code" : "sticker_start_visitor", code ?? subject, STICKER_START_LIMITS.windowSeconds);
  if (!stickerStartAllowed(count, code ? STICKER_START_LIMITS.code : STICKER_START_LIMITS.visitor)) throw new StickerStartLimited();
}