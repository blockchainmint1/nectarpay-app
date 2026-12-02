import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, HeartHandshake, Loader2, Printer, CheckCircle2, PenLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { qrToDataURL } from "@/lib/qr";
import { consentSummary, signatureOnFile, stickerPath, storeIsLive, welcomeEmailOutstanding } from "@/lib/fast-enroll";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { SortHeader } from "@/components/admin/sort-header";
import { sortRows, toggleSort, type SortState } from "@/lib/table-sort";
import { activateFastEnrollment, fastEnrollmentSignature, listFastEnrollments, reviewFastEnrollment } from "@/lib/fast-enroll.functions";
import { directoryReviewState } from "@/lib/sticker-start-policy";
import { FastStickerPrinter } from "@/components/admin/fast-sticker-printer";

type Enrollment = NonNullable<Awaited<ReturnType<typeof listFastEnrollments>>>[number];
type Key = "business_name" | "city" | "coin_id" | "status" | "egiving_opt_in" | "created_at";

const ACCESSORS: Record<Key, (r: Enrollment) => string | number | Date | null> = {
  business_name: (r) => r.business_name,
  city: (r) => r.city,
  coin_id: (r) => r.coin_id,
  status: (r) => r.status,
  egiving_opt_in: (r) => (r.egiving_opt_in ? 1 : 0),
  created_at: (r) => new Date(r.created_at),
};

export const Route = createFileRoute("/_authenticated/admin/fast")({
  component: AdminFast,
  head: () => ({
    meta: [
      { title: "Fast Start merchants & Avery stickers · NectarPay Admin" },
      { name: "description", content: "Merchants submitted through the public /fast enrollment page." },
      { property: "og:title", content: "Fast enrollments · NectarPay Admin" },
      { property: "og:description", content: "Review merchants who signed up with their Cold Storage Coin ID." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function AdminFast() {
  const fn = useServerFn(listFastEnrollments);
  const activate = useServerFn(activateFastEnrollment);
  const showSignature = useServerFn(fastEnrollmentSignature);
  const review = useServerFn(reviewFastEnrollment);
  const [busy, setBusy] = useState<string | null>(null);
  const [sticker, setSticker] = useState<{ code: string; name: string; qr: string } | null>(null);
  const q = useQuery({ queryKey: ["admin", "fast-enrollments"], queryFn: () => fn() });
  const [sort, setSort] = useState<SortState<Key>>({ key: "created_at", dir: "desc" });
  const [open, setOpen] = useState<string | null>(null);
  const [signed, setSigned] = useState<{ id: string; dataUrl: string | null; signedAt: string | null; consent: unknown } | null>(null);
  const [signBusy, setSignBusy] = useState<string | null>(null);

  const rows = useMemo(() => sortRows(q.data ?? [], sort, ACCESSORS), [q.data, sort]);
  const onSort = (key: Key) => setSort((s) => toggleSort(s, key));

  async function retry(r: Enrollment) {
    if (!storeIsLive(r) && !window.confirm(`Finish setup for ${r.business_name}? The starter store stays under your admin account, and payment emails go to ${r.email}.`)) return;
    setBusy(r.id);
    try {
      await activate({ data: { id: r.id } });
      toast.success(storeIsLive(r) ? "Welcome kit sent" : `${r.business_name} is live`);
      await q.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Setup could not be finished.");
    } finally {
      setBusy(null);
    }
  }
  async function showSticker(r: Enrollment) {
    try { const qr = await qrToDataURL(`https://app.nectar-pay.com${stickerPath(r.coin_id)}`, { width: 640, margin: 3, errorCorrectionLevel: "M" }); setSticker({ code: r.coin_id, name: r.business_name, qr }); }
    catch { toast.error("Could not create sticker."); }
  }

  async function reviewEnrollment(r: Enrollment, action: "approve_directory" | "release") {
    if (action === "release" && !window.confirm(`Release ${r.coin_id} for a fresh enrollment? This closes the unused starter store, disables its alerts, and keeps the old agreement. Stores with sales, devices, keys or merchant ownership cannot be released.`)) return;
    setBusy(r.id);
    try {
      await review({ data: { id: r.id, action } });
      toast.success(action === "release" ? "Coin released for fresh enrollment" : "Directory listing approved");
      await q.refetch();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Review could not be saved."); }
    finally { setBusy(null); }
  }

  async function loadSignature(r: Enrollment) {
    setSignBusy(r.id);
    try {
      setSigned({ id: r.id, ...(await showSignature({ data: { id: r.id } })) });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open the signature.");
    } finally {
      setSignBusy(null);
    }
  }

  if (q.isLoading) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading enrollments…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Fast Start merchants</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Merchants go live the moment they submit from the public page — the coin ID is the sticker code, and the
          wallet it resolves to is where TSD lands. This list is for watching: it flags any setup that didn't finish
          and lets you resend a welcome kit.
        </p>
      </div>

      {q.error && <p className="text-destructive">{q.error instanceof Error ? q.error.message : "Could not load enrollments."}</p>}
      {sticker && <FastStickerPrinter merchant={sticker} onClose={() => setSticker(null)} />}

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="w-8 px-2 py-2" />
                <SortHeader label="Business" sortKey="business_name" state={sort} onSort={onSort} />
                <SortHeader label="City" sortKey="city" state={sort} onSort={onSort} />
                <SortHeader label="Coin / sticker" sortKey="coin_id" state={sort} onSort={onSort} />
                <SortHeader label="Give" sortKey="egiving_opt_in" state={sort} onSort={onSort} />
                <SortHeader label="Status" sortKey="status" state={sort} onSort={onSort} />
                <SortHeader label="Submitted" sortKey="created_at" state={sort} onSort={onSort} />
                <th className="px-3 py-2 text-right">Stickers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                    No enrollments yet.
                  </td>
                </tr>
              )}
              {rows.map((r) => {
                const isOpen = open === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr key={r.id} className="cursor-pointer hover:bg-muted/40" onClick={() => setOpen(isOpen ? null : r.id)}>
                      <td className="px-2 py-2 text-muted-foreground">
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </td>
                      <td className="px-3 py-2 font-medium">{r.business_name}</td>
                      <td className="px-3 py-2">{r.city ?? "—"}</td>
                      <td className="px-3 py-2 font-mono">{r.coin_id}</td>
                      <td className="px-3 py-2">
                        {r.egiving_opt_in ? <HeartHandshake className="h-4 w-4 text-primary" /> : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={storeIsLive(r) ? "outline" : "destructive"}>
                          {r.released_at ? "released" : storeIsLive(r) ? "live" : "needs attention"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{new Date(r.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2 text-right">{!r.released_at && <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); void showSticker(r); }}><Printer className="mr-2 h-4 w-4" />Print stickers</Button>}</td>
                    </tr>
                    {isOpen && (
                      <tr key={`${r.id}-detail`} className="bg-muted/30">
                        <td />
                        <td colSpan={7} className="px-3 py-3">
                          <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
                            <Detail label="Contact" value={r.contact_name} />
                            <Detail label="Email" value={r.email} />
                            <Detail label="Phone" value={r.phone} />
                            <Detail label="Website" value={r.website} link />
                            <Detail label="Type of business" value={r.category} />
                            <Detail
                              label="Address"
                              value={[r.street, r.city, r.region, r.postal_code, r.country].filter(Boolean).join(", ")}
                            />
                            <Detail label="Wallet (TSD)" value={r.tsd_address} mono />
                            <Detail label="Submitted from" value={r.ip} mono />
                            <Detail label="Welcome email" value={r.welcome_sent_at ? `Sent ${new Date(r.welcome_sent_at).toLocaleString()}` : r.welcome_error ? `Failed: ${r.welcome_error}` : r.status === "activated" ? "Not sent" : null} />
                            <Detail label="Signed" value={r.signed_at ? new Date(r.signed_at).toLocaleString() : null} />
                            <Detail label="Directory listing" value={directoryReviewState(r)} />
                          </dl>
                          <p className="mt-3 text-xs text-muted-foreground">
                            {consentSummary(r.consent_record, r.directory_opt_in) ?? "No agreement record saved for this submission."}
                          </p>
                          <div className="mt-3">
                            {!signatureOnFile(r) ? (
                              <p className="text-xs text-muted-foreground">No signature image was saved for this submission.</p>
                            ) : signed?.id === r.id && signed.dataUrl ? (
                              <figure className="max-w-sm">
                                <img
                                  src={signed.dataUrl}
                                  alt={`Signature saved for ${r.business_name}`}
                                  className="w-full rounded-md border border-border bg-paper"
                                />
                                <figcaption className="mt-1 text-xs text-muted-foreground">
                                  Signed {signed.signedAt ? new Date(signed.signedAt).toLocaleString() : "at an unrecorded time"} · image kept in private storage
                                </figcaption>
                              </figure>
                            ) : (
                              <Button variant="outline" disabled={signBusy === r.id} onClick={() => loadSignature(r)}>
                                <PenLine className="mr-2 h-4 w-4" />
                                {signBusy === r.id ? "Opening…" : "Show signature"}
                              </Button>
                            )}
                          </div>
                          <div className="mt-4 flex flex-wrap items-center gap-3">
                            {!r.released_at && (!storeIsLive(r) || welcomeEmailOutstanding(r)) && (
                              <Button disabled={busy === r.id} onClick={() => retry(r)}>
                                <CheckCircle2 className="mr-2 h-4 w-4" />
                                {busy === r.id ? "Finishing setup…" : storeIsLive(r) ? "Resend welcome kit" : "Finish setup"}
                              </Button>
                            )}
                            {!r.released_at && <Button variant="outline" onClick={() => showSticker(r)}><Printer className="mr-2 h-4 w-4" />Sticker</Button>}
                            {storeIsLive(r) && <a className="text-primary underline" href={stickerPath(r.coin_id)} target="_blank" rel="noreferrer">Open payment page</a>}
                            {!r.released_at && storeIsLive(r) && r.directory_opt_in && !r.directory_approved_at && <Button disabled={busy === r.id} onClick={() => reviewEnrollment(r, "approve_directory")}><CheckCircle2 className="mr-2 h-4 w-4" />Approve directory listing</Button>}
                            {!r.released_at && <Button variant="destructive" disabled={busy === r.id} onClick={() => reviewEnrollment(r, "release")}>Release for fresh signup</Button>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

function Detail({ label, value, mono, link }: { label: string; value: string | null; mono?: boolean; link?: boolean }) {
  return (
    <div>
      <dt className="uppercase tracking-[0.15em] text-muted-foreground">{label}</dt>
      <dd className={`mt-0.5 break-all text-foreground ${mono ? "font-mono" : ""}`}>
        {link && value ? (
          <a className="text-primary underline" href={value} target="_blank" rel="noreferrer">
            {value}
          </a>
        ) : (
          value || "—"
        )}
      </dd>
    </div>
  );
}
