// Admin screens need two-step sign-in set up and completed. The server refuses
// every admin action without it; this only explains why, instead of showing a
// page full of errors, and points to where two-step is turned on.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

export function AdminSecondStepGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "ok" | "blocked">("checking");

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error } = await supabase.rpc("admin_mfa_ok");
      if (live) setState(!error && data === true ? "ok" : "blocked");
    })();
    return () => {
      live = false;
    };
  }, []);

  if (state === "checking") {
    return <div className="py-16 text-center text-sm text-muted-foreground">Loading…</div>;
  }
  if (state === "blocked") {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-border bg-card/60 p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-primary" />
        <h1 className="mt-4 text-xl font-semibold tracking-tight">Admin needs two-step sign-in</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Turn on two-step sign-in for this account, then sign out and back in with your code. Admin screens
          stay locked until then.
        </p>
        <Button asChild size="lg" className="mt-6 h-12 w-full">
          <Link to="/account">Open account security</Link>
        </Button>
      </div>
    );
  }
  return <>{children}</>;
}
