// Pieces of the team-invitation email and its daily limit that must be exact.

export function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The `<li>` list of store names in a multi-store invitation. Names are merchant-typed text. */
export function inviteStoreListHtml(names: string[]): string {
  return names.map((n) => `<li>${escHtml(n)}</li>`).join("");
}

export type InviteQuotaRow = { allowed?: boolean | null; reason?: string | null; cap?: number | null };

/** Null when the invitation may go out; otherwise the refusal to show. Anything unclear refuses. */
export function inviteQuotaRefusal(row: InviteQuotaRow | null | undefined): string | null {
  if (row?.allowed === true) return null;
  if (row?.reason === "inviter") {
    return `You've reached today's limit of ${row.cap ?? 0} team invitations. Nothing was changed; invitations you already sent still work. Try again tomorrow.`;
  }
  if (row?.reason === "store") {
    return `One of these stores has reached today's limit of ${row.cap ?? 0} team invitations. Nothing was changed; invitations already sent still work. Try again tomorrow.`;
  }
  return "Team invitations aren't available for this store right now. Nothing was changed.";
}

/** Shown when the invitation was saved but its email did not go out. Never says "sent". */
export const INVITE_EMAIL_FAILED_MESSAGE =
  "The invitation was saved, but the email could not be sent. Try again in a few minutes. Today's invitation allowance was still used.";
