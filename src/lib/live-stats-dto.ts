// The public "recent sales" row. It deliberately carries no NectarPay sale ID:
// that ID opens the sale's checkout page, so it must not appear in a public feed.

export type PublicRecentSale = {
  created_at: string;
  chain: string | null;
  token: string | null;
  crypto_amount: number | null;
  fiat_amount: number;
  fiat_currency: string;
  country: string | null;
  city: string | null;
  tx_hash: string | null;
};

type SaleRow = {
  created_at: string;
  chain: string | null;
  token_symbol: string | null;
  crypto_amount: number | string | null;
  fiat_amount: number | string | null;
  fiat_currency: string;
  transactions?: Array<{ tx_hash: string }> | null;
};

export function toPublicRecentSale(row: SaleRow, country: string | null): PublicRecentSale {
  return {
    created_at: row.created_at,
    chain: row.chain,
    token: row.token_symbol,
    crypto_amount: row.crypto_amount === null ? null : Number(row.crypto_amount),
    fiat_amount: Number(row.fiat_amount ?? 0),
    fiat_currency: row.fiat_currency,
    country,
    city: null,
    tx_hash: row.transactions?.[0]?.tx_hash ?? null,
  };
}

/** Stable list key for a public row now that it has no ID. */
export function recentSaleKey(sale: Pick<PublicRecentSale, "created_at" | "tx_hash">, index: number): string {
  return `${sale.created_at}:${sale.tx_hash ?? `row-${index}`}`;
}
