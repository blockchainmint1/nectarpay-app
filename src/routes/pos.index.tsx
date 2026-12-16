// /pos — the POS terminal app. Locked-down fullscreen shell, brick-splashes
// if unpaired, optional PIN lock, idle auto-lock, sale flow: amount → tip →
// fullscreen QR → paid.

import { cardUrlFromTag } from "@/lib/card-partners";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Settings, History, Lock, X, PenLine, Mail, Printer } from "lucide-react";
import { loadCreds, signedJson, type TerminalCreds } from "@/lib/pos-client";
import { loadSettings, sha256, type PosSettings } from "@/lib/pos-settings";
import { EVM_CHAIN_LABEL, evmChainsForStable } from "@/lib/chains/networks";
import { qrToDataURL } from "@/lib/qr";
import { buildPaymentUri } from "@/lib/payment-uri";
import { NectarPrinter, NectarNfc, isNative, Tangem, type ReceiptPayload, type ReceiptLine } from "@/lib/pos-native";
import { parseSignatureDataUrl } from "@/lib/sale-signature";
import { compactSignature } from "@/lib/signature-print";
import { useServerFn } from "@tanstack/react-start";
import { startTangemPayment, submitTangemPayment } from "@/lib/tangem-pay.functions";
import { Checkbox } from "@/components/ui/checkbox";
import { marketingConsentText } from "@/lib/customers";
import { CryptoPopCardScreen } from "@/components/cryptopop-card-screen";
import { PaymentProgressPanel } from "@/components/payment-progress-panel";
import { buildProgressView, type WalletProgressInfo } from "@/lib/payment-progress";

function joinNets(names: string[]): string {
  if (names.length <= 1) return names.join("");
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

export const Route = createFileRoute("/pos/")({
  head: () => ({
    meta: [
      { title: "Nectar.Pay POS" },
      { name: "description", content: "Nectar.Pay terminal checkout, crypto payments, and customer receipts." },
      { property: "og:title", content: "Nectar.Pay POS" },
      { property: "og:description", content: "Nectar.Pay terminal checkout and customer receipts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "viewport", content: "width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" },
      { name: "theme-color", content: "#1a1108" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PosShell,
});

type InvoiceResp = {
  id: string;
  checkout_url: string;
  fiat_amount: number;
  currency: string;
  chain: string | null;
  token_symbol: string | null;
  address: string | null;
  crypto_amount: number | null;
  expires_at: string;
  preferred_evm_chain?: string | null;
};


type InvoiceStatus = {
  id: string;
  status: "pending" | "detected" | "underpaid" | "confirmed" | "paid" | "overpaid" | "expired" | "cancelled" | "failed";
  chain: string | null;
  crypto_amount: number | null;
  address: string | null;
  tx_hash: string | null;
  paid_at: string | null;
  fiat_amount: number;
  currency: string;
  expires_at: string;
  token_symbol?: string | null;
  paid_usd?: number;
  due_usd?: number;
  paid_crypto?: number;
  due_crypto?: number | null;
  payment_program?: string | null;
  discount_usd?: number | null;
  discount_pct?: number | null;
  wallet_progress?: {
    event: "paying" | "payment_submitted";
    event_at: string | null;
    partner_name: string | null;
    txid: string | null;
    submitted_at: string | null;
  } | null;
};

function egivingInfo(status: InvoiceStatus) {
  if (status.payment_program !== "egiving" || !status.discount_usd) return null;
  const discountCents = Math.round(status.discount_usd * 100);
  const totalCents = Math.round(status.fiat_amount * 100);
  return { pct: status.discount_pct ?? 10, discountCents, receivedCents: totalCents - discountCents };
}


type PaymentOption = {
  key: string;
  chain: string;
  tokenSymbol: string | null;
  label: string;
};

function fmt(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

// ─── Shell: pairing-gate + lock-gate ─────────────────────────────────────

function PosShell() {
  const navigate = useNavigate();
  const [creds, setCreds] = useState<TerminalCreds | null>(null);
  const [bootChecked, setBootChecked] = useState(false);
  const [settings, setSettings] = useState<PosSettings>(() => loadSettings());

  useEffect(() => {
    const c = loadCreds();
    if (!c) {
      navigate({ to: "/pos/pair" });
      return;
    }
    setCreds(c);
    setSettings(loadSettings());
    setBootChecked(true);
  }, [navigate]);

  if (!bootChecked || !creds) {
    return <Splash label="STARTING…" />;
  }
  return <Sale creds={creds} settings={settings} />;
}

function Splash({ label }: { label: string }) {
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-[#1a1108] text-white">
      <Lock className="size-8 text-white/40" />
      <p className="mt-3 text-[10px] font-bold tracking-[0.3em] text-white/60">{label}</p>
    </div>
  );
}

// ─── Sale state machine ──────────────────────────────────────────────────

type Screen = "amount" | "tip" | "chain" | "card" | "waiting" | "underpaid" | "paid" | "signature" | "email" | "cancelled" | "expired";

interface Experience {
  tip_enabled: boolean;
  signature_enabled: boolean;
  print_signature?: boolean;
  email_receipt_enabled: boolean;
}
const DEFAULT_EXPERIENCE: Experience = { tip_enabled: true, signature_enabled: false, email_receipt_enabled: false };

interface ReceiptConfig {
  business_name: string | null;
  address: string | null;
  logo_url: string | null;
  footer: string | null;
  tax_id: string | null;
}
const DEFAULT_RECEIPT: ReceiptConfig = { business_name: null, address: null, logo_url: null, footer: null, tax_id: null };

function Sale({ creds, settings }: { creds: TerminalCreds; settings: PosSettings }) {
  const activeSaleKey = `nectarpay.pos.activeSale.${creds.terminalId}`;
  const restored = useMemo(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.sessionStorage.getItem(activeSaleKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { screen?: Screen; invoice?: InvoiceResp; subtotalCents?: number; finalTipCents?: number; cardSent?: boolean };
      if (!parsed.invoice?.id || !parsed.screen || !["waiting", "underpaid", "card"].includes(parsed.screen)) return null;
      return parsed;
    } catch { return null; }
  }, [activeSaleKey]);

  const [screen, setScreen] = useState<Screen>(() => restored?.screen ?? "amount");
  const [subtotalCents, setSubtotalCents] = useState(() => restored?.subtotalCents ?? 0);
  const [tipBps, setTipBps] = useState(0);
  const [customTipCents, setCustomTipCents] = useState<number | null>(null);
  const [invoice, setInvoice] = useState<InvoiceResp | null>(() => restored?.invoice ?? null);
  const [status, setStatus] = useState<InvoiceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [options, setOptions] = useState<PaymentOption[] | null>(null);
  const [optionsErr, setOptionsErr] = useState<string | null>(null);
  const [finalTipCents, setFinalTipCents] = useState(() => restored?.finalTipCents ?? 0);
  const [tappedUid, setTappedUid] = useState<string | null>(null);
  const [tappedUrl, setTappedUrl] = useState<string | null>(null);
  const [cardSent, setCardSent] = useState(() => restored?.cardSent ?? false);
  const [pollTrigger, setPollTrigger] = useState(0);
  const [experience, setExperience] = useState<Experience>(DEFAULT_EXPERIENCE);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [receiptCfg, setReceiptCfg] = useState<ReceiptConfig>(DEFAULT_RECEIPT);
  // The signature the customer just drew, kept for this sale's print + preview.
  const [signature, setSignature] = useState<{ dataUrl: string; base64: string } | null>(null);

  const taxCents = Math.round((subtotalCents * settings.taxBps) / 10_000);
  const tipCents = customTipCents !== null ? customTipCents : Math.round((subtotalCents * tipBps) / 10_000);
  const totalCents = subtotalCents + taxCents + tipCents;
  const hasTips = experience.tip_enabled && settings.tipPresetsBps.some((b) => b > 0);

  // Fetch the store's enabled chains once on boot so we can show them on the
  // chain-picker screen. Errors are non-fatal — we fall back to "customer picks".
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await signedJson<{ options: PaymentOption[]; experience?: Experience; store_name?: string | null; receipt?: Partial<ReceiptConfig> }>(
          creds, "/api/public/v1/terminals/options",
        );
        if (cancelled) return;
        setOptions(res.options ?? []);
        if (res.store_name) setStoreName(res.store_name);
        if (res.experience) setExperience({ ...DEFAULT_EXPERIENCE, ...res.experience });
        if (res.receipt) setReceiptCfg({ ...DEFAULT_RECEIPT, ...res.receipt });
      } catch (e) {
        if (!cancelled) setOptionsErr((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [creds]);

  const press = (k: string) => {
    if (k === "C") return setSubtotalCents(0);
    if (k === "⌫") return setSubtotalCents((c) => Math.floor(c / 10));
    if (k === "00") return setSubtotalCents((c) => Math.min(c * 100, 100_000_000));
    setSubtotalCents((c) => Math.min(c * 10 + Number(k), 100_000_000));
  };

  const onChargePress = () => {
    if (subtotalCents <= 0) return;
    if (hasTips) setScreen("tip");
    else goToChainPicker(0);
  };

  // After tip is chosen, move to the chain picker (or skip straight to invoice
  // creation if the store hasn't enabled any chains — preserves old behavior).
  const goToChainPicker = (overrideTipCents?: number) => {
    const finalTip = overrideTipCents ?? tipCents;
    setFinalTipCents(finalTip);
    if (!options || options.length === 0) {
      void createInvoice(finalTip, null);
      return;
    }
    setScreen("chain");
  };

  const createInvoice = async (finalTip: number, option: string | null, next: Screen = "waiting") => {
    if (subtotalCents <= 0) return;
    setBusy(true); setErr(null);
    try {
      const finalTotal = subtotalCents + taxCents + finalTip;
      const memo = [
        `subtotal:${subtotalCents}`,
        taxCents ? `tax:${taxCents}` : null,
        finalTip ? `tip:${finalTip}` : null,
      ].filter(Boolean).join(" ");
      const inv = await signedJson<InvoiceResp>(creds, "/api/public/v1/terminals/invoice", {
        method: "POST",
        body: { amount_cents: finalTotal, currency: "USD", memo, option },
      });
      setInvoice(inv);
      setScreen(next);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // While the payment chooser is on screen, listen for a CryptoPOP card tap:
  // the tap itself picks "CryptoPOP card", creates the TSD invoice, and jumps
  // straight into the card flow — no button press needed.
  useEffect(() => {
    if (screen !== "chain" || !isNative()) return;
    const hasTsd = (options ?? []).some((o) => o.chain === "txc" && (o.tokenSymbol ?? "").toUpperCase() === "TSD");
    if (!hasTsd) return;
    let stopped = false;
    let fired = false;
    let subscription: { remove: () => Promise<void> } | undefined;
    void NectarNfc.start((event) => {
      if (stopped || fired || !event.uid) return;
      fired = true;
      setTappedUid(event.uid);
      setTappedUrl(cardUrlFromTag(event));
      void createInvoice(finalTipCents, null, "card");
    }).then((sub) => {
      if (stopped) void sub.remove(); else subscription = sub;
    }).catch(() => { /* reader unavailable: the on-screen button still works */ });
    return () => { stopped = true; if (subscription) void subscription.remove(); };
    // createInvoice/finalTipCents are captured with the values set before
    // entering the chooser; re-subscribing on every render would churn the reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, options]);

  // Poll status while waiting. After confirmation, advance into the optional
  // signature → email-receipt → final receipt sequence based on store settings.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (invoice && (screen === "waiting" || screen === "underpaid" || screen === "card")) {
      try {
        window.sessionStorage.setItem(activeSaleKey, JSON.stringify({ screen, invoice, subtotalCents, finalTipCents, cardSent }));
      } catch { /* ignore */ }
    } else {
      window.sessionStorage.removeItem(activeSaleKey);
    }
  }, [activeSaleKey, screen, invoice, subtotalCents, finalTipCents, cardSent]);

  useEffect(() => {
    if (!(screen === "waiting" || screen === "underpaid" || (screen === "card" && cardSent)) || !invoice) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const s = await signedJson<InvoiceStatus>(creds, `/api/public/v1/terminals/invoice/${invoice.id}`);
        if (cancelled) return;
        setStatus(s);
        if (s.status === "paid" || s.status === "confirmed" || s.status === "overpaid") {
          if (experience.signature_enabled) setScreen("signature");
          else if (experience.email_receipt_enabled) setScreen("email");
          else setScreen("paid");
        }
        else if (s.status === "underpaid") setScreen("underpaid");
        else if (s.status === "cancelled") setScreen("cancelled");
        else if (s.status === "expired") setScreen("expired");
      } catch { /* keep polling */ }
    };
    void tick();
    const id = setInterval(tick, 1500);
    return () => { cancelled = true; clearInterval(id); };
  }, [screen, cardSent, invoice, creds, experience.signature_enabled, experience.email_receipt_enabled, pollTrigger]);




  const reset = () => {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(activeSaleKey);
    setSubtotalCents(0); setTipBps(0); setCustomTipCents(null);
    setInvoice(null); setStatus(null); setErr(null);
    setFinalTipCents(0);
    setTappedUid(null); setCardSent(false);
    setSignature(null);
    setScreen("amount");
  };

  const onCancel = async () => {
    if (invoice) {
      try { await signedJson(creds, `/api/public/v1/terminals/invoice/${invoice.id}/cancel`, { method: "POST", body: {} }); } catch { /* ignore */ }
    }
    reset();
  };

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-[#1a1108] text-white">
      <Header storeName={storeName} />
      <main className="flex min-h-0 flex-1 flex-col">
        {screen === "amount" && (
          <AmountScreen subtotalCents={subtotalCents} taxCents={taxCents} taxBps={settings.taxBps} press={press} onCharge={onChargePress} busy={busy} err={err} />
        )}
        {screen === "tip" && (
          <TipScreen
            subtotalCents={subtotalCents} taxCents={taxCents} tipCents={tipCents} totalCents={totalCents}
            tipBps={tipBps} customTipCents={customTipCents} presetsBps={settings.tipPresetsBps}
            onPickPreset={(bps) => { setTipBps(bps); setCustomTipCents(null); }}
            onPickCustom={(c) => { setTipBps(0); setCustomTipCents(c); }}
            onSkip={() => goToChainPicker(0)} onConfirm={() => goToChainPicker()} onBack={() => setScreen("amount")}
            busy={busy}
          />
        )}
        {screen === "chain" && (
          <ChainScreen
            totalCents={subtotalCents + taxCents + finalTipCents}
            options={options ?? []}
            optionsErr={optionsErr}
            busy={busy}
            err={err}
            onPick={(opt) => createInvoice(finalTipCents, opt)}
            onCard={() => { setTappedUid(null); setCardSent(false); void createInvoice(finalTipCents, null, "card"); }}
            onBack={() => setScreen(hasTips ? "tip" : "amount")}
          />
        )}
        {screen === "card" && invoice && (
          <CryptoPopCardScreen
            creds={creds}
            invoiceId={invoice.id}
            totalCents={subtotalCents + taxCents + finalTipCents}
            initialUid={tappedUid}
            initialCardUrl={tappedUrl}
            onPaid={() => setCardSent(true)}
            onUseQr={() => setScreen("waiting")}
            onCancel={onCancel}
          />
        )}
        {screen === "waiting" && invoice && (
          <WaitingScreen invoice={invoice} status={status} onCancel={onCancel} onRefresh={() => setPollTrigger((n) => n + 1)} storeName={storeName} />
        )}
        {screen === "underpaid" && invoice && status && (
          <UnderpaidScreen invoice={invoice} status={status} onCancel={onCancel} storeName={storeName} />
        )}

        {screen === "signature" && invoice && (
          <SignatureScreen
            onSkip={() => setScreen(experience.email_receipt_enabled ? "email" : "paid")}
            onSubmit={async (dataUrl) => {
              const parsed = parseSignatureDataUrl(dataUrl);
              if (parsed) setSignature({ dataUrl, base64: parsed.base64 });
              try { await signedJson(creds, `/api/public/v1/terminals/invoice/${invoice.id}/receipt`, { method: "POST", body: { signature_data_url: dataUrl } }); } catch { /* non-fatal */ }
              setScreen(experience.email_receipt_enabled ? "email" : "paid");
            }}
          />
        )}
        {screen === "email" && invoice && (
          <EmailReceiptScreen
            storeName={storeName || "this store"}
            onSkip={() => setScreen("paid")}
            onSubmit={async (email, marketingOptIn) => {
              await signedJson(creds, `/api/public/v1/terminals/invoice/${invoice.id}/receipt`, { method: "POST", body: { email, marketing_opt_in: marketingOptIn } });
              setScreen("paid");
            }}
          />
        )}
        {screen === "paid" && status && (
          <PaidScreen
            status={status}
            onDone={reset}
            receiptCfg={receiptCfg}
            subtotalCents={subtotalCents}
            taxCents={taxCents}
            tipCents={finalTipCents}
            signature={signature}
            printSignature={experience.print_signature ?? false}
          />
        )}
        {screen === "cancelled" && <DoneScreen label="PAYMENT CANCELLED" onDone={reset} />}
        {screen === "expired" && <DoneScreen label="INVOICE EXPIRED" onDone={reset} />}
      </main>
    </div>
  );
}

function Header({ storeName }: { storeName: string | null }) {
  return (
    <header className="flex shrink-0 items-center justify-between border-b border-white/5 bg-black/40 px-4 py-2 backdrop-blur">
      <div className="flex items-center gap-2 min-w-0">
        <div className="size-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)] flex-shrink-0" />
        <span className="text-[10px] font-bold tracking-[0.25em] text-amber-300/90 truncate">
          NECTAR-PAY{storeName ? ` · ${storeName.toUpperCase()}` : " · POS"}
        </span>
      </div>
      <div className="flex items-center gap-1 flex-shrink-0">
        <Link to="/pos/history" className="rounded-md p-1.5 text-white/70 hover:bg-white/10" aria-label="History">
          <History className="size-4" />
        </Link>
        <Link to="/pos/settings" className="rounded-md p-1.5 text-white/70 hover:bg-white/10" aria-label="Settings">
          <Settings className="size-4" />
        </Link>
      </div>
    </header>
  );
}

function AmountScreen({
  subtotalCents, taxCents, taxBps, press, onCharge, busy, err,
}: {
  subtotalCents: number; taxCents: number; taxBps: number;
  press: (k: string) => void; onCharge: () => void; busy: boolean; err: string | null;
}) {
  const keys = useMemo(() => ["1","2","3","4","5","6","7","8","9","00","0","⌫"], []);
  const showTax = taxBps > 0 && subtotalCents > 0;
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-4">
        <p className="text-[10px] font-bold tracking-[0.25em] text-white/50">{showTax ? "SUBTOTAL" : "AMOUNT DUE"}</p>
        <div className="text-6xl font-black tabular-nums tracking-tight sm:text-7xl">{fmt(subtotalCents)}</div>
        {showTax && (
          <div className="mt-2 text-xs text-white/60 tabular-nums">
            + tax ({(taxBps / 100).toFixed(2)}%): {fmt(taxCents)} ={" "}
            <span className="font-semibold text-white">{fmt(subtotalCents + taxCents)}</span>
          </div>
        )}
        {err && <p className="mt-3 text-center text-xs text-red-400">{err}</p>}
      </div>
      <div className="border-t border-white/5 bg-white/[0.02] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
          {keys.map((k) => (
            <button key={k} onClick={() => press(k)} className="h-14 rounded-lg bg-white/5 text-2xl font-semibold transition hover:bg-white/10 active:scale-[0.97]">
              {k}
            </button>
          ))}
        </div>
        <div className="mx-auto mt-2 grid max-w-md grid-cols-3 gap-2">
          <button onClick={() => press("C")} className="h-12 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/70 hover:bg-white/5">
            CLEAR
          </button>
          <button
            onClick={onCharge}
            disabled={subtotalCents <= 0 || busy}
            className="col-span-2 h-12 rounded-lg bg-amber-500 text-sm font-bold tracking-widest text-black hover:bg-amber-400 disabled:opacity-40"
          >
            {busy ? "…" : `CHARGE ${fmt(subtotalCents + taxCents)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function TipScreen({
  subtotalCents, taxCents, tipCents, totalCents, tipBps, customTipCents, presetsBps,
  onPickPreset, onPickCustom, onSkip, onConfirm, onBack, busy,
}: {
  subtotalCents: number; taxCents: number; tipCents: number; totalCents: number;
  tipBps: number; customTipCents: number | null; presetsBps: number[];
  onPickPreset: (bps: number) => void; onPickCustom: (cents: number) => void;
  onSkip: () => void; onConfirm: () => void; onBack: () => void; busy: boolean;
}) {
  const [showCustom, setShowCustom] = useState(false);
  const [customInput, setCustomInput] = useState(0);
  const enabled = presetsBps.filter((b) => b > 0);

  const press = (k: string) => {
    if (k === "C") return setCustomInput(0);
    if (k === "⌫") return setCustomInput((c) => Math.floor(c / 10));
    if (k === "00") return setCustomInput((c) => Math.min(c * 100, 100_000_000));
    setCustomInput((c) => Math.min(c * 10 + Number(k), 100_000_000));
  };
  const keys = ["1","2","3","4","5","6","7","8","9","00","0","⌫"];

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-4 text-center">
      <p className="text-[10px] font-bold tracking-[0.25em] text-white/50">ADD A TIP?</p>
      <p className="mt-1 text-xs text-white/60">
        Subtotal {fmt(subtotalCents)}{taxCents > 0 && <> · Tax {fmt(taxCents)}</>}
      </p>
      <div className="mt-2 text-5xl font-black tabular-nums">{fmt(totalCents)}</div>

      {!showCustom ? (
        <>
          <div className="mt-5 grid w-full max-w-md grid-cols-3 gap-2">
            {enabled.map((bps) => {
              const active = tipBps === bps && customTipCents === null;
              return (
                <button
                  key={bps}
                  onClick={() => onPickPreset(bps)}
                  className={`flex h-20 flex-col items-center justify-center rounded-xl border-2 transition ${active ? "border-amber-400 bg-amber-400/10" : "border-white/15 hover:border-white/30"}`}
                >
                  <span className="text-2xl font-black">{(bps / 100).toFixed(0)}%</span>
                  <span className="text-[10px] tabular-nums text-white/60">{fmt(Math.round((subtotalCents * bps) / 10_000))}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid w-full max-w-md grid-cols-2 gap-2">
            <button onClick={onSkip} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/70 hover:bg-white/5">
              NO TIP
            </button>
            <button onClick={() => { setShowCustom(true); setCustomInput(0); }} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/70 hover:bg-white/5">
              CUSTOM
            </button>
          </div>
          <div className="mt-3 grid w-full max-w-md grid-cols-2 gap-2">
            <button onClick={onBack} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/60 hover:bg-white/5">
              ← BACK
            </button>
            <button onClick={onConfirm} disabled={busy} className="h-11 rounded-lg bg-amber-500 text-xs font-bold tracking-widest text-black hover:bg-amber-400 disabled:opacity-40">
              {busy ? "…" : `CHARGE ${fmt(totalCents)}`}
            </button>
          </div>
        </>
      ) : (
        <div className="mt-4 w-full max-w-xs">
          <p className="text-[10px] font-bold tracking-widest text-white/50">CUSTOM TIP</p>
          <div className="mt-1 text-3xl font-black tabular-nums">{fmt(customInput)}</div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {keys.map((k) => (
              <button key={k} onClick={() => press(k)} className="h-12 rounded-lg bg-white/5 text-xl font-semibold hover:bg-white/10 active:scale-[0.97]">
                {k}
              </button>
            ))}
          </div>
          <button
            onClick={() => { onPickCustom(customInput); setShowCustom(false); }}
            disabled={customInput <= 0}
            className="mt-3 h-11 w-full rounded-lg bg-amber-500 text-xs font-bold tracking-widest text-black hover:bg-amber-400 disabled:opacity-40"
          >
            ADD {fmt(customInput)} TIP
          </button>
          <button onClick={() => setShowCustom(false)} className="mt-2 text-[10px] font-bold tracking-widest text-white/50">
            CANCEL
          </button>
        </div>
      )}
    </div>
  );
}

function ChainScreen({
  totalCents, options, optionsErr, busy, err, onPick, onCard, onBack,
}: {
  onCard: () => void;
  totalCents: number;
  options: PaymentOption[];
  optionsErr: string | null;
  busy: boolean;
  err: string | null;
  onPick: (option: string | null) => void;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 py-4">
      <div className="flex-shrink-0 text-center">
        <p className="text-[10px] font-bold tracking-[0.25em] text-white/50">CUSTOMER PAYS WITH</p>
        <div className="mt-1 text-4xl font-black tabular-nums">{fmt(totalCents)}</div>
      </div>

      <div className="mx-auto mt-5 grid w-full max-w-md grid-cols-2 min-h-0 flex-1 items-start gap-2 overflow-y-auto">
        {optionsErr && (
          <p className="col-span-2 text-center text-xs text-red-400">Couldn't load chains: {optionsErr}</p>
        )}
        {options.length === 0 && !optionsErr && (
          <p className="col-span-2 text-center text-xs text-white/50">
            No chains enabled for this store yet. Customer will pick on their phone.
          </p>
        )}
        {[...options]
          .map((opt) => ({ opt, tsd: opt.chain === "txc" && (opt.tokenSymbol ?? "").toUpperCase() === "TSD" }))
          .sort((a, b) => Number(b.tsd) - Number(a.tsd))
          .map(({ opt, tsd }) => (
          <button
            key={opt.key}
            disabled={busy}
            onClick={() => onPick(opt.key)}
            className={`group flex w-full items-center justify-between rounded-xl border-2 border-white/15 bg-white/[0.03] px-3 py-3 text-left transition hover:border-amber-400/60 hover:bg-amber-400/[0.05] disabled:opacity-40 ${tsd ? "col-span-2" : ""}`}
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold leading-tight">{opt.label}</div>
              <div className="mt-0.5 font-mono text-[10px] uppercase tracking-widest text-white/40">
                {opt.tokenSymbol ? `${opt.tokenSymbol} · ${opt.chain}` : opt.chain}
              </div>
            </div>
            <span className="ml-2 text-white/40 group-hover:text-amber-300">→</span>
          </button>
        ))}

        {options.some((o) => o.chain === "txc" && (o.tokenSymbol ?? "").toUpperCase() === "TSD") && (
          <button
            disabled={busy}
            onClick={onCard}
            className="col-span-2 flex w-full items-center justify-between rounded-xl border-2 border-amber-400/50 bg-amber-400/[0.06] px-3 py-3 text-left transition hover:border-amber-400 disabled:opacity-40"
          >
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold">Tap CryptoPOP card</div>
              <div className="mt-0.5 text-[11px] text-white/50">Just tap the card on this screen — or press here.</div>
            </div>
            <span className="ml-3 text-amber-300">→</span>
          </button>
        )}

        {/* Pinned at the bottom: hand the choice to the customer on the QR page. */}
        <div className="col-span-2 mt-2 border-t border-white/10 pt-2">
          <button
            disabled={busy}
            onClick={() => onPick(null)}
            className="flex w-full items-center justify-between rounded-xl border-2 border-dashed border-white/15 bg-transparent px-4 py-4 text-left transition hover:border-white/40 hover:bg-white/[0.03] disabled:opacity-40"
          >
            <div className="min-w-0 flex-1">
              <div className="text-base font-bold">Choose on Device</div>
              <div className="mt-0.5 text-[11px] text-white/50">
                Shows a QR that opens a chooser on the customer's phone.
              </div>
            </div>
            <span className="ml-3 text-white/40">→</span>
          </button>
        </div>

        {err && <p className="mt-2 text-center text-xs text-red-400">{err}</p>}
      </div>

      <div className="mx-auto mt-3 w-full max-w-md flex-shrink-0">
        <button
          onClick={onBack}
          disabled={busy}
          className="h-11 w-full rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/60 hover:bg-white/5 disabled:opacity-40"
        >
          ← BACK
        </button>
      </div>
    </div>
  );
}




function paymentUri(chain: string, address: string, amount: number | null, tokenSymbol: string | null, label?: string | null, invoiceId?: string | null): string {
  // `chain === "eth"` is our multi-chain-EVM umbrella (address valid on ETH/Base/BSC).
  // Emit a bare `ethereum:<addr>` so the payer's wallet picks the chain + token.
  // `label` carries the store name so wallets can name the tx locally.
  return buildPaymentUri(chain, address, amount, tokenSymbol, { multiChainEvm: chain === "eth", label, invoiceId });
}


function WaitingScreen({
  invoice, status, onCancel, onRefresh, storeName,
}: { invoice: InvoiceResp; status: InvoiceStatus | null; onCancel: () => void; onRefresh: () => void; storeName?: string | null }) {
  const expiresMs = new Date(invoice.expires_at).getTime();
  const [remaining, setRemaining] = useState(() => Math.max(0, expiresMs - Date.now()));
  const [addressOnly, setAddressOnly] = useState(false);
  const [showOriginalQr, setShowOriginalQr] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");

  useEffect(() => {
    const id = setInterval(() => setRemaining(Math.max(0, expiresMs - Date.now())), 1000);
    return () => clearInterval(id);
  }, [expiresMs]);

  const hasWallet = !!(invoice.chain && invoice.address);
  const assetLabel = (() => {
    const chain = invoice.chain;
    const token = invoice.token_symbol;
    if (!chain) return "";
    if (chain === "eth") {
      // Native or stable on an EVM chain — address is valid on all EVM chains
      // the wallet supports for that asset.
      const nets = token
        ? evmChainsForStable(token).map((k) => EVM_CHAIN_LABEL[k].toUpperCase())
        : ["ETH", "BASE"]; // BNB Chain is retired: never invite it
      if (token) return `${token} on ${joinNets(nets)}`;
      return joinNets(nets);
    }
    return token ? `${token} on ${chain.toUpperCase()}` : chain.toUpperCase();
  })();

  // Build the QR value: wallet URI when chain pre-selected, else checkout page.
  // For the multi-chain EVM umbrella ("eth"), retarget to the merchant's
  // preferred EVM chain so wallets auto-fill token + amount (one-tap pay).
  // The same address works on the other EVM chains — see caption below.
  const qrValue = useMemo(() => {
    if (!hasWallet) return invoice.checkout_url;
    if (addressOnly) return invoice.address!;
    const preferred = invoice.preferred_evm_chain || "base";
    const effectiveChain =
      invoice.chain === "eth" && invoice.token_symbol
        ? (evmChainsForStable(invoice.token_symbol).includes(preferred as never)
            ? preferred
            : invoice.chain)
        : invoice.chain!;
    return paymentUri(effectiveChain, invoice.address!, invoice.crypto_amount, invoice.token_symbol, storeName, invoice.id);
  }, [hasWallet, addressOnly, invoice, storeName]);


  useEffect(() => {
    let cancelled = false;
    qrToDataURL(qrValue, { width: 640, margin: 1, color: { dark: "#000", light: "#fff" } })
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [qrValue]);

  const mm = Math.floor(remaining / 60_000);
  const ss = Math.floor((remaining % 60_000) / 1000).toString().padStart(2, "0");
  const detected = status && (status.status === "detected" || status.status === "underpaid");
  const walletProgress: WalletProgressInfo | null = status?.wallet_progress
    ? {
        event: status.wallet_progress.event,
        eventAt: status.wallet_progress.event_at,
        partnerName: status.wallet_progress.partner_name,
        txid: status.wallet_progress.txid,
        submittedAt: status.wallet_progress.submitted_at,
      }
    : null;
  const progressView = buildProgressView({
    invoiceStatus: status?.status ?? "pending",
    walletProgress,
    onChainTxHash: status?.tx_hash ?? null,
  });

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.25em] text-white/50">
        {progressView.active ? "PAYMENT IN PROGRESS" : hasWallet ? "SEND PAYMENT" : "SCAN TO PAY"}
      </p>
      <div className="mt-1 text-3xl font-black tabular-nums">{fmt(invoice.fiat_amount * 100, invoice.currency)}</div>
      {hasWallet && invoice.crypto_amount != null && (
        <div className="mt-0.5 text-xs font-mono text-white/70">
          {invoice.crypto_amount} {invoice.token_symbol ?? invoice.chain?.toUpperCase()}
        </div>
      )}

      {progressView.active && !showOriginalQr ? (
        <div className="mt-3 flex w-full justify-center">
          <PaymentProgressPanel
            variant="pos"
            invoiceStatus={status?.status ?? "pending"}
            walletProgress={walletProgress}
            onChainTxHash={status?.tx_hash ?? null}
            onRefresh={onRefresh}
            onShowQr={() => setShowOriginalQr(true)}
          />
        </div>
      ) : (
        <>
          {progressView.active && (
            <div className="mt-2 flex w-full max-w-sm items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[11px] text-amber-200">
              <span>Payment already submitted — do not pay again.</span>
              <button type="button" onClick={() => setShowOriginalQr(false)} className="shrink-0 font-bold underline">
                Live status
              </button>
            </div>
          )}
          {qrDataUrl && (
            <div className="mt-3 rounded-xl bg-white p-3 shadow-2xl">
              <img src={qrDataUrl} alt="Scan to pay" className="aspect-square w-[min(58vw,300px)]" />
            </div>
          )}
          {hasWallet && invoice.address && (
            <button
              type="button"
              onClick={() => { void navigator.clipboard?.writeText(invoice.address!); }}
              className="mt-2 max-w-[min(58vw,300px)] break-all font-mono text-[9px] leading-snug text-white/55 hover:text-white/80"
              title="Tap to copy"
            >
              {invoice.address}
            </button>
          )}
        </>
      )}

      <div className="mt-2 flex items-center gap-2 text-[10px] font-mono text-white/60">
        <span className="relative flex size-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
          <span className="relative inline-flex size-2 rounded-full bg-amber-400" />
        </span>
        {detected
          ? `detected · ${status?.chain ?? ""}`
          : progressView.active
            ? `${progressView.stage === "paying" ? "wallet active" : "verifying"} · ${mm}:${ss}`
            : `listening · ${mm}:${ss}`}
      </div>

      {!progressView.active && (hasWallet ? (
        <>
          <div className="mt-3 w-full max-w-sm rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[11px] font-bold text-amber-200">
            ⚠ ONLY SEND {assetLabel} TO THIS ADDRESS
          </div>
          {invoice.chain === "eth" && invoice.token_symbol && !addressOnly && (() => {
            const preferred = (invoice.preferred_evm_chain || "base") as never;
            const supported = evmChainsForStable(invoice.token_symbol);
            const others = supported.filter((k) => k !== preferred).map((k) => EVM_CHAIN_LABEL[k]);
            const preferredLabel = supported.includes(preferred) ? EVM_CHAIN_LABEL[preferred] : "Base";
            return (
              <p className="mt-2 max-w-sm text-[10px] leading-snug text-white/45">
                QR prefers <span className="text-white/70">{invoice.token_symbol} on {preferredLabel}</span>
                {others.length > 0 && <> — same address works on {joinNets(others)}</>}
              </p>
            );
          })()}
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-[11px] text-white/70">
            <input
              type="checkbox"
              checked={!addressOnly}
              onChange={(e) => setAddressOnly(!e.target.checked)}
              className="size-4 accent-amber-400"
            />
            Include amount &amp; token in QR
          </label>
        </>
      ) : (

        <p className="mt-2 max-w-xs text-[11px] text-white/50">
          Customer scans with any wallet and picks their chain on their phone.
        </p>
      ))}

      {hasWallet && invoice.chain === "eth" && (invoice.token_symbol ?? "").toUpperCase() === "USDC" && (
        <TangemTapButton invoiceId={invoice.id} />
      )}

      <button onClick={onCancel} className="mt-3 h-11 rounded-lg border border-white/15 px-8 text-xs font-bold tracking-widest text-white/70 hover:bg-white/5">
        CANCEL
      </button>
    </div>
  );
}

// Tap-to-pay via a Tangem card. Only rendered for USDC-on-ETH invoices so the
// card's ETH balance funds the ERC-20 Transfer. The existing invoice poller in
// Sale() flips to `detected` → `confirmed` once the tx lands on-chain.
function TangemTapButton({ invoiceId }: { invoiceId: string }) {
  const start = useServerFn(startTangemPayment);
  const submit = useServerFn(submitTangemPayment);
  const [phase, setPhase] = useState<"idle" | "scanning" | "starting" | "signing" | "submitting" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);

  if (!Tangem.isAvailable()) {
    console.warn("[tangem] plugin not available on this device — button hidden");
    return null;
  }

  const run = async () => {
    setErr(null);
    setPhase("scanning");
    console.info("[tangem] scan start · invoice", invoiceId);
    try {
      const card = await Tangem.scan();
      // Never show the customer's card ID or address in the on-device debug log.
      console.info("[tangem] scan OK");
      setPhase("starting");
      const intent = await start({
        data: { invoiceId, cardPublicKey: card.publicKey, cardId: card.cardId },
      });
      console.info("[tangem] intent ready", { intentId: intent.intentId, hashLen: intent.hashToSign?.length });
      setPhase("signing");
      const sig = await Tangem.signHash({
        cardId: card.cardId,
        publicKey: card.publicKey,
        hash: intent.hashToSign,
      });
      console.info("[tangem] sign OK", { sigLen: sig.signature?.length });
      setPhase("submitting");
      const res = await submit({ data: { intentId: intent.intentId, signatureHex: sig.signature } });
      console.info("[tangem] submitted", res);
      setPhase("sent");
    } catch (e) {
      console.error("[tangem] flow failed:", e);
      setErr((e as Error).message || "Tap failed");
      setPhase("idle");
    }
  };

  const label =
    phase === "scanning" ? "TAP CARD TO PHONE…" :
    phase === "starting" ? "PREPARING TX…" :
    phase === "signing" ? "TAP CARD AGAIN TO SIGN…" :
    phase === "submitting" ? "BROADCASTING…" :
    phase === "sent" ? "✓ SENT — WAITING FOR CONFIRMATION" :
    "TAP USDC CARD TO PAY";

  const busy = phase !== "idle" && phase !== "sent";

  return (
    <div className="mt-3 w-full max-w-sm">
      <button
        type="button"
        onClick={() => { void run(); }}
        disabled={busy || phase === "sent"}
        className="h-12 w-full rounded-lg bg-amber-400 px-4 text-xs font-bold tracking-widest text-black shadow-[0_0_18px_rgba(251,191,36,0.35)] hover:bg-amber-300 disabled:opacity-70"
      >
        {label}
      </button>
      {err && <p className="mt-2 text-center text-[11px] text-red-400">{err}</p>}
    </div>
  );
}

function UnderpaidScreen({
  invoice, status, onCancel, storeName,
}: { invoice: InvoiceResp; status: InvoiceStatus; onCancel: () => void; storeName?: string | null }) {
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [showQr, setShowQr] = useState(false);

  const owedUsd = Number(status.fiat_amount ?? invoice.fiat_amount);
  const paidUsd = Number(status.paid_usd ?? 0);
  const dueUsd = Math.max(0, owedUsd - paidUsd);
  const dueCrypto = status.due_crypto != null
    ? Number(status.due_crypto)
    : (invoice.crypto_amount != null && owedUsd > 0
        ? Math.max(0, Number(invoice.crypto_amount) * (dueUsd / owedUsd))
        : null);
  const tokenLabel = invoice.token_symbol ?? invoice.chain?.toUpperCase() ?? "";

  const qrValue = useMemo(() => {
    if (!invoice.chain || !invoice.address) return "";
    return paymentUri(invoice.chain, invoice.address, dueCrypto, invoice.token_symbol, storeName, invoice.id);
  }, [invoice, dueCrypto, storeName]);

  useEffect(() => {
    if (!showQr || !qrValue) return;
    let cancelled = false;
    qrToDataURL(qrValue, { width: 640, margin: 1, color: { dark: "#000", light: "#fff" } })
      .then((url) => { if (!cancelled) setQrDataUrl(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [qrValue, showQr]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-3 text-center">
      <p className="text-[10px] font-bold tracking-[0.25em] text-amber-300">UNDERPAID — TOP UP REQUIRED</p>

      <div className="mt-3 w-full max-w-sm rounded-xl border border-amber-400/40 bg-amber-400/5 px-4 py-3">
        <div className="grid grid-cols-3 gap-2 text-left">
          <div>
            <p className="text-[9px] font-bold tracking-widest text-white/50">OWED</p>
            <p className="mt-0.5 text-base font-bold tabular-nums">{fmt(owedUsd * 100, status.currency)}</p>
          </div>
          <div>
            <p className="text-[9px] font-bold tracking-widest text-white/50">PAID</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-amber-300">{fmt(paidUsd * 100, status.currency)}</p>
          </div>
          <div>
            <p className="text-[9px] font-bold tracking-widest text-white/50">DUE</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-amber-300">{fmt(dueUsd * 100, status.currency)}</p>
          </div>
        </div>
        {dueCrypto != null && (
          <p className="mt-2 font-mono text-[11px] text-white/70">
            Send {dueCrypto.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")} {tokenLabel} to the same address
          </p>
        )}
      </div>

      {!showQr ? (
        <button
          onClick={() => setShowQr(true)}
          className="mt-4 h-12 rounded-lg bg-amber-400 px-8 text-sm font-bold tracking-widest text-black hover:bg-amber-300"
        >
          CLICK TO PAY DIFFERENCE
        </button>
      ) : (
        <>
          {qrDataUrl && (
            <div className="mt-3 rounded-xl bg-white p-3 shadow-2xl">
              <img src={qrDataUrl} alt="Scan to pay difference" className="aspect-square w-[min(54vw,260px)]" />
            </div>
          )}
          {invoice.address && (
            <button
              type="button"
              onClick={() => { void navigator.clipboard?.writeText(invoice.address!); }}
              className="mt-2 max-w-[min(58vw,300px)] break-all font-mono text-[9px] leading-snug text-white/55 hover:text-white/80"
              title="Tap to copy"
            >
              {invoice.address}
            </button>
          )}
          <p className="mt-2 text-[10px] font-mono text-white/50">listening for top-up…</p>
        </>
      )}

      <button onClick={onCancel} className="mt-4 h-11 rounded-lg border border-white/15 px-8 text-xs font-bold tracking-widest text-white/70 hover:bg-white/5">
        CANCEL
      </button>
    </div>
  );
}


function buildReceiptPayload(
  status: InvoiceStatus,
  cfg: ReceiptConfig,
  subtotalCents: number,
  taxCents: number,
  tipCents: number,
): ReceiptPayload {
  const cur = status.currency || "USD";
  const totalCents = Math.round(status.fiat_amount * 100);
  // The terminal's printer only starts a new line when told to, so every
  // plain text line ends with "\n" and dividers are sent as text rows.
  const lines: ReceiptLine[] = [];
  const text = (t: string, extra: Partial<ReceiptLine> = {}) => lines.push({ text: `${t}\n`, ...extra });
  const dots = () => text("................................");
  if (cfg.address) text(cfg.address);
  if (cfg.tax_id) text(`Tax ID: ${cfg.tax_id}`);
  text(new Date(status.paid_at ?? Date.now()).toLocaleString());
  dots();
  dots();
  if (subtotalCents > 0 && (taxCents > 0 || tipCents > 0)) {
    lines.push({ text: "Subtotal", right: fmt(subtotalCents, cur) });
    if (taxCents > 0) lines.push({ text: "Tax", right: fmt(taxCents, cur) });
    if (tipCents > 0) lines.push({ text: "Tip", right: fmt(tipCents, cur) });
  }
  lines.push({ text: "TOTAL", right: fmt(totalCents, cur), bold: true });
  const eg = egivingInfo(status);
  const asset = (status.token_symbol || (status.chain === "txc" ? "TSD" : status.chain || "")).toUpperCase();
  if (eg) {
    lines.push({ text: `Discount (${eg.pct}%)`, right: `-${fmt(eg.discountCents, cur)}` });
    lines.push({ text: "Received", right: `${fmt(eg.receivedCents, cur)} ${asset}` });
  } else {
    lines.push({ text: "Received", right: fmt(totalCents, cur) });
  }
  lines.push({ text: "Status", right: "PAID IN FULL", bold: true });
  if (eg) text("Charity and program contributions are non-refundable.");
  dots();
  dots();
  if (status.chain) {
    const chainName = status.chain.toUpperCase();
    text(asset && asset !== chainName ? `Paid via ${asset} on ${chainName}` : `Paid via ${chainName}`);
  }
  if (status.tx_hash) text(`TxID: ${status.tx_hash}`);
  text(`Invoice #${status.id.slice(0, 8)}`);
  text("");
  text("     THANK YOU!", { bold: true, size: 40 });
  return {
    header: cfg.business_name ?? undefined,
    lines,
    footer: cfg.footer ? `${cfg.footer}\n` : undefined,
  };
}

function PaidScreen({
  status, onDone, receiptCfg, subtotalCents, taxCents, tipCents, signature, printSignature,
}: {
  status: InvoiceStatus;
  onDone: () => void;
  receiptCfg: ReceiptConfig;
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
  signature: { dataUrl: string; base64: string } | null;
  printSignature?: boolean;
}) {
  const [printerAvailable, setPrinterAvailable] = useState(false);
  const [printState, setPrintState] = useState<"idle" | "printing" | "done" | "error">("idle");
  const [printErr, setPrintErr] = useState<string | null>(null);

  // Android's hardware back button on the paid screen starts a new sale.
  useEffect(() => {
    let remove: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { Capacitor } = await import("@capacitor/core");
        if (!Capacitor.isNativePlatform()) return;
        const { App } = await import("@capacitor/app");
        const handle = await App.addListener("backButton", () => onDone());
        if (cancelled) handle.remove();
        else remove = () => handle.remove();
      } catch { /* not native */ }
    })();
    return () => { cancelled = true; remove?.(); };
  }, [onDone]);

  useEffect(() => {
    let cancelled = false;
    void NectarPrinter.isAvailable().then((ok) => { if (!cancelled) setPrinterAvailable(ok); });
    return () => { cancelled = true; };
  }, []);

  const onPrint = async () => {
    setPrintState("printing"); setPrintErr(null);
    try {
      await NectarPrinter.printReceipt(buildReceiptPayload(status, receiptCfg, subtotalCents, taxCents, tipCents));
      // The customer's signature comes off straight after the receipt.
      if (signature && printSignature) await NectarPrinter.printBitmap(await compactSignature(signature.dataUrl));
      await NectarPrinter.feed(3);
      setPrintState("done");
    } catch (e) {
      setPrintErr((e as Error).message);
      setPrintState("error");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-4 pb-10 text-center">
      <div className="my-auto flex w-full flex-col items-center">
      <div className="flex size-20 items-center justify-center rounded-full border-2 border-amber-400/40 bg-amber-400/15">
        <svg viewBox="0 0 24 24" className="size-10 text-amber-300" fill="none" stroke="currentColor" strokeWidth="3">
          <path d="M5 12l5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <p className="mt-4 text-[10px] font-bold tracking-[0.25em] text-amber-300">PAYMENT RECEIVED</p>
      <div className="mt-1 text-4xl font-black tabular-nums">{fmt(status.fiat_amount * 100, status.currency)}</div>
      {status.chain && (
        <p className="text-[10px] tracking-widest text-white/60">via {status.chain.toUpperCase()}</p>
      )}
      {(() => {
        const eg = egivingInfo(status);
        if (!eg) return null;
        return (
          <div className="mt-4 w-full max-w-sm space-y-1 rounded-md border border-amber-400/30 bg-amber-400/[0.06] p-3 text-left text-xs">
            <div className="flex justify-between"><span className="text-white/60">Sale</span><span className="tabular-nums">{fmt(status.fiat_amount * 100, status.currency)}</span></div>
            <div className="flex justify-between"><span className="text-white/60">eGiving community discount ({eg.pct}%)</span><span className="tabular-nums">−{fmt(eg.discountCents, status.currency)}</span></div>
            <div className="flex justify-between"><span className="text-white/60">Received</span><span className="tabular-nums">{fmt(eg.receivedCents, status.currency)} TSD</span></div>
            <div className="flex justify-between font-bold text-amber-300"><span>Status</span><span>PAID IN FULL</span></div>
          </div>
        );
      })()}
      {status.tx_hash && (
        <div className="mt-4 w-full max-w-sm rounded-md border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[9px] font-bold tracking-widest text-white/50">TX HASH</p>
          <p className="mt-0.5 break-all font-mono text-[10px] leading-snug text-white/80">{status.tx_hash}</p>
        </div>
      )}
      {signature && (
        <div className="mt-4 w-full max-w-sm rounded-md border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[9px] font-bold tracking-widest text-white/50">SIGNATURE</p>
          <div className="mt-1 rounded bg-white p-2">
            <img src={signature.dataUrl} alt="Customer signature" className="mx-auto h-14 w-auto max-w-full object-contain" />
          </div>
        </div>
      )}
      <div className="mt-6 flex w-full max-w-sm gap-2">
        {printerAvailable && (
          <button
            onClick={onPrint}
            disabled={printState === "printing"}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 text-xs font-bold tracking-widest text-amber-200 hover:bg-amber-400/20 disabled:opacity-50"
          >
            <Printer className="size-4" />
            {printState === "printing" ? "PRINTING…" : printState === "done" ? "PRINT AGAIN" : "PRINT RECEIPT"}
          </button>
        )}
        <button onClick={onDone} className="h-12 flex-1 rounded-lg bg-amber-500 px-3 text-sm font-bold tracking-widest text-black hover:bg-amber-400">
          NEW SALE
        </button>
      </div>
      {printErr && <p className="mt-2 text-[10px] text-red-400">{printErr}</p>}
      </div>
    </div>
  );
}

function DoneScreen({ label, onDone }: { label: string; onDone: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-4 text-center">
      <X className="size-10 text-white/40" />
      <p className="mt-3 text-[10px] font-bold tracking-[0.25em] text-white/60">{label}</p>
      <button onClick={onDone} className="mt-4 h-12 rounded-lg bg-amber-500 px-10 text-sm font-bold tracking-widest text-black hover:bg-amber-400">
        NEW SALE
      </button>
    </div>
  );
}

function SignatureScreen({ onSubmit, onSkip }: { onSubmit: (dataUrl: string) => void | Promise<void>; onSkip: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const dirtyRef = useRef(false);
  const lastRef = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = c.getBoundingClientRect();
    c.width = Math.floor(rect.width * dpr);
    c.height = Math.floor(rect.height * dpr);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = "#1a1108";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, rect.width, rect.height);
  }, []);

  function pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.preventDefault(); (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastRef.current = pointFromEvent(e);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    const last = lastRef.current;
    if (!ctx || !last) return;
    const p = pointFromEvent(e);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastRef.current = p;
    if (!dirtyRef.current) { dirtyRef.current = true; setHasInk(true); }
  }
  function up() { drawingRef.current = false; lastRef.current = null; }
  function clear() {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const rect = c.getBoundingClientRect();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, rect.width, rect.height);
    dirtyRef.current = false; setHasInk(false);
  }
  async function submit() {
    if (!canvasRef.current || !hasInk || submitting) return;
    setSubmitting(true);
    const dataUrl = canvasRef.current.toDataURL("image/png");
    await onSubmit(dataUrl);
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4 py-4 text-center">
      <div className="flex items-center gap-2 text-[10px] font-bold tracking-[0.25em] text-amber-300">
        <PenLine className="size-3.5" /> SIGN BELOW
      </div>
      <p className="mt-1 max-w-xs text-[11px] text-white/50">Customer signs to confirm receipt.</p>
      <div className="mt-4 w-full max-w-md flex-1 max-h-[50vh]">
        <canvas
          ref={canvasRef}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          className="block h-full w-full touch-none rounded-xl bg-white"
        />
      </div>
      <div className="mt-4 grid w-full max-w-md grid-cols-3 gap-2">
        <button onClick={onSkip} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/60 hover:bg-white/5">SKIP</button>
        <button onClick={clear} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/60 hover:bg-white/5">CLEAR</button>
        <button onClick={submit} disabled={!hasInk || submitting} className="h-11 rounded-lg bg-amber-500 text-xs font-bold tracking-widest text-black hover:bg-amber-400 disabled:opacity-40">
          {submitting ? "…" : "DONE"}
        </button>
      </div>
    </div>
  );
}

function EmailReceiptScreen({ onSubmit, onSkip, storeName }: { onSubmit: (email: string, marketingOptIn: boolean) => void | Promise<void>; onSkip: () => void; storeName: string }) {
  const [email, setEmail] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState("");
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function go() {
    if (!valid || submitting) return;
    setSubmitting(true);
    setSendError("");
    try { await onSubmit(email.trim().toLowerCase(), marketingOptIn); }
    catch (error) { setSendError(error instanceof Error ? error.message : "Receipt could not be sent. Please try again."); }
    finally { setSubmitting(false); }
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-6 text-center">
      <Mail className="size-8 text-amber-300" />
      <p className="mt-3 text-[10px] font-bold tracking-[0.25em] text-amber-300">EMAIL RECEIPT</p>
      <p className="mt-1 max-w-xs text-[11px] text-white/50">Optional — enter the customer's email to send them a copy.</p>

      <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="mt-5 w-full max-w-sm">
        <input
          autoFocus
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="customer@example.com"
          className="w-full rounded-lg border border-white/15 bg-white/5 px-4 py-3 text-center text-base lowercase placeholder:text-white/20 focus:border-amber-400 focus:outline-none"
        />
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-left text-sm text-foreground">
          <Checkbox aria-label={marketingConsentText(storeName)} checked={marketingOptIn} onCheckedChange={value => setMarketingOptIn(value === true)} />
          <span>{marketingConsentText(storeName)}</span>
        </label>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={onSkip} className="h-11 rounded-lg border border-white/15 text-xs font-bold tracking-widest text-white/60 hover:bg-white/5">
            SKIP
          </button>
          <button type="submit" disabled={!valid || submitting} className="h-11 rounded-lg bg-amber-500 text-xs font-bold tracking-widest text-black hover:bg-amber-400 disabled:opacity-40">
            {submitting ? "…" : "SEND"}
          </button>
        </div>
        {sendError && <p role="alert" className="mt-3 text-sm text-destructive">{sendError}</p>}
      </form>
    </div>
  );
}

