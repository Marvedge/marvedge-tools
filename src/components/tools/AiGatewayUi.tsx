"use client";

import { useEffect, useRef } from "react";
import { AlertCircle, FlaskConical, ShieldCheck } from "lucide-react";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import type { AiErrorPayload } from "@/lib/ai/types";

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

export function formatGatewayError(error: AiErrorPayload): string {
  if (error.code === "rate_limited" && error.retryAfter) {
    return `${error.message} (Retry in ${error.retryAfter}s)`;
  }
  return error.message;
}

export function isTurnstileMisconfigured(status: GatewayStatus | null): boolean {
  return Boolean(
    status && (status.botProtectionMisconfigured || (status.botProtectionRequired && !status.turnstileSiteKey)),
  );
}

export function AiStatusBanner({ status }: { status: GatewayStatus | null }) {
  if (!status) return null;

  const turnstileMisconfigured = isTurnstileMisconfigured(status);
  const statusBanner =
    status.mode === "mock" ? (
      <div className="flex items-start gap-3 rounded-2xl border border-[#7895B2]/40 bg-[#FAF7F0] p-4 text-xs text-[#1F2937]">
        <FlaskConical className="h-4 w-4 text-[#537190] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">Simulated Mock Mode{status.previewMode ? " (Preview)" : ""}: </span>
          Running through the server AI Gateway in deterministic mock mode with zero external AI charges. Validation, rate limits, and usage logging remain active.
        </div>
      </div>
    ) : !status.configured ? (
      <div className="flex items-start gap-3 rounded-2xl border border-[#7895B2]/30 bg-[#7895B2]/10 p-4 text-xs text-[#1F2937]">
        <AlertCircle className="h-4 w-4 text-[#7895B2] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">AI Gateway Setup Required: </span>
          Configure <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">OPENAI_API_KEY</code>,{" "}
          <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">LOVABLE_API_KEY</code>, or{" "}
          <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">GEMINI_API_KEY</code> in{" "}
          <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">.env.local</code>, or set{" "}
          <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">AI_MOCK_MODE=true</code> for local preview.
        </div>
      </div>
    ) : null;

  const mismatchBanner = turnstileMisconfigured ? (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
    >
      <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
      <div>
        <span className="font-bold">Human Verification Misconfigured: </span>
        Turnstile verification is required by the server, but no public site key (
        <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">
          NEXT_PUBLIC_TURNSTILE_SITE_KEY
        </code>{" "}
        or{" "}
        <code className="bg-white/80 px-1 py-0.5 rounded font-mono text-[11px]">
          TURNSTILE_SITE_KEY
        </code>
        ) is configured.
      </div>
    </div>
  ) : null;

  if (!statusBanner && !mismatchBanner) return null;

  if (statusBanner && mismatchBanner) {
    return (
      <div className="space-y-2.5">
        {statusBanner}
        {mismatchBanner}
      </div>
    );
  }

  return statusBanner ?? mismatchBanner;
}

/**
 * Renders Cloudflare Turnstile verification widget when required by gateway status.
 */
export function TurnstileWidget({
  siteKey,
  onToken,
  resetKey = 0,
  required = false,
}: {
  siteKey?: string;
  onToken: (token: string) => void;
  resetKey?: number;
  required?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !containerRef.current) return;

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current);
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        callback: (token) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(""),
        "error-callback": () => onTokenRef.current(""),
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const scriptId = "mrv-cf-turnstile-script";
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = scriptId;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", mountWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", mountWidget);
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetKey <= 0) return;
    onTokenRef.current("");
    if (widgetIdRef.current && typeof window !== "undefined" && window.turnstile?.reset) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore if Turnstile widget is not yet loaded or mounted
      }
    }
  }, [resetKey]);

  if (!siteKey) {
    if (!required) return null;
    return (
      <div
        role="alert"
        className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
      >
        <div className="flex items-center gap-1.5 font-semibold">
          <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
          <span>Human Verification Unavailable</span>
        </div>
        <p className="mt-1 text-[11px] text-amber-900">
          Turnstile verification is required by the server, but no public site key is configured.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#4A4740]">
        <ShieldCheck className="h-3.5 w-3.5 text-[#537190]" />
        <span>Human Verification</span>
      </div>
      <div ref={containerRef} />
    </div>
  );
}
