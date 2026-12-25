import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink, HeartHandshake, Loader2 } from "lucide-react";

import { getGiveOverview } from "@/lib/give-overview.functions";
import { GIVE_RANGES, UNNAMED_CAUSE, type GiveRange, type GiveSale } from "@/lib/give-shares";
import { TXC_NETWORK } from "@/lib/chains/networks";
import { formatDateTime } from "@/lib/timezone";
import { useMyTimeZone } from "@/lib/use-timezone";
import { CsvButton, Empty, Panel, Tile } from "@/components/reports/report-ui";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/give")({
  head: () => ({
    meta: [
      { title: "Give · Nectar-PAY" },
      {
        name: "description",
        content: "Your Give sales and the causes your customers supported through your store.",
      },
    ],
  }),
  component: GivePage,
});

const th = "py-2 pr-4";
const num = "py-2.5 pr-4 text-right font-mono tabular-nums";
// Give sales are paid in TSD, which is one US dollar each.
const usd = (n: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n);
const price = (n: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function causeNames(s: GiveSale): string {
  if (!s.split) return "";
  return s.split.recipients.map((r) => r.name ?? UNNAMED_CAUSE).join("; ");
}

function GivePage() {
  const [range, setRange] = useState<GiveRange>("90d");
  const [storeId, setStoreId] = useState<string>("all");
  const { zone } = useMyTimeZone();
  const load = useServerFn(getGiveOverview);

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["give-overview", range, storeId],
    queryFn: () => load({ data: { range, storeId: storeId === "all" ? null : storeId } }),
    // While some sales are still being read from the blockchain, ask again.
    refetchInterval: (q) =>
      (q.state.data?.summary.pending ?? 0) > 0 && q.state.dataUpdateCount < 40 ? 4000 : false,
  });

  const s = data?.summary;
  const rangeLabel = GIVE_RANGES.find((r) => r.key === range)?.label.toLowerCase() ?? "";

  return (
    <div className="mx-auto max-w-[90rem] px-4 py-10 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <HeartHandshake className="h-6 w-6 text-primary" /> Give
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sales your customers paid through Give, and the causes that money supported.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={storeId} onValueChange={setStoreId}>
            <SelectTrigger className="w-56" aria-label="Store">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stores</SelectItem>
              {(data?.stores ?? []).map((st) => (
                <SelectItem key={st.id} value={st.id}>
                  {st.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={range} onValueChange={(v) => setRange(v as GiveRange)}>
            <SelectTrigger className="w-44" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GIVE_RANGES.map((r) => (
                <SelectItem key={r.key} value={r.key}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <Empty>Loading your Give sales…</Empty>
      ) : error || !data || !s ? (
        <Empty>We couldn't load your Give sales. Please try again.</Empty>
      ) : (
        <div className="mt-8 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile
              label="Give sales"
              value={String(s.sales)}
              sub={`${usd(s.salesTotal)} in sales, ${rangeLabel}`}
            />
            <Tile
              label="Sent to causes"
              value={usd(s.given)}
              sub={`${s.causes.length} cause${s.causes.length === 1 ? "" : "s"} supported`}
            />
            <Tile label="Give program" value={usd(s.program)} sub="the program's share" />
            <Tile label="You received" value={usd(s.received)} sub="in TSD" />
          </div>

          {s.pending > 0 && (
            <p
              className="flex items-center gap-2 rounded-lg border border-border bg-card/50 px-4 py-3 text-sm text-muted-foreground"
              role="status"
            >
              {isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
              {s.pending} sale{s.pending === 1 ? " is" : "s are"} still being read from the
              blockchain. The totals above don't include {s.pending === 1 ? "it" : "them"} yet; this
              page updates on its own.
            </p>
          )}

          <Panel
            title="Who you supported"
            description="Each cause your customers chose, and what it received from your sales"
            action={
              <CsvButton
                filename="nectarpay-give-causes.csv"
                headers={["cause", "city", "address", "sales", "amount_tsd"]}
                rows={s.causes.map((c) => [c.name, c.city ?? "", c.address, c.sales, c.amount])}
              />
            }
          >
            {s.causes.length === 0 ? (
              <Empty>
                No Give sales in this range.{" "}
                <Link to="/stores" className="underline underline-offset-2">
                  Turn on Give Back in a store's settings
                </Link>{" "}
                to accept them.
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <th className={th}>Cause</th>
                      <th className={th}>Wallet</th>
                      <th className={`${th} text-right`}>Sales</th>
                      <th className="py-2 text-right">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.causes.map((c) => (
                      <tr key={c.address} className="border-b border-border/60 last:border-0">
                        <td className="py-2.5 pr-4">
                          <div className="font-medium">{c.name}</div>
                          {c.city && <div className="text-xs text-muted-foreground">{c.city}</div>}
                        </td>
                        <td className="py-2.5 pr-4">
                          <a
                            href={TXC_NETWORK.explorerAddr(c.address)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs text-muted-foreground underline-offset-2 hover:underline"
                            title={c.address}
                          >
                            {short(c.address)}
                          </a>
                        </td>
                        <td className={num}>{c.sales}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {usd(c.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Sale by sale"
            description={
              data.salesCut
                ? `The newest ${data.sales.length} Give sales; totals above cover all of them`
                : "Every Give sale in this range"
            }
            action={
              <CsvButton
                filename="nectarpay-give-sales.csv"
                headers={[
                  "date",
                  "store",
                  "currency",
                  "sale",
                  "cause",
                  "to_cause_tsd",
                  "to_program_tsd",
                  "received_tsd",
                  "transaction",
                  "invoice",
                ]}
                rows={data.sales.map((r) => [
                  r.date,
                  r.store,
                  r.currency,
                  r.total,
                  causeNames(r),
                  r.split?.given ?? "",
                  r.split?.program ?? "",
                  r.split?.merchant ?? "",
                  r.txid ?? "",
                  r.id,
                ])}
              />
            }
          >
            {data.sales.length === 0 ? (
              <Empty>No Give sales yet.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                      <th className={th}>Date</th>
                      <th className={th}>Store</th>
                      <th className={`${th} text-right`}>Sale</th>
                      <th className={th}>Went to</th>
                      <th className={`${th} text-right`}>To cause</th>
                      <th className={`${th} text-right`}>Program</th>
                      <th className={`${th} text-right`}>You received</th>
                      <th className="py-2 text-right">Payment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sales.map((r) => (
                      <tr key={r.id} className="border-b border-border/60 last:border-0">
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          {formatDateTime(r.date, zone)}
                        </td>
                        <td className="py-2.5 pr-4 text-muted-foreground">{r.store}</td>
                        <td className={num}>{price(r.total, r.currency)}</td>
                        {r.split ? (
                          <>
                            <td className="py-2.5 pr-4">
                              {r.split.recipients.length === 0
                                ? "—"
                                : r.split.recipients.map((c) => (
                                    <div key={c.address}>
                                      {c.name ?? UNNAMED_CAUSE}
                                      {r.split!.recipients.length > 1 && (
                                        <span className="ml-1 text-xs text-muted-foreground">
                                          {usd(c.amount)}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                            </td>
                            <td className={num}>{usd(r.split.given)}</td>
                            <td className={num}>{usd(r.split.program)}</td>
                            <td className={num}>{usd(r.split.merchant)}</td>
                          </>
                        ) : (
                          <td colSpan={4} className="py-2.5 pr-4 text-xs text-muted-foreground">
                            Being read from the blockchain…
                          </td>
                        )}
                        <td className="py-2.5 text-right">
                          {r.txid ? (
                            <a
                              href={TXC_NETWORK.explorerTx(r.txid)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground underline-offset-2 hover:underline"
                              title="See this payment on the TEXITcoin explorer"
                            >
                              {r.txid.slice(0, 8)}… <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="How to read this page" description="So nobody is surprised">
            <p className="text-sm text-muted-foreground">
              When a customer pays through Give, one payment splits three ways on the TEXITcoin
              blockchain: most goes to you, a share goes to the cause the customer chose, and a
              share goes to the Give program. The amounts here are read from those payments, so
              anyone can check them with the payment link. This page shows where the money went, not
              who chose it: no customer details appear here. For monthly totals for your
              bookkeeping, see{" "}
              <Link
                to="/reports/egiving"
                search={{ range: "90d", compare: true }}
                className="underline underline-offset-2"
              >
                Reports → eGiving
              </Link>
              .
            </p>
          </Panel>
        </div>
      )}
    </div>
  );
}
