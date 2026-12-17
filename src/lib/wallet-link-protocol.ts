// Canonical JSON used by the wallet-link signature protocol. Object keys are
// sorted recursively, arrays retain their order, and no whitespace is added.
// BeeKeeper signs these exact UTF-8 bytes with its TXC identity key.
export function canonicalizeWalletLinkPayload(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalizeWalletLinkPayload).join(",") + "]";
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return (
    "{" +
    keys
      .map(
        (key) =>
          JSON.stringify(key) +
          ":" +
          canonicalizeWalletLinkPayload((value as Record<string, unknown>)[key]),
      )
      .join(",") +
    "}"
  );
}
