// Pure checks for files and public counters. No server imports, so tests can use them.

/** A logo path is served only while a store still points at it. */
export function isCurrentStoreLogo(path: string, savedUrls: ReadonlyArray<string | null | undefined>): boolean {
  const wanted = `/api/public/store-logo/${path}`;
  return savedUrls.some((u) => {
    if (!u) return false;
    const bare = u.split(/[?#]/)[0] ?? "";
    return bare.endsWith(wanted);
  });
}

export const POS_RELEASE_MAX_BYTES = 200 * 1024 * 1024;

/** An Android app file is a ZIP archive: it starts with "PK\x03\x04". */
export function looksLikeApk(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export function posReleaseFileProblem(size: number, head: Uint8Array): string | null {
  if (size <= 0) return "The file is empty.";
  if (size > POS_RELEASE_MAX_BYTES) return "The file is larger than 200 MB.";
  if (!looksLikeApk(head)) return "That file is not an Android app (.apk).";
  return null;
}

export const LEAD_LIMITS = { perVisitor: 5, perVisitorWindowSec: 60 * 60, site: 100, siteWindowSec: 60 * 60 } as const;

/** Counts include this request. */
export function leadAllowed(mine: number, everyone: number): boolean {
  return mine <= LEAD_LIMITS.perVisitor && everyone <= LEAD_LIMITS.site;
}

export const AFFILIATE_CLICK_WINDOW_SEC = 60 * 60;

/** One visitor counts once per referral code per hour. */
export function affiliateClickCounts(hitsThisWindow: number): boolean {
  return hitsThisWindow === 1;
}
