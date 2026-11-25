import { z } from "zod";

export const TXID_RE = /^(?:0x)?[0-9a-f]{64}$/i;

export const PaymentProgressRequest = z
  .object({
    request_id: z.string().uuid(),
    invoice_id: z.string().uuid(),
    event: z.enum(["paying", "payment_submitted"]),
    txid: z.string().regex(TXID_RE, "Supply a 64-character hex transaction ID.").optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.event === "payment_submitted" && !val.txid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["txid"], message: "txid is required when event is payment_submitted." });
    }
  })
  .transform((val) => ({
    ...val,
    txid: val.txid ? val.txid.toLowerCase() : undefined,
  }));

export type PaymentProgressInput = z.infer<typeof PaymentProgressRequest>;
export type WalletProgressEvent = "paying" | "payment_submitted";

export type WalletProgressInfo = {
  event: WalletProgressEvent | null;
  eventAt: string | null;
  partnerName: string | null;
  txid: string | null;
  submittedAt: string | null;
};

export const SETTLED_STATUSES = new Set(["confirmed", "overpaid"]);
export const CLOSED_STATUSES = new Set(["expired", "cancelled", "failed"]);
export const SLOW_VERIFY_MS = 30_000;

// Playful waiting copy. Pools are long on purpose: a sale that takes a while
// should never show the same line twice in a row (see rotateLines).
export const PAYING_LINES = [
  "The QR was scanned — waiting for the shopper to tap Send.",
  "Hold tight, the wallet is getting the payment ready.",
  "Somewhere, a thumb is hovering over a very important button.",
  "This is the part where everybody pretends to be calm.",
  "Money is being money. It's a whole thing.",
  "Almost. Definitely almost. Probably almost.",
  "The wallet is warming up its engines. Beep boop.",
  "One quick thumb press and the internet gets richer.",
  "No pressure, but the register is watching.",
  "Somebody is about to make a purchase decision and a life choice.",
  "Counting the pennies — the crypto pennies.",
  "The good kind of waiting: the kind where money is on its way.",
  "Hold still, we're catching up with the blockchain.",
  "Two seconds, maybe three, possibly four if the network is being dramatic.",
  "The wallet is typing... the wallet is sending...",
  "Nothing to see here, just a tiny piece of the internet changing hands.",
  "Deep breath. The payment sheet is open.",
  "Hang in there — the hard part (deciding) is already over.",
  "The scanner did its job. Now it's your thumb's turn.",
  "This is the crypto equivalent of a nod across the bar.",
  "Patience. Even light takes a moment to get here.",
  "We're one tap from a happy receipt.",
];

export const SUBMITTED_LINES = [
  "The payment is off like a rocket — we're just checking the paperwork.",
  "Sent! Now we wait for the network to admit it.",
  "Money in flight. Nobody panic, money is in flight.",
  "The blockchain is nodding slowly. It's considering it.",
  "We've got the receipt and the network is doing its thing.",
  "It's on the way. It's definitely on the way. We can see it.",
  "This is the part where we look very professional and wait.",
  "Freshly sent. Almost confirmed. Definitely delicious.",
  "The network is reading it right now, like a slow text message.",
  "Somewhere a validator is picking up the phone.",
  "It landed on chain. Now it's just a formality.",
  "Hold the door — the money's coming through.",
  "We're not saying it's magic, but it does arrive.",
  "One moment, the internet is double-checking our math.",
  "The payment is in the pipeline and the pipeline is busy.",
  "So close you could almost spend it.",
  "It's confirmed-ish, which is our favorite kind of almost.",
  "The transfer is out there, and we are absolutely watching it.",
  "Nothing to do but grin and wait for the green light.",
  "It's on the network now, which is a nice way of saying almost.",
];

export const SLOW_LINES = [
  "The network is taking its sweet time. The money is still on the bus.",
  "Still here, still checking, still not charging you twice.",
  "This is a patience test and the blockchain is winning.",
  "Nothing's lost — the network is just thinking it over.",
  "We've got the reference number and we're not going anywhere.",
  "The payment is on the chain. The chain is being a chain about it.",
  "Give it a beat. Worst case, we'll tell you honestly.",
  "This one's stretching. We're still watching the same transaction.",
  "Slow network, honest money. We'd rather be sure than fast.",
  "Your money hasn't wandered off — we're still on the line with the network.",
  "It's the digital equivalent of waiting for the elevator to arrive.",
  "We'll say Paid the instant it's true, not a second sooner.",
  "Hang in there — the network is catching up on its messages.",
  "Still checking every few seconds, like any good merchant.",
  "The transfer is real, the confirmation is just shy.",
  "Sit tight. Do not send it again — one is plenty.",
  "We've seen it, we're proving it, and we'll tell you when.",
  "The network is buffering. Old timey, we know.",
  "Every second we wait, we're still looking at the same real payment.",
  "Almost. And we only say Paid when it's actually paid.",
];

export const DETECTED_LINES = [
  "We see it! The network just has to agree with us.",
  "The money showed up early. The paperwork is next.",
  "Found it on chain. This is the good news part.",
  "It's in the mempool's hands now, and it likes it there.",
  "Transaction located. Now we count to the required number.",
  "The network is stamping it approved, one block at a time.",
  "It's on the chain — now it's just a matter of blocks.",
  "We've got eyes on it. It's behaving.",
  "The blockchain has it. We're just making it official.",
  "Here comes the confirmation train.",
  "It landed. Now we make it stick.",
  "Almost paid — the network is doing laps.",
  "We spotted it the second it hit the chain.",
  "The hard part is done: the money is actually there.",
  "Counting confirmations like popcorn.",
  "One more block and this gets a green light.",
  "It's on its way in, and it's already halfway.",
  "The network is nodding along. Just a few more nods.",
  "Locked and loading — confirmations incoming.",
  "This is the part where it gets real.",
];

/** Rotate a copy of `lines` so it starts at `offset`, wrapping around. */
export function rotateLines(lines: readonly string[], offset: number): string[] {
  if (lines.length === 0) return [];
  const start = ((Math.trunc(offset) || 0) % lines.length + lines.length) % lines.length;
  return [...lines.slice(start), ...lines.slice(0, start)];
}

export function computeProgressUpdate(
  current: {
    status: string;
    walletEvent: string | null;
    walletTxid: string | null;
    walletSubmittedAt: string | null;
    hasOnChainTx: boolean;
  },
  incoming: { event: WalletProgressEvent; txid?: string },
  partnerName: string,
  nowIso: string,
): {
  accepted: boolean;
  apply: boolean;
  httpStatus: number;
  publicStatus: string;
  alreadySettled?: boolean;
  reason?: string;
  patch?: {
    wallet_event: WalletProgressEvent;
    wallet_event_at: string;
    wallet_partner_name: string;
    wallet_txid?: string | null;
    wallet_submitted_at?: string | null;
  };
} {
  if (SETTLED_STATUSES.has(current.status)) {
    return { accepted: true, apply: false, httpStatus: 200, publicStatus: current.status, alreadySettled: true };
  }
  if (CLOSED_STATUSES.has(current.status)) {
    return { accepted: false, apply: false, httpStatus: 409, publicStatus: current.status, reason: `Invoice is already ${current.status}.` };
  }
  if (current.walletEvent === "payment_submitted" && incoming.event === "paying") {
    return { accepted: true, apply: false, httpStatus: 200, publicStatus: "verifying" };
  }
  if (incoming.event === "payment_submitted") {
    const keepExistingTx = current.hasOnChainTx && !!current.walletTxid;
    return {
      accepted: true,
      apply: true,
      httpStatus: 200,
      publicStatus: "verifying",
      patch: {
        wallet_event: "payment_submitted",
        wallet_event_at: nowIso,
        wallet_partner_name: partnerName,
        wallet_txid: keepExistingTx ? current.walletTxid : (incoming.txid ?? current.walletTxid ?? null),
        wallet_submitted_at: current.walletSubmittedAt ?? nowIso,
      },
    };
  }
  return {
    accepted: true,
    apply: true,
    httpStatus: 200,
    publicStatus: "paying",
    patch: {
      wallet_event: "paying",
      wallet_event_at: nowIso,
      wallet_partner_name: partnerName,
    },
  };
}

export type ProgressView = {
  active: boolean;
  stage: "paying" | "submitted" | "slow" | "detected";
  headline: string;
  subheadline: string;
  lines: string[];
  txid: string | null;
  partnerName: string | null;
  slow: boolean;
};

export function buildProgressView(opts: {
  invoiceStatus: string;
  walletProgress?: WalletProgressInfo | null;
  onChainTxHash?: string | null;
  nowMs?: number;
}): ProgressView {
  const { invoiceStatus, walletProgress, onChainTxHash, nowMs = Date.now() } = opts;
  const partner = walletProgress?.partnerName?.trim() || null;
  const walletLabel = partner || "the wallet";
  const txid = onChainTxHash || walletProgress?.txid || null;

  if (invoiceStatus === "detected") {
    return {
      active: true,
      stage: "detected",
      headline: "Seen on chain — confirming…",
      subheadline: "Transaction spotted on the network. Locking it in now.",
      lines: [
        "Spotted on the blockchain! Just waiting for it to lock in.",
        "Almost there — the network is confirming the transfer now.",
        "It's so much faster with the other guys, but that's a small price to pay for cheap transactions!",
        ...DETECTED_LINES,
      ],
      txid,
      partnerName: partner,
      slow: false,
    };
  }

  if (invoiceStatus !== "pending" || !walletProgress?.event) {
    return { active: false, stage: "paying", headline: "", subheadline: "", lines: [], txid: null, partnerName: partner, slow: false };
  }

  if (walletProgress.event === "payment_submitted") {
    const submittedMs = walletProgress.submittedAt ? new Date(walletProgress.submittedAt).getTime() : NaN;
    const elapsed = Number.isFinite(submittedMs) ? Math.max(0, nowMs - submittedMs) : 0;
    const slow = elapsed >= SLOW_VERIFY_MS;
    return {
      active: true,
      stage: slow ? "slow" : "submitted",
      headline: slow ? "Still verifying this payment" : "Payment submitted",
      subheadline: slow ? "Waiting for the network to catch up — no need to pay again." : "Verifying on chain…",
      lines: slow
        ? [
            "Still verifying this payment on the network — hang tight, no need to pay again.",
            "It's so much faster with the other guys, but that's a small price to pay for cheap transactions!",
            "We have the transaction reference and keep checking automatically.",
            ...SLOW_LINES,
          ]
        : [
            "Oh boy, they just sent it — money is coming!",
            `${partner ? `${partner} broadcast the payment` : "Payment broadcast received"} — checking the network now.`,
            "It's so much faster with the other guys, but that's a small price to pay for cheap transactions!",
            ...SUBMITTED_LINES,
          ],
      txid,
      partnerName: partner,
      slow,
    };
  }

  return {
    active: true,
    stage: "paying",
    headline: partner ? `${partner} is paying` : "Wallet connected",
    subheadline: "Waiting for the shopper to hit Send…",
    lines: [
      `I'm told that ${walletLabel} is paying right now!`,
      ...PAYING_LINES,
    ],
    txid: null,
    partnerName: partner,
    slow: false,
  };
}