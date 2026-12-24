import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  FileUp,
  Loader2,
  Mail,
  Pause,
  Play,
  RotateCcw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  MEMBER_EMAIL_MAX_BYTES,
  MEMBER_EMAIL_SENDER,
  checkEmailHtml,
  cleanSubject,
  percentDone,
  type BroadcastCounts,
  type BroadcastStatus,
  type EmailHtmlReport,
  type RecipientStatus,
} from "@/lib/member-email";
import {
  createMemberEmail,
  deleteMemberEmailDraft,
  exportMemberEmailRecipients,
  getMemberEmail,
  listMemberEmailRecipients,
  listMemberEmails,
  requeueInterruptedMemberEmail,
  retryFailedMemberEmail,
  sendMemberEmailBatch,
  sendMemberEmailTest,
  startMemberEmail,
} from "@/lib/member-email.functions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_authenticated/admin/emails")({
  component: AdminEmails,
  validateSearch: (s: Record<string, unknown>): { id?: string } =>
    typeof s.id === "string" && UUID.test(s.id) ? { id: s.id } : {},
  head: () => ({ meta: [{ title: "Member emails · NectarPay Admin" }] }),
});

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");

function AdminEmails() {
  const { id } = Route.useSearch();
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header>
        <div className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
          Member emails
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Send one email to every member. Drop in the HTML file, send yourself a test, then send to
          everyone and watch it go out. Each address gets each email once.
        </p>
      </header>
      {id ? <EmailDetail key={id} id={id} /> : <EmailHome />}
    </div>
  );
}

function StatusBadge({ status }: { status: BroadcastStatus }) {
  const style =
    status === "sent"
      ? "bg-emerald-500/15 text-emerald-500"
      : status === "sending"
        ? "bg-amber-500/15 text-amber-500"
        : "bg-muted text-muted-foreground";
  const label = status === "sent" ? "Sent" : status === "sending" ? "Sending" : "Not sent yet";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
}

function FileChecks({ report }: { report: EmailHtmlReport }) {
  return (
    <div className="space-y-2 text-sm" data-testid="email-checks">
      {report.errors.map((e) => (
        <div key={e} className="flex gap-2 text-destructive" data-testid="email-error">
          <X className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{e}</span>
        </div>
      ))}
      {report.warnings.map((w) => (
        <div key={w} className="flex gap-2 text-amber-500" data-testid="email-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{w}</span>
        </div>
      ))}
      {report.ok && (
        <div className="flex gap-2 text-emerald-500">
          <Check className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            The file is safe to send ({Math.max(1, Math.round(report.bytes / 1000))} KB).
            {report.linkHosts.length > 0 && <> Its links go to: {report.linkHosts.join(", ")}.</>}
          </span>
        </div>
      )}
    </div>
  );
}

function Preview({ html }: { html: string }) {
  return (
    <iframe
      title="Email preview"
      sandbox=""
      srcDoc={html}
      className="h-[720px] w-full rounded-lg border border-border bg-white"
    />
  );
}

/* ------------------------------------------------------------------ */
/* Home: drop a file, and the list of emails so far                    */
/* ------------------------------------------------------------------ */

function EmailHome() {
  const list = useServerFn(listMemberEmails);
  const create = useServerFn(createMemberEmail);
  const navigate = useNavigate({ from: Route.fullPath });
  const q = useQuery({ queryKey: ["admin", "member-emails"], queryFn: () => list() });
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<{ name: string; html: string; report: EmailHtmlReport } | null>(
    null,
  );
  const [subject, setSubject] = useState("");
  const [saving, setSaving] = useState(false);

  async function take(f: File | undefined) {
    if (!f) return;
    if (f.size > MEMBER_EMAIL_MAX_BYTES) {
      toast.error(
        `That file is ${Math.round(f.size / 1000)} KB; the limit is ${MEMBER_EMAIL_MAX_BYTES / 1000} KB.`,
      );
      return;
    }
    const html = await f.text();
    const report = checkEmailHtml(html);
    setFile({ name: f.name, html, report });
    setSubject(report.title);
  }

  async function save() {
    if (!file) return;
    setSaving(true);
    try {
      const r = await create({ data: { subject, html: file.html, fileName: file.name } });
      await navigate({ search: { id: r.id } });
    } catch (e) {
      toast.error(message(e, "Could not save the email"));
      setSaving(false);
    }
  }

  const subjectOk = cleanSubject(subject) !== null;

  return (
    <>
      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="text-sm font-semibold">New email</div>
        <div
          data-testid="email-drop"
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void take(e.dataTransfer.files[0]);
          }}
          onClick={() => input.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
            over ? "border-primary bg-primary/5" : "border-border hover:border-primary/60"
          }`}
        >
          <FileUp className="h-7 w-7 text-muted-foreground" />
          <div className="text-sm font-medium">
            {file ? file.name : "Drop the email's HTML file here, or click to choose it"}
          </div>
          <div className="text-xs text-muted-foreground">
            {file ? "Drop another file to replace it" : "One .html file, up to 500 KB"}
          </div>
          <input
            ref={input}
            data-testid="email-file-input"
            type="file"
            accept=".html,.htm,text/html"
            className="hidden"
            onChange={(e) => {
              void take(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        {file && (
          <div className="space-y-4">
            <FileChecks report={file.report} />
            <div className="space-y-1.5">
              <Label htmlFor="email-subject">Subject line</Label>
              <Input
                id="email-subject"
                data-testid="email-subject"
                value={subject}
                maxLength={200}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="What members see in their inbox"
              />
            </div>
            <div className="flex items-center gap-3">
              <Button
                data-testid="email-save"
                onClick={() => void save()}
                disabled={saving || !file.report.ok || !subjectOk}
              >
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Check className="mr-2 h-4 w-4" />
                )}
                Save and continue
              </Button>
              <span className="text-xs text-muted-foreground">
                Nothing is sent yet. Next you can send yourself a test.
              </span>
            </div>
            {file.report.ok && <Preview html={file.html} />}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="text-sm font-semibold">Emails so far</div>
        {q.isLoading && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
        {q.error && (
          <p className="text-sm text-destructive">{message(q.error, "Could not load the list")}</p>
        )}
        {q.data && q.data.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No emails yet. Drop a file above to start.
          </p>
        )}
        {q.data && q.data.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">Subject</th>
                  <th className="px-4 py-2">State</th>
                  <th className="px-4 py-2">When</th>
                  <th className="px-4 py-2 text-right">Sent</th>
                  <th className="px-4 py-2 text-right">Failed</th>
                  <th className="px-4 py-2 text-right">Of</th>
                </tr>
              </thead>
              <tbody>
                {q.data.map((b) => (
                  <tr
                    key={b.id}
                    className="border-t border-border hover:bg-muted/30"
                    data-testid="email-history-row"
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        to="/admin/emails"
                        search={{ id: b.id }}
                        className="font-medium hover:underline"
                      >
                        {b.subject}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={b.status} />
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {when(b.finished_at ?? b.started_at ?? b.created_at)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.counts.sent}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.counts.failed}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.counts.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* One email: test, send, watch, and the list of who got it            */
/* ------------------------------------------------------------------ */

type FeedRow = { email: string; status: "sent" | "failed" | "waiting"; note: string | null };

function Counter({ label, value, testid }: { label: string; value: number; testid: string }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 text-3xl font-semibold tabular-nums" data-testid={testid}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}

function EmailDetail({ id }: { id: string }) {
  const load = useServerFn(getMemberEmail);
  const testFn = useServerFn(sendMemberEmailTest);
  const startFn = useServerFn(startMemberEmail);
  const batchFn = useServerFn(sendMemberEmailBatch);
  const deleteFn = useServerFn(deleteMemberEmailDraft);
  const requeueFn = useServerFn(requeueInterruptedMemberEmail);
  const retryFn = useServerFn(retryFailedMemberEmail);
  const qc = useQueryClient();
  const navigate = useNavigate({ from: Route.fullPath });
  const [running, setRunning] = useState(false);
  const q = useQuery({
    queryKey: ["admin", "member-email", id],
    queryFn: () => load({ data: { id } }),
    // someone else is sending this email from another window: keep the numbers current
    refetchInterval: (query) => {
      const d = query.state.data;
      return !running && d && d.status === "sending" && d.counts.sending > d.interrupted
        ? 3000
        : false;
    },
  });

  const [testing, setTesting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [code, setCode] = useState("");
  const [starting, setStarting] = useState(false);
  const [live, setLive] = useState<BroadcastCounts | null>(null);
  const [feed, setFeed] = useState<FeedRow[]>([]);
  const [paused, setPaused] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin", "member-email", id] }),
      qc.invalidateQueries({ queryKey: ["admin", "member-email-recipients", id] }),
      qc.invalidateQueries({ queryKey: ["admin", "member-emails"] }),
    ]);
  };

  async function run() {
    setRunning(true);
    setPaused(null);
    stop.current = false;
    try {
      for (;;) {
        if (stop.current) break;
        const r = await batchFn({ data: { id } });
        setLive(r.counts);
        if (r.results.length) setFeed((f) => [...r.results.slice().reverse(), ...f].slice(0, 400));
        if (r.paused) {
          setPaused(r.paused);
          break;
        }
        if (r.done || r.results.length === 0) break;
      }
    } catch (e) {
      setPaused(message(e, "Sending stopped. Nobody was skipped: press Continue sending."));
    } finally {
      await refresh();
      // from here on show what the server holds, which includes anything sent from another window
      setLive(null);
      setRunning(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    try {
      const r = await testFn({ data: { id } });
      toast.success(`Test sent to ${r.to}`);
    } catch (e) {
      toast.error(message(e, "Could not send the test"));
    } finally {
      setTesting(false);
    }
  }

  async function confirmSend() {
    setStarting(true);
    try {
      // A new authenticator code, checked before anything is sent.
      const { data: factors, error: factorErr } = await supabase.auth.mfa.listFactors();
      const factor = factors?.totp?.find((f) => f.status === "verified");
      if (factorErr || !factor)
        throw new Error("Two-step sign-in is not set up on this admin account.");
      const { error: codeErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code,
      });
      if (codeErr) throw new Error("That code was not accepted. Wait for a new one and try again.");
      await startFn({ data: { id } });
      setConfirming(false);
      setCode("");
      await refresh();
      void run();
    } catch (e) {
      toast.error(message(e, "Could not start sending"));
    } finally {
      setStarting(false);
    }
  }

  async function act(fn: () => Promise<{ requeued: number }>, done: (n: number) => string) {
    try {
      const r = await fn();
      toast.success(done(r.requeued));
      await refresh();
    } catch (e) {
      toast.error(message(e, "That did not work"));
    }
  }

  async function remove() {
    try {
      await deleteFn({ data: { id } });
      await qc.invalidateQueries({ queryKey: ["admin", "member-emails"] });
      await navigate({ search: {} });
    } catch (e) {
      toast.error(message(e, "Could not delete the email"));
    }
  }

  if (q.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;
  if (q.error || !q.data) {
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="text-sm text-destructive">{message(q.error, "Could not load this email")}</p>
      </div>
    );
  }

  const email = q.data;
  const counts = live ?? email.counts;
  const draft = email.status === "draft";
  const unfinished = counts.queued > 0;
  const elsewhere = Math.max(0, counts.sending - email.interrupted);
  const pct = percentDone(counts);

  return (
    <div className="space-y-6">
      <BackLink />
      <section className="space-y-5 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-lg font-semibold" data-testid="email-title">
              {email.subject}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <StatusBadge status={running ? "sending" : email.status} />
              {email.file_name && <span>{email.file_name}</span>}
              <span>From and replies: {MEMBER_EMAIL_SENDER} (not read)</span>
              {email.started_at && <span>Started {when(email.started_at)}</span>}
              {email.finished_at && <span>Finished {when(email.finished_at)}</span>}
            </div>
          </div>
        </div>

        {draft ? (
          <div className="space-y-4">
            <Counter label="Will go to" value={email.audience} testid="email-audience" />
            <p className="text-xs text-muted-foreground">
              Members with a confirmed email address and an open account. Wallet-only sign-ins,
              closed accounts and people who opted out are left out.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                data-testid="email-send-test"
                onClick={() => void sendTest()}
                disabled={testing}
              >
                {testing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="mr-2 h-4 w-4" />
                )}
                Send a test to me
              </Button>
              <Button
                data-testid="email-send-all"
                onClick={() => setConfirming(true)}
                disabled={email.audience === 0 || !email.report.ok}
              >
                <Send className="mr-2 h-4 w-4" />
                Send to {email.audience.toLocaleString()} members
              </Button>
              <Button
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void remove()}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Counter label="Sent" value={counts.sent} testid="count-sent" />
              <Counter label="Failed" value={counts.failed} testid="count-failed" />
              <Counter
                label="Waiting"
                value={counts.queued + counts.sending}
                testid="count-waiting"
              />
              <Counter label="Of" value={counts.total} testid="count-total" />
            </div>
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="mt-1.5 text-xs text-muted-foreground" data-testid="email-progress">
                {running
                  ? `Sending… ${pct}%`
                  : unfinished
                    ? `Stopped at ${pct}%. ${counts.queued.toLocaleString()} still waiting.`
                    : elsewhere > 0
                      ? `${elsewhere.toLocaleString()} being sent from another window…`
                      : email.interrupted > 0
                        ? `Not finished: ${email.interrupted.toLocaleString()} cut off mid-send. ${counts.sent.toLocaleString()} sent so far.`
                        : `Finished. ${counts.sent.toLocaleString()} sent${counts.failed ? `, ${counts.failed.toLocaleString()} could not be delivered` : ""}.`}
              </div>
            </div>
            {paused && (
              <div
                className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-500"
                data-testid="email-paused"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{paused}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {running ? (
                <Button
                  variant="outline"
                  data-testid="email-pause"
                  onClick={() => (stop.current = true)}
                >
                  <Pause className="mr-2 h-4 w-4" />
                  Pause
                </Button>
              ) : (
                unfinished && (
                  <Button data-testid="email-continue" onClick={() => void run()}>
                    <Play className="mr-2 h-4 w-4" />
                    Continue sending
                  </Button>
                )
              )}
              {!running && email.interrupted > 0 && (
                <Button
                  variant="outline"
                  data-testid="email-requeue"
                  onClick={() =>
                    void act(
                      () => requeueFn({ data: { id } }),
                      (n) => `${n} put back in the queue. Press Continue sending.`,
                    )
                  }
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Queue {email.interrupted} interrupted again
                </Button>
              )}
              {!running && counts.failed > 0 && (
                <Button
                  variant="outline"
                  data-testid="email-retry-failed"
                  onClick={() =>
                    void act(
                      () => retryFn({ data: { id } }),
                      (n) =>
                        n
                          ? `${n} queued for another try. Press Continue sending.`
                          : "Those addresses opted out, so they stay as they are.",
                    )
                  }
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Try failed again
                </Button>
              )}
            </div>
            {!running && email.interrupted > 0 && (
              <p className="text-xs text-muted-foreground">
                {email.interrupted} address{email.interrupted === 1 ? " was" : "es were"} cut off
                mid-send. They may already have the email; queueing them again could send a second
                copy.
              </p>
            )}
          </div>
        )}
      </section>

      {feed.length > 0 && (
        <section className="space-y-2">
          <div className="text-sm font-semibold">Going out now</div>
          <div
            className="max-h-64 overflow-y-auto rounded-xl border border-border bg-card font-mono text-xs"
            data-testid="email-feed"
          >
            {feed.map((r, i) => (
              <div
                key={`${r.email}-${i}`}
                className="flex items-center gap-2 border-b border-border/50 px-3 py-1.5 last:border-0"
                data-testid="feed-row"
              >
                {r.status === "sent" ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : r.status === "failed" ? (
                  <X className="h-3.5 w-3.5 shrink-0 text-destructive" />
                ) : (
                  <Pause className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                )}
                <span className="truncate">{r.email}</span>
                {r.note && <span className="ml-auto shrink-0 text-muted-foreground">{r.note}</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      {!draft && <Recipients id={id} busy={running} />}

      <section className="space-y-3">
        <div className="text-sm font-semibold">The email</div>
        {draft && <FileChecks report={email.report} />}
        <Preview html={email.html} />
      </section>

      <AlertDialog open={confirming} onOpenChange={(o) => !starting && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Email {email.audience.toLocaleString()} members now?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This sends “{email.subject}” to every member. It cannot be recalled. Send yourself a
              test first if you have not read it in your own inbox.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="email-code">Confirm with your authenticator code</Label>
            <Input
              id="email-code"
              data-testid="email-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              className="font-mono tracking-[0.4em]"
            />
            <p className="text-xs text-muted-foreground">
              Enter a new 6-digit code from your authenticator app. Nothing is sent until it is
              accepted.
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={starting}>Not yet</AlertDialogCancel>
            <Button
              data-testid="email-confirm-send"
              onClick={() => void confirmSend()}
              disabled={starting || code.length !== 6}
            >
              {starting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Send to {email.audience.toLocaleString()} members
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/admin/emails"
      search={{}}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-4 w-4" />
      All emails
    </Link>
  );
}

const FILTERS: Array<{ key: RecipientStatus | null; label: string }> = [
  { key: null, label: "Everyone" },
  { key: "sent", label: "Sent" },
  { key: "failed", label: "Failed" },
  { key: "queued", label: "Waiting" },
];

function Recipients({ id, busy }: { id: string; busy: boolean }) {
  const list = useServerFn(listMemberEmailRecipients);
  const exportFn = useServerFn(exportMemberEmailRecipients);
  const [status, setStatus] = useState<RecipientStatus | null>(null);
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setTerm(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const q = useQuery({
    queryKey: ["admin", "member-email-recipients", id, status, term, page],
    queryFn: () => list({ data: { id, status, search: term, page } }),
    refetchInterval: busy ? 2000 : false,
    placeholderData: (prev) => prev,
  });

  async function download() {
    setExporting(true);
    try {
      const r = await exportFn({ data: { id } });
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `member-email-${id.slice(0, 8)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(message(e, "Could not build the list"));
    } finally {
      setExporting(false);
    }
  }

  const total = q.data?.total ?? 0;
  const pageSize = q.data?.pageSize ?? 100;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm font-semibold">Who it went to</div>
        <Button
          variant="outline"
          size="sm"
          data-testid="email-download"
          onClick={() => void download()}
          disabled={exporting}
        >
          {exporting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Download className="mr-2 h-4 w-4" />
          )}
          Download the list
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.label}
            type="button"
            data-testid={`filter-${f.key ?? "all"}`}
            onClick={() => {
              setStatus(f.key);
              setPage(0);
            }}
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              status === f.key
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {f.label}
          </button>
        ))}
        <Input
          data-testid="recipient-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find an address"
          className="ml-auto h-8 w-56"
        />
      </div>
      <div className="overflow-hidden rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-2">Address</th>
              <th className="px-4 py-2">Result</th>
              <th className="px-4 py-2">When</th>
              <th className="px-4 py-2">Note</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.rows ?? []).map((r) => (
              <tr key={r.email} className="border-t border-border" data-testid="recipient-row">
                <td className="px-4 py-2 font-mono text-xs">{r.email}</td>
                <td className="px-4 py-2">
                  {r.status === "sent" ? (
                    <span className="text-emerald-500">Sent</span>
                  ) : r.status === "failed" ? (
                    <span className="text-destructive">Failed</span>
                  ) : r.status === "sending" ? (
                    <span className="text-amber-500">Sending</span>
                  ) : (
                    <span className="text-muted-foreground">Waiting</span>
                  )}
                </td>
                <td className="px-4 py-2 text-muted-foreground">{when(r.sent_at)}</td>
                <td className="px-4 py-2 text-muted-foreground">
                  {r.status === "sent" ? "" : (r.error ?? "")}
                </td>
              </tr>
            ))}
            {q.data && q.data.rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                  Nobody matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span data-testid="recipient-total">
          {total.toLocaleString()} address{total === 1 ? "" : "es"}
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page + 1} of {pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
