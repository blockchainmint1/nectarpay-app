import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { getTurnstileSiteKey } from "@/lib/turnstile.functions";

type TurnstileApi = {
  ready: (callback: () => void) => void;
  render: (container: HTMLElement, options: {
    sitekey: string;
    theme: "auto";
    size: "flexible";
    callback: (token: string) => void;
    "expired-callback": () => void;
    "error-callback": () => void;
  }) => string;
  remove: (id: string) => void;
};

export function TurnstileCheck({ onToken }: { onToken: (token: string) => void }) {
  const getKey = useServerFn(getTurnstileSiteKey);
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  callback.current = onToken;

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | undefined;
    let api: TurnstileApi | undefined;
    let script: HTMLScriptElement | undefined;
    const invalidate = () => callback.current("");
    invalidate();
    setError("");
    const fail = () => {
      if (cancelled) return;
      invalidate();
      setError("Robot check could not load. Retry, or use another sign-in method.");
    };
    const loadTimeout = window.setTimeout(fail, 10_000);
    const render = (siteKey: string) => {
      api = (window as Window & { turnstile?: TurnstileApi }).turnstile;
      if (!api) { fail(); return; }
      api.ready(() => {
        if (cancelled || !container.current || !api) return;
        try {
          widgetId = api.render(container.current, {
            sitekey: siteKey, theme: "auto", size: "flexible",
            callback: token => { if (!cancelled) callback.current(token); },
            "expired-callback": () => { if (!cancelled) invalidate(); },
            "error-callback": fail,
          });
          window.clearTimeout(loadTimeout);
        } catch { fail(); }
      });
    };
    let loaded: (() => void) | undefined;
    void getKey().then(({ siteKey }) => {
      if (cancelled) return;
      if ((window as Window & { turnstile?: TurnstileApi }).turnstile) { render(siteKey); return; }
      script = document.querySelector<HTMLScriptElement>('script[data-nectar-turnstile]') ?? undefined;
      const isNew = !script;
      if (!script) {
        script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.dataset["nectarTurnstile"] = "true";
      }
      loaded = () => render(siteKey);
      script.addEventListener("load", loaded);
      script.addEventListener("error", fail);
      if (isNew) document.head.appendChild(script);
    }).catch(fail);
    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
      if (script && loaded) script.removeEventListener("load", loaded);
      script?.removeEventListener("error", fail);
      if (widgetId && api) api.remove(widgetId);
      invalidate();
      // Failed loads must be replaceable on retry; successful script stays shared.
      if (script && !(window as Window & { turnstile?: TurnstileApi }).turnstile) script.remove();
    };
  }, [getKey, attempt]);

  return (
    <div className="space-y-2">
      <div ref={container} role="group" aria-label="Robot check" className="min-h-16 w-full" />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {error && <button type="button" className="text-xs text-primary underline" onClick={() => setAttempt(value => value + 1)}>Retry robot check</button>}
    </div>
  );
}
