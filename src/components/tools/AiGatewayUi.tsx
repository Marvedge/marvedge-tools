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

export function AiStatusBanner({ status }: { status: GatewayStatus | null }) {
  if (!status) return null;

  if (status.mode === "mock") {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-[#7895B2]/40 bg-[#FAF7F0] p-4 text-xs text-[#1F2937]">
        <FlaskConical className="h-4 w-4 text-[#537190] shrink-0 mt-0.5" />
        <div>
          <span className="font-bold">Simulated Mock Mode{status.previewMode ? " (Preview)" : ""}: </span>
          Running through the server AI Gateway in deterministic mock mode with zero external AI charges. Validation, rate limits, and usage logging remain active.
        </div>
      </div>
    );
  }

  if (!status.configured) {
    return (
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
    );
  }

  return null;
}

/**
 * Renders Cloudflare Turnstile verification widget when required by gateway status.
 */
export function TurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey?: string;
  onToken: (token: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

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
        callback: (token) => onToken(token),
        "expired-callback": () => onToken(""),
        "error-callback": () => onToken(""),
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
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
      }
    };
  }, [siteKey, onToken]);

  if (!siteKey) return null;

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
