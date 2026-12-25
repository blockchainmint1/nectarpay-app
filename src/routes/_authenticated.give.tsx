import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  HeartHandshake,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";

import { getGiveOverview, getGiveSales, nudgeGiveSales } from "@/lib/give-overview.functions";
import {
  GIVE_PAGE_MAX,
  GIVE_RANGES,
  UNNAMED_CAUSE,
  type GiveRange,
  type GiveSale,
} from "@/lib/give-shares";
import { TXC_NETWORK } from "@/lib/chains/networks";
import { formatDateTime } from "@/lib/timezone";
import { useMyTimeZone } from "@/lib/use-timezone";
import { CsvButton, downloadCsv, Empty, Panel, Tile } from "@/components/reports/report-ui";
import { Button } from "@/components/ui/button";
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

const PAGE_ROWS = 50;
const EXPORT_ROWS = GIVE_PAGE_MAX;
/** How many times an open page asks the reader to look at unread sales before it stops asking. */
const MAX_NUDGES = 30;
const NUDGE_EVERY_MS = 6000;

const th = "py-2 pr-4";
const num = "py-2.5 pr-4 text-right font-mono tabular-nums whitespace-nowrap";
// Shares are paid in TSD (one US dollar each) and are always labelled TSD.
const tsd = (n: number) =>
  `${new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} TSD`;
const price = (n: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
};
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const causeNames = (s: GiveSale) =>
  s.split ? s.split.recipients.map((r) => r.name ?? UNNAMED_CAUSE).join("; ") : "";
const statusWord = (s: GiveSale) =>
  s.status === "resolved" ? "read" : s.status === "review" ? "needs review" : "waiting to be read";

function GivePage() {
  const [range, setRange] = useState<GiveRange>("90d");
  const [storeId, setStoreId] = useState<string>("all");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const { zone } = useMyTimeZone();
  const queryClient = useQueryClient();
  const loadOverview = useServerFn(getGiveOverview);
  const loadSales = useServerFn(getGiveSales);
  const nudge = useServerFn(nudgeGiveSales);
  const filter = { range, storeId: storeId === "all" ? null : storeId };

  const overview = useQuery({
    queryKey: ["give-overview", range, storeId],
    queryFn: () => loadOverview({ data: filter }),
  });
  const sales = useQuery({
    queryKey: ["give-sales", range, storeId, page],
    queryFn: () => loadSales({ data: { ...filter, offset: page * PAGE_ROWS, limit: PAGE_ROWS } }),
    placeholderData: keepPreviousData,
  });

  // While some sales are unread, ask the reader to look at them, a few at a
  // time, and refresh when it has news. Reading also runs in the background
  // without this page; this only brings it forward. Stops after MAX_NUDGES.
  const s = overview.data?.summary;
  const unread = (s?.waiting ?? 0) + (s?.review ?? 0);
  const nudges = useRef(0);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    nudges.current = 0;
  }, [range, storeId]);
  useEffect(() => {
    if (!s || s.waiting <= 0 || nudges.current >= MAX_NUDGES) {
      setAsking(false);
      return;
    }
    setAsking(true);
    let stop = false;
    const timer = setTimeout(
      async () => {
        nudges.current += 1;
        try {
          await nudge({ data: { storeId: filter.storeId } });
        } catch {
          // The background reader carries on regardless.
        }
        if (stop) return;
        await queryClient.invalidateQueries({ queryKey: ["give-overview"] });
        await queryClient.invalidateQueries({ queryKey: ["give-sales"] });
      },
      nudges.current === 0 ? 300 : NUDGE_EVERY_MS,
    );
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // Re-run after each refresh (asOf changes) so the next ask is scheduled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview.data?.asOf, s?.waiting, range, storeId]);

  // Export every sale in the filter, a page at a time, not just the rows on screen.
  async function exportSales() {
    setExporting(true);
    try {
      const all: GiveSale[] = [];
      for (let offset = 0; ; offset += EXPORT_ROWS) {
        const res = await loadSales({ data: { ...filter, offset, limit: EXPORT_ROWS } });
        all.push(...res.rows);
        if (!res.more) break;
      }
      downloadCsv(
        "nectarpay-give-sales.csv",
        [
          "paid_at",
          "store",
          "sale_currency",
          "sale_amount",
          "split_status",
          "cause",
          "to_cause_tsd",
          "to_program_tsd",
          "received_tsd",
          "transaction",
          "invoice",
        ],
        all.map((r) => [
          r.paidAt,
          r.store,
          r.currency,
          r.total,
          statusWord(r),
          causeNames(r),
          r.split?.given ?? "",
          r.split?.program ?? "",
          r.split?.merchant ?? "",
          r.txid ?? "",
          r.id,
        ]),
      );
      toast.success(`Exported ${all.length} Give sale${all.length === 1 ? "" : "s"}.`);
    } catch {
      toast.error("The export did not finish. Nothing was downloaded; please try again.");
    } finally {
      setExporting(false);
    }
  }

  const rangeLabel = GIVE_RANGES.find((r) => r.key === range)?.label.toLowerCase() ?? "";
  const rows = sales.data?.rows ?? [];
  const first = page * PAGE_ROWS + 1;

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
          <Select
            value={storeId}
            onValueChange={(v) => {
              setStoreId(v);
              setPage(0);
            }}
          >
            <SelectTrigger className="w-56" aria-label="Store">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stores</SelectItem>
              {(overview.data?.stores ?? []).map((st) => (
                <SelectItem key={st.id} value={st.id}>
                  {st.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={range}
            onValueChange={(v) => {
              setRange(v as GiveRange);
              setPage(0);
            }}
          >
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

      {overview.isLoading ? (
        <Empty>Loading your Give sales…</Empty>
      ) : overview.error || !overview.data || !s ? (
        <Empty>We couldn't load your Give sales. Please try again.</Empty>
      ) : (
        <div className="mt-8 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile
              label="Give sales"
              value={String(s.sales)}
              sub={
                s.gross.length === 0
                  ? `paid by date, ${rangeLabel}`
                  : `${s.gross.map((g) => price(g.amount, g.currency)).join(" + ")} in sale prices, ${rangeLabel}`
              }
            />
            <Tile
              label="Sent to causes"
              value={tsd(s.given)}
              sub={`${s.causes.length} cause${s.causes.length === 1 ? "" : "s"} supported`}
            />
            <Tile label="Give program" value={tsd(s.program)} sub="the program's share" />
            <Tile label="You received" value={tsd(s.received)} sub="paid to your store" />
          </div>

          <p
            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-card/50 px-4 py-3 text-sm text-muted-foreground"
            role="status"
          >
            {asking && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              Sales count every paid Give sale. Splits are available for{" "}
              <strong className="font-medium text-foreground">
                {s.resolved} of {s.sales}
              </strong>{" "}
              sale{s.sales === 1 ? "" : "s"}
              {unread > 0 ? "; the three TSD totals cover those only." : "."}
            </span>
            {s.waiting > 0 && <span>{s.waiting} waiting to be read from the blockchain.</span>}
            {s.review > 0 && (
              <span>
                {s.review} need review: the payment could not be matched to a Give split yet.
              </span>
            )}
            <span>Last updated {formatDateTime(overview.data.asOf, zone)}.</span>
            {unread > 0 && !asking && (
              <span>Reading continues in the background; refresh to see new results.</span>
            )}
          </p>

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
                {s.sales === 0 ? (
                  <>
                    No Give sales in this range.{" "}
                    <Link to="/stores" className="underline underline-offset-2">
                      Turn on Give Back in a store's settings
                    </Link>{" "}
                    to accept them.
                  </>
                ) : (
                  "No splits have been read yet for the sales in this range."
                )}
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
                          {tsd(c.amount)}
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
              s.sales === 0
                ? "Every paid Give sale in this range, newest first"
                : `Showing ${first}–${first + rows.length - 1} of ${s.sales}, newest paid first. The export has all ${s.sales}.`
            }
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={exportSales}
                disabled={exporting || s.sales === 0}
              >
                {exporting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                )}
                CSV
              </Button>
            }
          >
            {sales.error ? (
              <Empty>We couldn't load the sale list. Please try again.</Empty>
            ) : rows.length === 0 ? (
              <Empty>{sales.isLoading ? "Loading…" : "No Give sales yet."}</Empty>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                        <th className={th}>Paid</th>
                        <th className={th}>Store</th>
                        <th className={`${th} text-right`}>Sale price</th>
                        <th className={th}>Went to</th>
                        <th className={`${th} text-right`}>To cause</th>
                        <th className={`${th} text-right`}>Program</th>
                        <th className={`${th} text-right`}>You received</th>
                        <th className="py-2 text-right">Payment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5 pr-4 whitespace-nowrap">
                            {formatDateTime(r.paidAt, zone)}
                          </td>
                          <td className="py-2.5 pr-4 text-muted-foreground">{r.store}</td>
                          <td className={num}>{price(r.total, r.currency)}</td>
                          {r.split ? (
                            <>
                              <td className="py-2.5 pr-4">
                                {r.split.recipients.map((c) => (
                                  <div key={c.address}>
                                    {c.name ?? UNNAMED_CAUSE}
                                    {r.split!.recipients.length > 1 && (
                                      <span className="ml-1 text-xs text-muted-foreground">
                                        {" "}
                                        {tsd(c.amount)}
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </td>
                              <td className={num}>{tsd(r.split.given)}</td>
                              <td className={num}>{tsd(r.split.program)}</td>
                              <td className={num}>{tsd(r.split.merchant)}</td>
                            </>
                          ) : (
                            <td colSpan={4} className="py-2.5 pr-4 text-xs text-muted-foreground">
                              {r.status === "review"
                                ? "Needs review"
                                : "Waiting to be read from the blockchain"}
                              {r.note ? `: ${r.note}.` : "."}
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
                {(page > 0 || sales.data?.more) && (
                  <div className="mt-4 flex items-center justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      disabled={page === 0 || sales.isFetching}
                    >
                      <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Newer
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => p + 1)}
                      disabled={!sales.data?.more || sales.isFetching}
                    >
                      Older <ChevronRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </>
            )}
          </Panel>

          <Panel title="How to read this page" description="So nobody is surprised">
            <p className="text-sm text-muted-foreground">
              When a customer pays through Give, one payment splits three ways on the TEXITcoin
              blockchain: most goes to you, a share goes to the cause the customer chose, and a
              share goes to the Give program. The TSD amounts here are read from those payments (one
              TSD is one US dollar), so anyone can check them with the payment link; the sale price
              is what the sale was for, in its own currency. Dates are when the sale was paid, and
              the date range, the order and the export all use that same time. This page shows where
              the money went, not who chose it: no customer details appear here. For monthly totals
              for your bookkeeping, see{" "}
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
