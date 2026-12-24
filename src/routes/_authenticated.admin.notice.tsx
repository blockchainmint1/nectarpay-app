import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  getPlatformNotice,
  sendPlatformNoticeNextBatch,
  sendPlatformNoticeTestToMe,
} from "@/lib/platform-notice.functions";

export const Route = createFileRoute("/_authenticated/admin/notice")({
  component: AdminNotice,
  head: () => ({ meta: [{ title: "Member notice · NectarPay Admin" }] }),
});

function AdminNotice() {
  const load = useServerFn(getPlatformNotice);
  const sendTest = useServerFn(sendPlatformNoticeTestToMe);
  const sendBatch = useServerFn(sendPlatformNoticeNextBatch);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "platform-notice"], queryFn: () => load() });
  const [testing, setTesting] = useState(false);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<{
    sent: number;
    failed: number;
    remaining: number;
  } | null>(null);

  async function test() {
    setTesting(true);
    try {
      const r = await sendTest();
      toast.success(`Test sent to ${r.to}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send the test");
    } finally {
      setTesting(false);
    }
  }

  async function sendAll() {
    setSending(true);
    let sent = 0;
    let failed = 0;
    try {
      for (;;) {
        const r = await sendBatch();
        sent += r.sent;
        failed += r.failed;
        setProgress({ sent, failed, remaining: r.remaining });
        if (r.remaining === 0) break;
        // Nothing from a whole batch went out: stop and say so rather than loop.
        if (r.sent === 0)
          throw new Error(
            `None of the last ${r.failed} emails went out. Stopped; nobody was sent a second copy. Press send again to retry them.`,
          );
      }
      toast.success(`Done: ${sent} sent${failed ? `, ${failed} could not be delivered` : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sending stopped");
    } finally {
      setSending(false);
      void qc.invalidateQueries({ queryKey: ["admin", "platform-notice"] });
    }
  }

  // While a run is in flight the counts come from its progress; otherwise from the last server count.
  const remaining = sending && progress ? progress.remaining : (q.data?.remaining ?? 0);
  const alreadySent = (q.data?.sent ?? 0) + (sending ? (progress?.sent ?? 0) : 0);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold uppercase tracking-tight">Member notice</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          The one-time email telling every member that NectarPay moved, and that they need to sign
          in again and set up two-factor authentication again. Each address gets it once, however
          many times you press send.
        </p>
      </div>

      <section className="rounded-lg border border-border bg-card/40 p-6">
        {q.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Counting members…
          </div>
        ) : q.error ? (
          <p className="text-sm text-destructive">
            {q.error instanceof Error ? q.error.message : "Could not load"}
          </p>
        ) : (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  Still to send
                </div>
                <div
                  className="mt-1 text-3xl font-bold tabular-nums"
                  data-testid="notice-remaining"
                >
                  {remaining}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  Already sent
                </div>
                <div className="mt-1 text-3xl font-bold tabular-nums" data-testid="notice-sent">
                  {alreadySent}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  Refused by their mail server
                </div>
                <div
                  className="mt-1 text-3xl font-bold tabular-nums"
                  data-testid="notice-undeliverable"
                >
                  {q.data?.undeliverable ?? 0}
                </div>
              </div>
            </div>
            {progress && (
              <p className="text-sm text-muted-foreground" data-testid="notice-progress">
                This run: {progress.sent} sent
                {progress.failed ? `, ${progress.failed} could not be delivered` : ""},{" "}
                {progress.remaining} to go.
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={test} disabled={testing || sending}>
                {testing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="mr-2 h-4 w-4" />
                )}
                Send a test to me
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button disabled={sending || remaining === 0}>
                    {sending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="mr-2 h-4 w-4" />
                    )}
                    {remaining === 0 ? "Everyone has it" : `Send to ${remaining} members`}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Email {remaining} members now?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This sends the notice below to every member who has not had it yet. It cannot
                      be recalled. Send yourself a test first if you have not read it in your inbox.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Not yet</AlertDialogCancel>
                    <AlertDialogAction onClick={() => void sendAll()}>
                      Send to {remaining} members
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        )}
      </section>

      {q.data && (
        <section className="space-y-3">
          <div className="text-sm">
            <span className="text-muted-foreground">Subject: </span>
            <span className="font-medium">{q.data.subject}</span>
            <span className="ml-4 text-muted-foreground">Replies go to: </span>
            <span className="font-medium">{q.data.replyTo}</span>
            <span className="ml-1 text-muted-foreground">(not read; the email points to the Help page)</span>
          </div>
          <iframe
            title="Email preview"
            sandbox=""
            srcDoc={q.data.html}
            className="h-[900px] w-full rounded-lg border border-border bg-white"
          />
        </section>
      )}
    </div>
  );
}
