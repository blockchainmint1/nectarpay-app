import { activeStores } from "@/lib/active-stores";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, Copy, CreditCard, HeartHandshake, Plus, Store, Trash2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { PARTNER_API_BASE, PARTNER_API_ENDPOINTS, formatPartnerSetupDetails, normalizeDomains } from "@/lib/card-partners";
import { cancelDonationAddressChange, reviewDonationSnapshot } from "@/lib/donation-review.functions";
import { setCardPartnerSecret } from "@/lib/card-partners.functions";
import { EGIVING_PROGRAM_ADDRESS } from "@/lib/egiving";
import { INSTITUTION_CATEGORY_LABEL, type InstitutionCategory } from "@/lib/nectargive-institutions";

export const Route = createFileRoute("/_authenticated/admin/give")({
  component: AdminGive,
  head: () => ({
    meta: [
      { title: "Wallets & Give · NectarPay Admin" }, { name: "description", content: "Manage active stores in NectarPay. Closed stores stay preserved in account and administrative history." }, { property: "og:title", content: "Wallets & Give · NectarPay Admin" }, { property: "og:description", content: "Manage active stores in NectarPay. Closed stores stay preserved in account and administrative history." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
      { name: "description", content: "Approved tap-card wallets and approved eGiving donation recipients." },
      { property: "og:title", content: "Wallets & Give · NectarPay Admin" },
      { property: "og:description", content: "Manage approved wallets and donation recipients for eGiving." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function AdminGive() {
  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-xl font-semibold">Wallets & Give</h1>
        <p className="text-sm text-muted-foreground">
          Who can pay with a tap card, and where the charitable organization and program shares are allowed to go.
        </p>
      </div>
      <Card className="space-y-1 border-primary/40 bg-primary/5 p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Program wallet (fixed)</p>
        <p className="font-semibold">NectarGive · HME Give</p>
        <p className="break-all font-mono text-sm">{EGIVING_PROGRAM_ADDRESS}</p>
        <p className="text-sm text-muted-foreground">Receives the program share: 2% of each Give Back sale (20% of the donation). Built in — it can't be changed here.</p>
      </Card>
      <WalletsSection />
      <RecipientsSection />
      <MerchantsSection />
    </div>
  );
}

function SectionHeader({ icon, title, text, onAdd, adding, right }: { icon: ReactNode; title: string; text: string; onAdd?: () => void; adding?: boolean; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex gap-3">
        <div className="mt-0.5 text-primary">{icon}</div>
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{text}</p>
        </div>
      </div>
      {onAdd ? (
        <Button size="sm" variant={adding ? "outline" : "default"} onClick={onAdd}>
          <Plus className="mr-1 h-4 w-4" />{adding ? "Close" : "Add"}
        </Button>
      ) : right}
    </div>
  );
}

function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "good" | "primary" }) {
  const cls = tone === "good" ? "bg-primary/15 text-primary" : tone === "primary" ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground";
  return <span className={`rounded px-2 py-0.5 text-xs ${cls}`}>{children}</span>;
}

/* ---------------- Approved wallets ---------------- */

type Partner = { id: string; name: string; pay_url: string; card_domains: string[]; wallet_address: string | null; secret_fingerprint: string | null; uses_legacy_secret: boolean; is_default: boolean; active: boolean };

function WalletsSection() {
  const q = useQuery({
    queryKey: ["admin", "card-partners"],
    queryFn: async () => {
      const { data, error } = await supabase.from("card_partners")
        .select("id, name, pay_url, card_domains, wallet_address, secret_fingerprint, uses_legacy_secret, is_default, active").order("created_at");
      if (error) throw error;
      return data as Partner[];
    },
  });
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [domains, setDomains] = useState("");
  const [wallet, setWallet] = useState("");

  async function add() {
    if (wallet.trim() && !/^[A-Za-z0-9]{25,90}$/.test(wallet.trim())) return toast.error("Enter a valid TEXITcoin wallet address.");
    if (!name.trim() || !/^https:\/\/\S+$/.test(url.trim())) return toast.error("Enter a name and an https:// payment address.");
    const { data, error } = await supabase.from("card_partners")
      .insert({ name: name.trim(), pay_url: url.trim(), card_domains: normalizeDomains(domains), wallet_address: wallet.trim() || null, active: false }).select("id").single();
    if (error) return toast.error(error.message);
    setName(""); setUrl(""); setDomains(""); setWallet(""); setAdding(false);
    toast.success("Wallet added. Set its key, then switch it on.");
    await q.refetch();
    if (data) setOpen(data.id);
  }

  return (
    <section className="space-y-4">
      <SectionHeader icon={<CreditCard className="h-5 w-5" />} title="Wallets"
        text="Approved partner wallets that can pay with a tap card or send live payment updates to NectarPay. Add or remove wallets here."
        onAdd={() => setAdding((a) => !a)} adding={adding} />

      {adding && (
        <Card className="grid gap-3 p-4 md:grid-cols-[1fr_1.5fr_1.5fr_1.3fr_auto] md:items-center">
          <Input placeholder="Wallet name (e.g. HME Wallet)" value={name} onChange={(e) => setName(e.target.value)} />
          <Input placeholder="Payment address (https://…/card/pay)" value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono" />
          <Input placeholder="Card domains (e.g. hmewallet.com)" value={domains} onChange={(e) => setDomains(e.target.value)} />
          <Input placeholder="TEXITcoin wallet (signer)" value={wallet} onChange={(e) => setWallet(e.target.value)} className="font-mono" />
          <Button onClick={add}>Add wallet</Button>
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        <div className="hidden grid-cols-[1fr_1fr_1.2fr_auto_auto_2rem] gap-4 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground md:grid">
          <span>Wallet</span><span>Card domains</span><span>Signer address</span><span>Key</span><span>On</span><span />
        </div>
        {q.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> :
          (q.data ?? []).length === 0 ? <p className="p-4 text-sm text-muted-foreground">No wallets yet.</p> :
          (q.data ?? []).map((p) => (
            <WalletRow key={p.id} p={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} onChange={() => { void q.refetch(); }} />
          ))}
      </Card>
    </section>
  );
}

function WalletRow({ p, open, onToggle, onChange }: { p: Partner; open: boolean; onToggle: () => void; onChange: () => void }) {
  const [name, setName] = useState(p.name);
  const [url, setUrl] = useState(p.pay_url);
  const [domains, setDomains] = useState(p.card_domains.join(", "));
  const [wallet, setWallet] = useState(p.wallet_address ?? "");
  const [key, setKey] = useState("");
  const [shown, setShown] = useState("");
  const saveKey = useServerFn(setCardPartnerSecret);
  const hasKey = Boolean(p.secret_fingerprint) || p.uses_legacy_secret;

  async function update(patch: Partial<Pick<Partner, "name" | "pay_url" | "card_domains" | "wallet_address" | "active" | "is_default">>) {
    if (patch.is_default) {
      const { error } = await supabase.from("card_partners").update({ is_default: false }).eq("is_default", true);
      if (error) return toast.error(error.message);
    }
    const { error } = await supabase.from("card_partners").update(patch).eq("id", p.id);
    if (error) return toast.error(error.message);
    toast.success("Saved.");
    onChange();
  }

  async function remove() {
    if (p.is_default) return toast.error("Set another wallet as default before removing this one.");
    if (!confirm(`Remove ${p.name} from approved wallets? Its tap cards and wallet requests will stop working.`)) return;
    const { error } = await supabase.from("card_partners").delete().eq("id", p.id);
    if (error) return toast.error(error.message);
    toast.success(`${p.name} removed.`);
    onChange();
  }

  async function storeKey(secret = key) {
    try {
      const r = await saveKey({ data: { id: p.id, secret } });
      setKey("");
      toast.success(`Key saved — fingerprint ${r.fingerprint}.`);
      onChange();
      return true;
    } catch { toast.error("Key must be 24–256 characters."); return false; }
  }

  async function createKey() {
    if (hasKey && !confirm(`Replace ${p.name}'s key? Their wallet stops working until they paste the new one.`)) return;
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const secret = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    if (await storeKey(secret)) setShown(secret);
  }

  return (
    <div className="border-b border-border/60 last:border-0">
      <div className="grid cursor-pointer grid-cols-[1fr_auto_2rem] items-center gap-4 px-4 py-3 hover:bg-muted/30 md:grid-cols-[1fr_1fr_1.2fr_auto_auto_2rem]" onClick={onToggle}>
        <div className="flex flex-wrap items-center gap-2 font-medium">
          {p.name}{p.is_default && <Pill tone="primary">Default</Pill>}
        </div>
        <div className="hidden truncate text-sm text-muted-foreground md:block">{p.card_domains.join(", ") || "—"}</div>
        <div className="hidden truncate font-mono text-xs text-muted-foreground md:block">
          {p.wallet_address ? `${p.wallet_address.slice(0, 8)}…${p.wallet_address.slice(-6)}` : "—"}
        </div>
        <div className="hidden md:block">{hasKey ? <Pill tone="good">Set</Pill> : <Pill>Missing</Pill>}</div>
        <div onClick={(e) => e.stopPropagation()}>
          <Switch checked={p.active} disabled={!hasKey && !p.active} onCheckedChange={(v) => update({ active: v })} aria-label={`${p.name} on`} />
        </div>
        <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </div>
      {open && (
        <div className="space-y-4 border-t border-border/60 bg-muted/20 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border/70 bg-background/60 p-3">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Partner ID (send in <span className="font-mono text-foreground">X-HME-Partner</span> header)</div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all font-mono text-xs text-foreground">{p.id}</code>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => { void navigator.clipboard.writeText(p.id); toast.success("Partner ID copied."); }}>
                  <Copy className="mr-1 h-3 w-3" />Copy ID
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Key: {p.secret_fingerprint ? <>fingerprint <span className="font-mono text-foreground">{p.secret_fingerprint}</span></> : p.uses_legacy_secret ? "using the original NFC payment key" : "not set"}
                {!p.active && <span className="ml-2 text-warning">· Switched off (flip On above when ready)</span>}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(formatPartnerSetupDetails(p)); toast.success("Setup details copied."); }}>
              <Copy className="mr-1.5 h-3.5 w-3.5" />Copy setup details
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-[1.2fr_2fr_1.3fr_1.7fr_auto] md:items-end">
            <label className="space-y-1 text-xs text-muted-foreground">Wallet name
              <Input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">Payment address
              <Input value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono" /></label>
            <label className="space-y-1 text-xs text-muted-foreground">Card domains
              <Input value={domains} onChange={(e) => setDomains(e.target.value)} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">TEXITcoin wallet (signs requests)
              <Input value={wallet} onChange={(e) => setWallet(e.target.value)} className="font-mono" /></label>
            <Button variant="outline" onClick={async () => {
              if (!name.trim()) return toast.error("Enter a wallet name.");
              if (!/^https:\/\/\S+$/.test(url.trim())) return toast.error("Payment address must start with https://");
              if (wallet.trim() && !/^[A-Za-z0-9]{25,90}$/.test(wallet.trim())) return toast.error("Enter a valid TEXITcoin wallet address.");
              void update({ name: name.trim(), pay_url: url.trim(), card_domains: normalizeDomains(domains), wallet_address: wallet.trim() || null });
            }}>Save</Button>
          </div>
          {shown && (
            <div className="space-y-2 rounded-md border border-primary/50 bg-primary/10 p-3">
              <p className="text-sm font-medium text-foreground">New key for {p.name} — copy it now and send it to them. It won't be shown again.</p>
              <div className="flex gap-2">
                <Input readOnly value={shown} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
                <Button onClick={() => { void navigator.clipboard.writeText(shown); toast.success("Key copied."); }}>Copy</Button>
                <Button variant="outline" onClick={() => setShown("")}>Done</Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={createKey}>{hasKey ? "Create new key (replaces old one)" : "Create key"}</Button>
            <span className="text-xs text-muted-foreground">Makes a strong key, saves it here, and shows it once for you to copy to them.</span>
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
            <label className="space-y-1 text-xs text-muted-foreground">{hasKey ? "Or paste a replacement key they gave you" : "Or paste a key the wallet already uses"}
              <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} className="font-mono" /></label>
            <Button variant="outline" disabled={key.trim().length < 24} onClick={() => storeKey()}>Save key</Button>
          </div>
          <details className="rounded-md border border-border/60 bg-background/40 px-3 py-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">Connection endpoints & signing headers</summary>
            <div className="mt-2 space-y-2">
              <p>
                Sign every POST with <span className="font-mono text-foreground">X-HME-Partner</span> (<span className="font-mono text-foreground">{p.id}</span>),{" "}
                <span className="font-mono text-foreground">X-HME-Timestamp</span> (Unix seconds), and{" "}
                <span className="font-mono text-foreground">X-HME-Signature</span> (hex HMAC-SHA256 of <span className="font-mono text-foreground">timestamp.rawBody</span>).
              </p>
              <ul className="space-y-1 font-mono text-[11px] text-foreground">
                {PARTNER_API_ENDPOINTS.map((e) => (
                  <li key={e.path} className="break-all">
                    <span className="font-sans text-muted-foreground">{e.label}:</span> {PARTNER_API_BASE}{e.path}
                  </li>
                ))}
              </ul>
            </div>
          </details>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div>{!p.is_default && <Button size="sm" variant="outline" onClick={() => update({ is_default: true })}>Make default</Button>}</div>
            <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" disabled={p.is_default} onClick={() => void remove()}>
              <Trash2 className="mr-1 h-3.5 w-3.5" />Remove wallet
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Approved donation recipients ---------------- */

function formatSyncTime(iso: string | null | undefined) {
  if (!iso) return "Not synced yet";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Not synced yet";
  return new Date(ms).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function categoryLabel(cat: string | null | undefined) {
  if (cat && cat in INSTITUTION_CATEGORY_LABEL) return INSTITUTION_CATEGORY_LABEL[cat as InstitutionCategory];
  return "Charity";
}

function RecipientsSection() {
  const review = useServerFn(reviewDonationSnapshot);
  const cancelAddress = useServerFn(cancelDonationAddressChange);
  const [reviewBusy, setReviewBusy] = useState(false);
  const reviews = useQuery({ queryKey: ["admin", "donation-reviews"], queryFn: async () => {
    const { data, error } = await supabase.from("egiving_sync_reviews").select("id, sent_at, created_at, snapshot").eq("status", "pending").order("created_at", { ascending: false });
    if (error) throw error;
    return data;
  } });
  async function decide(id: string, approve: boolean) {
    if (approve && !confirm("Approve this snapshot's donation-list removals? Previously started payments remain tracked.")) return;
    setReviewBusy(true);
    try { await review({ data: { id, approve } }); toast.success(approve ? "Removals approved." : "Removals rejected."); await Promise.all([reviews.refetch(), q.refetch(), syncQ.refetch()]); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Review failed."); }
    finally { setReviewBusy(false); }
  }
  const q = useQuery({
    queryKey: ["admin", "egiving-recipients"],
    queryFn: async () => {
      const { data, error } = await supabase.from("egiving_recipients").select("*").eq("kind", "church").order("name");
      if (error) throw error;
      return data;
    },
  });
  const syncQ = useQuery({
    queryKey: ["admin", "hme-give-sync"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hme_give_sync")
        .select("last_synced_at, last_attempt_at, last_error, recipient_count")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const [open, setOpen] = useState<string | null>(null);

  const lastSynced = syncQ.data?.last_synced_at ?? null;
  const lastError = syncQ.data?.last_error ?? null;

  return (
    <section className="space-y-4">
      <SectionHeader
        icon={<HeartHandshake className="h-5 w-5" />}
        title="Donation recipients"
        text="Synced automatically from NectarGive (give.nectar-pay.com). Replacement addresses wait 4 hours; large removals need approval here."
        right={
          <div className="text-right text-xs text-muted-foreground">
            <div className="font-medium text-foreground">Last synced</div>
            <div>{syncQ.isLoading ? "Loading…" : formatSyncTime(lastSynced)}</div>
          </div>
        }
      />

      {(reviews.data ?? []).map((r) => {
        const snapshot = r.snapshot as { institutions?: Array<{ slug: string; active: boolean; donation_address: string | null }> };
        const removed = (q.data ?? []).filter((recipient) => recipient.active && !recipient.blocked && !(snapshot.institutions ?? []).some((item) => item.active && (item.slug.toLowerCase() === recipient.slug?.toLowerCase() || item.donation_address === recipient.address)));
        return <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 border border-warning/40 bg-warning/10 p-3">
        <div className="min-w-0 text-sm"><p>Donation-list removals awaiting approval · {formatSyncTime(r.sent_at)}</p><p className="mt-1 text-xs text-muted-foreground">Hide {removed.length} organizations: {removed.map((item) => item.name).join(", ")}</p></div>
        <div className="flex gap-2"><Button size="sm" disabled={reviewBusy} onClick={() => void decide(r.id, true)}>Approve removals</Button><Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => void decide(r.id, false)}>Reject</Button></div>
      </div>; })}
      {lastError && (
        <Card className="border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          Last sync issue: {lastError}
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        <div className="hidden grid-cols-[1fr_auto_1.4fr_auto_2rem] gap-4 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground md:grid">
          <span>Name</span><span>Category</span><span>Donation address</span><span>Status</span><span />
        </div>
        {q.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : (q.data ?? []).length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No institutions synced yet from NectarGive.</p>
        ) : (q.data ?? []).map((r) => {
          const isOpen = open === r.address;
          return (
            <div key={r.address} className="border-b border-border/60 last:border-0">
              <div className="grid cursor-pointer grid-cols-[1fr_auto_auto_2rem] items-center gap-4 px-4 py-3 hover:bg-muted/30 md:grid-cols-[1fr_auto_1.4fr_auto_2rem]"
                onClick={() => setOpen(isOpen ? null : r.address)}>
                <span className="font-medium">{r.name}</span>
                <Pill tone="primary">{categoryLabel(r.category)}</Pill>
                <span className="hidden truncate font-mono text-xs text-muted-foreground md:block">{r.address.slice(0, 8)}…{r.address.slice(-6)}</span>
                <Pill tone={r.active ? "good" : "muted"}>{r.blocked ? "Blocked" : r.pending_address ? "Address pending" : r.active ? "Active" : "Hidden"}</Pill>
                <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </div>
              {isOpen && (
                <div className="space-y-2 border-t border-border/60 bg-muted/20 px-4 py-4 text-sm">
                  {r.pending_address && <div className="space-y-1 border-l-2 border-warning pl-3 text-xs">
                    <p className="font-medium">Replacement waits until {formatSyncTime(r.pending_activates_at)}</p>
                    <code className="break-all">{r.pending_address}</code>
                    <p>The current address stays in use during the wait.</p>
                    <Button size="sm" variant="outline" disabled={reviewBusy} onClick={async () => {
                      if (!confirm("Cancel this replacement address and keep the current donation address?")) return;
                      setReviewBusy(true);
                      try { await cancelAddress({ data: { address: r.address } }); toast.success("Address change cancelled."); await q.refetch(); }
                      catch (error) { toast.error(error instanceof Error ? error.message : "Cancellation failed."); }
                      finally { setReviewBusy(false); }
                    }}>Cancel address change</Button>
                  </div>}
                  <div className="text-xs text-muted-foreground">Donation address (read-only · managed in NectarGive)</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="break-all font-mono text-xs">{r.address}</code>
                    <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(r.address); toast.success("Copied."); }}>Copy</Button>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                    {r.slug && <span>Slug: <span className="font-mono text-foreground">{r.slug}</span></span>}
                    {r.coin_id && <span>Coin ID: <span className="font-mono text-foreground">{r.coin_id}</span></span>}
                    {r.synced_at && <span>Updated: {formatSyncTime(r.synced_at)}</span>}
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {r.give_url && <a href={r.give_url} target="_blank" rel="noreferrer" className="text-primary underline">Give page</a>}
                    {r.page_url && <a href={r.page_url} target="_blank" rel="noreferrer" className="text-primary underline">Institution page</a>}
                    {r.website && <a href={r.website} target="_blank" rel="noreferrer" className="text-primary underline">Website</a>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {r.active ? "Payments to this address count toward the eGiving discount." : "Hidden from new payments; previously started sales remain tracked."}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </Card>
    </section>
  );
}

/* ---------------- Participating merchants ---------------- */

function MerchantsSection() {
  const [filter, setFilter] = useState("");
  const q = useQuery({
    queryKey: ["admin", "egiving-merchants"],
    queryFn: async () => {
      const { data, error } = await activeStores(supabase.from("stores").select("id, name, egiving_enabled")).order("name");
      if (error) throw error;
      return data;
    },
  });
  async function toggle(id: string, v: boolean) {
    const { error } = await supabase.from("stores").update({ egiving_enabled: v }).eq("id", id);
    if (error) return toast.error(error.message);
    void q.refetch();
  }
  const rows = (q.data ?? []).filter((s) => s.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.egiving_enabled) - Number(a.egiving_enabled));
  const on = (q.data ?? []).filter((s) => s.egiving_enabled).length;
  return (
    <section className="space-y-4">
      <div className="flex gap-3">
        <div className="mt-0.5 text-primary"><Store className="h-5 w-5" /></div>
        <div>
          <h2 className="text-lg font-semibold">Give merchants</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">Stores that accept Give payments at the community discount (merchants manage this in their store portal, or you can toggle it here). {on} of {q.data?.length ?? 0} are in.</p>
        </div>
      </div>
      <Input placeholder="Find a store" value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-sm" />
      <Card className="max-h-[28rem] overflow-y-auto p-0">
        {q.isLoading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? <p className="p-4 text-sm text-muted-foreground">No stores found.</p> :
          rows.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-4 border-b border-border/60 px-4 py-3 last:border-0">
              <span className="font-medium">{s.name}</span>
              <Switch checked={s.egiving_enabled} onCheckedChange={(v) => toggle(s.id, v)} aria-label={`${s.name} in Give`} />
            </div>
          ))}
      </Card>
    </section>
  );
}
