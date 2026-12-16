import { Fragment, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Check, X, ChevronRight, ChevronDown } from "lucide-react";
import { listAdminMerchants, updateAdminStore, setAccountActive } from "@/lib/admin.functions";
import { SortHeader } from "@/components/admin/sort-header";
import { sortRows, toggleSort, type SortAccessors, type SortState } from "@/lib/table-sort";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { FastStickerPrinter } from "@/components/admin/fast-sticker-printer";
import { qrToDataURL } from "@/lib/qr";
import { storeStickerPath } from "@/lib/fast-enroll";
import { testAccountFlag } from "@/lib/signup-email";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/admin/merchants")({
  component: AdminMerchants,
});

type Merchant = Awaited<ReturnType<typeof listAdminMerchants>>[number];
type StoreRow = Merchant["stores"][number];

type MerchantSortKey = "name" | "plan" | "signed_up" | "expires" | "markets" | "stores" | "tx" | "sales";

const MERCHANT_SORT: SortAccessors<Merchant, MerchantSortKey> = {
  name: (m) => m.email ?? m.display_name ?? m.owner_id,
  plan: (m) => m.plan_id,
  signed_up: (m) => (m.signed_up_at ? new Date(m.signed_up_at) : null),
  expires: (m) => (m.expires_at ? new Date(m.expires_at) : null),
  markets: (m) => m.markets.join(", "),
  stores: (m) => m.store_count,
  tx: (m) => m.tx_count,
  sales: (m) => m.total_sales,
};

function fmtMoney(amount: number, currency = "USD") {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(amount);
}

function AdminMerchants() {
  const fn = useServerFn(listAdminMerchants);
  const updateFn = useServerFn(updateAdminStore);
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ market: string; rep: string }>({ market: "", rep: "" });
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortState<MerchantSortKey>>({ key: "signed_up", dir: "desc" });
  const [target, setTarget] = useState<Merchant | null>(null);
  const [reason, setReason] = useState("");
  const [confirmCode, setConfirmCode] = useState("");
  const [sticker, setSticker] = useState<{ code: string; name: string; qr: string } | null>(null);
  const deactivateFn = useServerFn(setAccountActive);

  const accountMut = useMutation({
    mutationFn: async (vars: { user_id: string; active: boolean; reason: string; code: string }) => {
      // Confirmation: a new authenticator code, checked before the request is sent.
      const { data: factors, error: factorErr } = await supabase.auth.mfa.listFactors();
      const factor = factors?.totp?.find((f) => f.status === "verified");
      if (factorErr || !factor) {
        throw new Error("Two-step sign-in is not set up on this admin account.");
      }
      const { error: codeErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: vars.code,
      });
      if (codeErr) throw new Error("That code was not accepted. Wait for a new one and try again.");
      return deactivateFn({ data: { user_id: vars.user_id, active: vars.active, reason: vars.reason } });
    },
    onSuccess: (_res, vars) => {
      toast.success(vars.active ? "Account reactivated" : "Account deactivated and personal info wiped");
      setTarget(null);
      setReason("");
      setConfirmCode("");
      qc.invalidateQueries({ queryKey: ["admin-merchants"] });
    },
    onError: (e: Error) => {
      setConfirmCode("");
      toast.error(e.message);
    },
  });

  const { data, isLoading, error } = useQuery({ queryKey: ["admin-merchants"], queryFn: () => fn() });
  const { data: blockedDomains = [] } = useQuery({
    queryKey: ["blocked-email-domains"],
    queryFn: async () => {
      const { data: rows } = await supabase.from("blocked_email_domains").select("domain");
      return (rows ?? []).map((r) => r.domain);
    },
  });

  const mut = useMutation({
    mutationFn: (vars: { store_id: string; market: string; rep: string }) =>
      updateFn({ data: vars }),
    onSuccess: () => {
      setEditing(null);
      qc.invalidateQueries({ queryKey: ["admin-merchants"] });
    },
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (error) return <p className="text-sm text-destructive">{(error as Error).message}</p>;

  const merchants = (data ?? []).filter((m) => {
    if (!q.trim()) return true;
    const s = q.toLowerCase();
    if (
      [m.email, m.display_name, m.plan_id, ...m.markets].some((v) =>
        (v ?? "").toString().toLowerCase().includes(s),
      )
    )
      return true;
    return m.stores.some((st) => (st.name ?? "").toLowerCase().includes(s));
  });

  const sorted = sortRows(merchants, sort, MERCHANT_SORT);

  const totalStores = merchants.reduce((a, m) => a + m.store_count, 0);
  const totalSales = merchants.reduce((a, m) => a + (m.total_sales || 0), 0);
  const totalTx = merchants.reduce((a, m) => a + m.tx_count, 0);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold uppercase tracking-tight">Merchants</h1>
          <p className="text-xs text-muted-foreground mt-1">
            {merchants.length} merchants · {totalStores} stores · {totalTx.toLocaleString()} transactions · $
            {totalSales.toLocaleString(undefined, { maximumFractionDigits: 0 })} processed
          </p>
        </div>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search email, name, store, market, plan…"
          className="max-w-sm"
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-[0.2em] text-muted-foreground">
            <tr>
              <th className="px-3 py-2 w-8" />
              <SortHeader label="Merchant" sortKey="name" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
              <SortHeader label="Plan" sortKey="plan" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
              <SortHeader label="Signed up" sortKey="signed_up" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
              <SortHeader label="Expires" sortKey="expires" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
              <SortHeader label="Markets" sortKey="markets" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} />
              <SortHeader label="Stores" sortKey="stores" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} align="right" />
              <SortHeader label="Tx" sortKey="tx" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} align="right" />
              <SortHeader label="Sales" sortKey="sales" state={sort} onSort={(k) => setSort((s) => toggleSort(s, k))} align="right" />
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((m: Merchant) => {
              const open = expanded.has(m.owner_id);
              return (
                <Fragment key={m.owner_id}>
                  <tr
                    key={m.owner_id}
                    className="border-t border-border/40 cursor-pointer hover:bg-muted/30"
                    onClick={() => toggle(m.owner_id)}
                  >
                    <td className="px-3 py-2">
                      {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{m.email ?? m.display_name ?? m.owner_id.slice(0, 8) + "…"}</div>
                      {(() => {
                        const flag = testAccountFlag(m.email, blockedDomains);
                        return flag ? (
                          <div
                            className="mt-1 mr-1 inline-block rounded bg-accent px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-accent-foreground"
                            title="This sign-up looks like a robot or test account"
                          >
                            Looks like a test · {flag}
                          </div>
                        ) : null;
                      })()}
                      {m.deactivated_at && (
                        <div className="mt-1 inline-block rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-destructive">
                          Deactivated {new Date(m.deactivated_at).toLocaleDateString()}
                        </div>
                      )}
                      {m.email && m.display_name && (
                        <div className="text-xs text-muted-foreground">{m.display_name}</div>
                      )}
                      {m.roles.length > 0 && (
                        <div className="mt-1 flex gap-1 flex-wrap">
                          {m.roles.map((r) => (
                            <span
                              key={r}
                              className="text-[10px] uppercase tracking-wider rounded bg-muted px-1.5 py-0.5"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1">
                        <span className="rounded bg-primary/10 px-2 py-0.5 text-xs uppercase tracking-wider text-primary">
                          {m.plan_id}
                        </span>
                        {m.sub_status && m.sub_status !== "active" && (
                          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            {m.sub_status}
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                      {m.signed_up_at ? new Date(m.signed_up_at).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                      {m.expires_at ? new Date(m.expires_at).toLocaleDateString() : "—"}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {m.markets.length > 0 ? m.markets.join(" · ") : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.store_count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{m.tx_count.toLocaleString()}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {fmtMoney(m.total_sales, m.primary_currency)}
                    </td>
                    <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="sm"
                        variant={m.deactivated_at ? "outline" : "ghost"}
                        className={m.deactivated_at ? "" : "text-destructive hover:text-destructive"}
                        onClick={() => {
                          setReason("");
                          setTarget(m);
                        }}
                      >
                        {m.deactivated_at ? "Reactivate" : "Deactivate"}
                      </Button>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-muted/10">
                      <td />
                      <td colSpan={9} className="px-3 py-3">
                        <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground mb-2">
                          Stores
                        </div>
                        <table className="w-full text-xs">
                          <thead className="text-muted-foreground">
                            <tr className="text-left">
                              <th className="px-2 py-1">Name</th>
                              <th className="px-2 py-1">Created</th>
                              <th className="px-2 py-1">Market</th>
                              <th className="px-2 py-1">Rep</th>
                              <th className="px-2 py-1 text-right">Tx</th>
                              <th className="px-2 py-1 text-right">Sales</th>
                              <th className="px-2 py-1" />
                            </tr>
                          </thead>
                          <tbody>
                            {m.stores.map((s: StoreRow) => {
                              const isEditing = editing === s.id;
                              return (
                                <tr key={s.id} className="border-t border-border/30">
                                  <td className="px-2 py-1.5 font-medium">{s.name}{s.url_slug && <Button size="sm" variant="outline" className="ml-2 h-6 px-2 text-[10px]" onClick={async () => { try { const qr = await qrToDataURL(`https://app.nectar-pay.com${storeStickerPath(s.url_slug!)}`, { width: 640, margin: 3, errorCorrectionLevel: "M" }); setSticker({ code: s.url_slug!, name: s.name, qr }); } catch { toast.error("Could not make sticker."); } }}>Stickers</Button>}</td>
                                  <td className="px-2 py-1.5 text-muted-foreground whitespace-nowrap">
                                    {new Date(s.created_at).toLocaleDateString()}
                                  </td>
                                  <td className="px-2 py-1.5">
                                    {isEditing ? (
                                      <Input
                                        value={draft.market}
                                        onChange={(e) => setDraft({ ...draft, market: e.target.value })}
                                        className="h-7 text-xs"
                                        placeholder="DFW, LA…"
                                      />
                                    ) : (
                                      s.market || <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5">
                                    {isEditing ? (
                                      <Input
                                        value={draft.rep}
                                        onChange={(e) => setDraft({ ...draft, rep: e.target.value })}
                                        className="h-7 text-xs"
                                        placeholder="Rep"
                                      />
                                    ) : (
                                      s.rep || <span className="text-muted-foreground">—</span>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums">
                                    {s.tx_count.toLocaleString()}
                                  </td>
                                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                                    {fmtMoney(s.total_sales, s.fiat_currency || "USD")}
                                  </td>
                                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                    {isEditing ? (
                                      <div className="flex gap-1 justify-end">
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          onClick={() =>
                                            mut.mutate({ store_id: s.id, market: draft.market, rep: draft.rep })
                                          }
                                          disabled={mut.isPending}
                                        >
                                          <Check className="h-3 w-3" />
                                        </Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                                          <X className="h-3 w-3" />
                                        </Button>
                                      </div>
                                    ) : (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => {
                                          setEditing(s.id);
                                          setDraft({ market: s.market ?? "", rep: s.rep ?? "" });
                                        }}
                                      >
                                        <Pencil className="h-3 w-3" />
                                      </Button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {merchants.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">
                  No merchants found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog
        open={!!target}
        onOpenChange={(o) => {
          if (!o) {
            setTarget(null);
            setConfirmCode("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {target?.deactivated_at ? "Reactivate account" : "Deactivate account"}
            </DialogTitle>
            <DialogDescription>
              {target?.deactivated_at ? (
                <>
                  Restores sign-in, re-links the email from their login record, and brings their
                  stores back online. Wiped CRM notes are not restored.
                </>
              ) : (
                <>
                  Makes the account look deleted: sign-in is blocked, their name, email and avatar
                  are wiped from our records, their email is suppressed so we never contact them
                  again, CRM leads are scrubbed, and stores, terminals and API keys go offline.
                  <strong className="block mt-2 text-foreground">
                    All historical invoices and sales data are kept.
                  </strong>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
              {target?.email ?? target?.display_name ?? target?.owner_id}
              <span className="ml-2 text-xs text-muted-foreground">
                {target?.store_count} stores · {target?.tx_count} tx
              </span>
            </div>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Internal reason (audit log only)…"
              rows={3}
            />
            <div className="space-y-1 pt-2">
              <Label htmlFor="account-confirm-code">Confirm with your authenticator code</Label>
              <Input
                id="account-confirm-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="font-mono tracking-[0.3em]"
              />
              <p className="text-xs text-muted-foreground">
                Enter a new 6-digit code from your authenticator app. Nothing happens until it is
                accepted.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => {
                setTarget(null);
                setConfirmCode("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant={target?.deactivated_at ? "default" : "destructive"}
              disabled={accountMut.isPending || confirmCode.length !== 6}
              onClick={() =>
                target &&
                accountMut.mutate({
                  user_id: target.owner_id,
                  active: !!target.deactivated_at,
                  reason,
                  code: confirmCode,
                })
              }
            >
              {accountMut.isPending
                ? "Working…"
                : target?.deactivated_at
                  ? "Reactivate"
                  : "Deactivate & wipe info"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {sticker && <FastStickerPrinter merchant={sticker} onClose={() => setSticker(null)} />}
    </div>
  );

}
