// Public, aggregate-only DTO for BeeKeeper's "where did my sales land?" hint.
// No invoice, customer, amount or transaction fields belong in this module.
export const WALLET_SALES_WIRE_ORDER = [
  "EVM",
  "BTC",
  "TXC",
  "ISK",
  "LTC",
  "DOGE",
  "BCH",
  "DASH",
  "TRX",
  "SOL",
] as const;

export type WalletSalesWireChain = (typeof WALLET_SALES_WIRE_ORDER)[number];

const DB_TO_WIRE: Record<string, WalletSalesWireChain> = {
  eth: "EVM",
  base: "EVM",
  bsc: "EVM",
  zcu: "EVM",
  btc: "BTC",
  txc: "TXC",
  isk: "ISK",
  ltc: "LTC",
  doge: "DOGE",
  bch: "BCH",
  dash: "DASH",
  tron: "TRX",
  sol: "SOL",
};

export const WALLET_SALES_DB_CHAINS: Record<WalletSalesWireChain, string[]> = {
  EVM: ["eth", "base", "bsc", "zcu"],
  BTC: ["btc"],
  TXC: ["txc"],
  ISK: ["isk"],
  LTC: ["ltc"],
  DOGE: ["doge"],
  BCH: ["bch"],
  DASH: ["dash"],
  TRX: ["tron"],
  SOL: ["sol"],
};

export function walletSalesWireChain(chain: string): WalletSalesWireChain | null {
  return DB_TO_WIRE[chain] ?? null;
}

export interface WalletSalesChainRow {
  chain: WalletSalesWireChain;
  paid_count: number;
  highest_paid_index: number | null;
  highest_paid_address: string | null;
}

export interface WalletSalesReply {
  linked: boolean;
  chains: WalletSalesChainRow[];
}

export interface WalletSalesAggregate {
  paid_count: number;
  highest_paid_index: number | null;
  highest_paid_address: string | null;
}

export function emptyWalletSalesAggregate(): WalletSalesAggregate {
  return { paid_count: 0, highest_paid_index: null, highest_paid_address: null };
}

/** Combine independent stores without ever adding a second row for one wire key. */
export function mergeWalletSalesAggregate(
  current: WalletSalesAggregate,
  next: WalletSalesAggregate,
): WalletSalesAggregate {
  const nextIndex = next.highest_paid_index;
  const currentIndex = current.highest_paid_index;
  const useNextAddress =
    nextIndex !== null && (currentIndex === null || nextIndex > currentIndex);
  return {
    paid_count: current.paid_count + next.paid_count,
    highest_paid_index: useNextAddress ? nextIndex : currentIndex,
    highest_paid_address: useNextAddress
      ? next.highest_paid_address
      : current.highest_paid_address,
  };
}
