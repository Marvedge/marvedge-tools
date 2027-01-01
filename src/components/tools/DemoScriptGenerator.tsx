"use client";

import { Fragment, useEffect, useState } from "react";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { checkAiStatus, runDemoScriptTool } from "@/lib/ai.functions";
import type { GatewayStatus } from "@/lib/ai/gateway.server";
import { AiStatusBanner, TurnstileWidget, formatGatewayError, isTurnstileMisconfigured } from "./AiGatewayUi";
import {
  DEMO_SCRIPT_LIMITS,
  demoScriptInputSchema,
  formatDemoScriptAsMarkdown,
  formatDemoScriptAsText,
  sanitizeExportFilename,
  type DemoScriptInput,
  type ParsedDemoScript,
} from "@/lib/ai/demo-script";
import { Btn, CopyBtn, DownloadBtn, ErrorNote, Field, Panel, download, inputCls } from "./ui";

const INITIAL_FORM: DemoScriptInput = {
  productName: "",
  productDescription: "",
  targetAudience: "",
  problemSolved: "",
  keyFeatures: "",
  uniqueSellingPoints: "",
  supportingEvidence: "",
  callToAction: "",
  additionalInstructions: "",
};

export const SAMPLE_DEMO_PRODUCT: DemoScriptInput = {
  productName: "PulseDesk",
  productDescription:
    "A lightweight customer inbox and release-notes workspace built for small SaaS teams.",
  targetAudience: "Founders and support leads at 5–25 person SaaS companies",
  problemSolved:
    "Customer bug reports get lost across email, Slack, and spreadsheets, so teams miss follow-ups when fixes ship.",
  keyFeatures:
    "1. Shared triage inbox that links threads to release items.\n2. One-click changelog drafts from resolved tickets.\n3. Automatic notify-when-shipped replies.",
  uniqueSellingPoints:
    "Setup takes under five minutes with no complex ticketing rules or per-seat bloat.",
  supportingEvidence:
    "In our walkthrough workspace, a three-person team links a customer bug report to a shipped fix in two clicks.",
  callToAction: "Start your free 14-day workspace trial at pulsedesk.example.",
  additionalInstructions: "Keep the tone warm, crisp, and ready for a 2-minute live screen share.",
};

const ACT_CARDS: Array<{ key: keyof ParsedDemoScript; badge: string; title: string; subtitle: string }> = [
  {
    key: "act1",
    badge: "Act 1",
    title: "Hook",
    subtitle: "Introduce the problem, capture attention, and build curiosity.",
  },
  {
    key: "act2",
    badge: "Act 2",
    title: "Product Walkthrough",
    subtitle: "Demonstrate key features, practical benefits, and transitions.",
  },
  {
    key: "act3",
    badge: "Act 3",
    title: "Call to Action",
    subtitle: "Summarize core value and close with a clear next step.",
  },
];

function renderInlineMarkdown(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#000000]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderFormattedAct(text: string) {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line, idx) => {
      if (idx === 0 && /^\s*#{1,4}\s*Act\s*[123]\b/i.test(line)) {
        return false;
      }
      return true;
    });

  return (
    <div className="space-y-2 text-sm leading-relaxed text-[#1A1A1A]">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" aria-hidden="true" />;
        const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
        if (headingMatch?.[1]) {
          return (
            <h5 key={idx} className="pt-1 text-sm font-semibold text-[#000000]">
              {renderInlineMarkdown(headingMatch[1])}
            </h5>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

function CharCount({ current, max }: { current: number; max: number }) {
  return (
    <span className="mt-1 block text-right font-mono text-[10px] text-[#78716C]">
      {current} / {max.toLocaleString()}
    </span>
  );
}

export function DemoScriptGenerator() {
  const [form, setForm] = useState<DemoScriptInput>(INITIAL_FORM);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [script, setScript] = useState<ParsedDemoScript | null>(null);
  const [generatedProductName, setGeneratedProductName] = useState("");
  const [aiStatus, setAiStatus] = useState<GatewayStatus | null>(null);
  const [botToken, setBotToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  useEffect(() => {
    checkAiStatus()
      .then(setAiStatus)
      .catch(() => setAiStatus(null));
  }, []);

  const updateField = (field: keyof DemoScriptInput, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const runGenerate = async () => {
    setErr(null);
    if (isTurnstileMisconfigured(aiStatus)) {
      setErr("Bot verification is required by the server, but no public Turnstile site key is configured.");
      return;
    }
    const parsed = demoScriptInputSchema.safeParse(form);
    if (!parsed.success) {
      setErr(parsed.error.issues[0]?.message || "Please check your product details.");
      return;
    }

    setBusy(true);
    try {
      const res = await runDemoScriptTool({
        data: {
          ...parsed.data,
          ...(botToken ? { botToken } : {}),
        },
      });
      if (!res.ok) {
        setErr(formatGatewayError(res.error));
        return;
      }
      setScript({ act1: res.data.act1, act2: res.data.act2, act3: res.data.act3 });
      setGeneratedProductName(parsed.data.productName);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to generate demo script. Please try again.");
    } finally {
      if (aiStatus?.botProtectionRequired) {
        setBotToken("");
        setTurnstileResetKey((k) => k + 1);
      }
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGenerate();
  };

  const handleExportTxt = () => {
    if (!script) return;
    const text = formatDemoScriptAsText(script, generatedProductName);
    download(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      `${sanitizeExportFilename(generatedProductName)}.txt`,
    );
  };

  const handleExportMd = () => {
    if (!script) return;
    const md = formatDemoScriptAsMarkdown(script, generatedProductName);
    download(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
      `${sanitizeExportFilename(generatedProductName)}.md`,
    );
  };

  const fullScriptText = script ? formatDemoScriptAsText(script, generatedProductName) : "";

  return (
    <Panel>
      <AiStatusBanner status={aiStatus} />

      <form onSubmit={handleSubmit} className="grid gap-5" noValidate>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#4A4740]">
            Fields marked <span className="font-semibold text-[#000000]">*</span> are required.
            Only details you provide will be used—nothing is fabricated.
          </p>
          <button
            type="button"
            onClick={() => {
              setForm(SAMPLE_DEMO_PRODUCT);
              setErr(null);
            }}
            className="cursor-pointer rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#000000] transition-colors hover:bg-[#E8DFCA]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
          >
            Load Sample Product
          </button>
        </div>

        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <Field label="Product name *">
              <input
                type="text"
                required
                maxLength={DEMO_SCRIPT_LIMITS.productNameMax}
                value={form.productName}
                onChange={(e) => updateField("productName", e.target.value)}
                placeholder="e.g. PulseDesk"
                className={inputCls}
              />
            </Field>
            <CharCount current={form.productName.length} max={DEMO_SCRIPT_LIMITS.productNameMax} />
          </div>

          <div className="min-w-0">
            <Field label="Target audience">
              <input
                type="text"
                maxLength={DEMO_SCRIPT_LIMITS.targetAudienceMax}
                value={form.targetAudience ?? ""}
                onChange={(e) => updateField("targetAudience", e.target.value)}
                placeholder="e.g. Support leads at growing SaaS teams"
                className={inputCls}
              />
            </Field>
            <CharCount
              current={(form.targetAudience ?? "").length}
              max={DEMO_SCRIPT_LIMITS.targetAudienceMax}
            />
          </div>
        </div>

        <div className="min-w-0">
          <Field label="Product description">
            <textarea
              rows={3}
              maxLength={DEMO_SCRIPT_LIMITS.productDescriptionMax}
              value={form.productDescription ?? ""}
              onChange={(e) => updateField("productDescription", e.target.value)}
              placeholder="What is the product and what does it do in plain language?"
              className={`${inputCls} min-h-[84px] resize-y`}
            />
          </Field>
          <CharCount
            current={(form.productDescription ?? "").length}
            max={DEMO_SCRIPT_LIMITS.productDescriptionMax}
          />
        </div>

        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <Field label="Problem the product solves">
              <textarea
                rows={3}
                maxLength={DEMO_SCRIPT_LIMITS.problemSolvedMax}
                value={form.problemSolved ?? ""}
                onChange={(e) => updateField("problemSolved", e.target.value)}
                placeholder="What frustration or bottleneck does your audience face today?"
                className={`${inputCls} min-h-[88px] resize-y`}
              />
            </Field>
            <CharCount
              current={(form.problemSolved ?? "").length}
              max={DEMO_SCRIPT_LIMITS.problemSolvedMax}
            />
          </div>

          <div className="min-w-0">
            <Field label="Key features and benefits">
              <textarea
                rows={3}
                maxLength={DEMO_SCRIPT_LIMITS.keyFeaturesMax}
                value={form.keyFeatures ?? ""}
                onChange={(e) => updateField("keyFeatures", e.target.value)}
                placeholder="List the core features to demonstrate and the practical benefit of each."
                className={`${inputCls} min-h-[88px] resize-y`}
              />
            </Field>
            <CharCount
              current={(form.keyFeatures ?? "").length}
              max={DEMO_SCRIPT_LIMITS.keyFeaturesMax}
            />
          </div>
        </div>

        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <Field label="Unique selling points / differentiators">
              <textarea
                rows={3}
                maxLength={DEMO_SCRIPT_LIMITS.uniqueSellingPointsMax}
                value={form.uniqueSellingPoints ?? ""}
                onChange={(e) => updateField("uniqueSellingPoints", e.target.value)}
                placeholder="What sets this product apart from alternatives?"
                className={`${inputCls} min-h-[84px] resize-y`}
              />
            </Field>
            <CharCount
              current={(form.uniqueSellingPoints ?? "").length}
              max={DEMO_SCRIPT_LIMITS.uniqueSellingPointsMax}
            />
          </div>

          <div className="min-w-0">
            <Field label="Supporting evidence or examples (optional)">
              <textarea
                rows={3}
                maxLength={DEMO_SCRIPT_LIMITS.supportingEvidenceMax}
                value={form.supportingEvidence ?? ""}
                onChange={(e) => updateField("supportingEvidence", e.target.value)}
                placeholder="Real customer examples, verified benchmarks, or concrete demo scenarios."
                className={`${inputCls} min-h-[84px] resize-y`}
              />
            </Field>
            <CharCount
              current={(form.supportingEvidence ?? "").length}
              max={DEMO_SCRIPT_LIMITS.supportingEvidenceMax}
            />
          </div>
        </div>

        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0">
            <Field label="Desired call to action">
              <input
                type="text"
                maxLength={DEMO_SCRIPT_LIMITS.callToActionMax}
                value={form.callToAction ?? ""}
                onChange={(e) => updateField("callToAction", e.target.value)}
                placeholder="e.g. Book a live walkthrough or start a free trial"
                className={inputCls}
              />
            </Field>
            <CharCount
              current={(form.callToAction ?? "").length}
              max={DEMO_SCRIPT_LIMITS.callToActionMax}
            />
          </div>

          <div className="min-w-0">
            <Field label="Additional instructions (optional)">
              <input
                type="text"
                maxLength={DEMO_SCRIPT_LIMITS.additionalInstructionsMax}
                value={form.additionalInstructions ?? ""}
                onChange={(e) => updateField("additionalInstructions", e.target.value)}
                placeholder="e.g. 2-minute video pace, warm conversational tone"
                className={inputCls}
              />
            </Field>
            <CharCount
              current={(form.additionalInstructions ?? "").length}
              max={DEMO_SCRIPT_LIMITS.additionalInstructionsMax}
            />
          </div>
        </div>

        <ErrorNote msg={err} />

        {aiStatus?.botProtectionRequired && (
          <TurnstileWidget
            required={aiStatus.botProtectionRequired}
            siteKey={aiStatus.turnstileSiteKey}
            onToken={setBotToken}
            resetKey={turnstileResetKey}
          />
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Btn onClick={runGenerate} disabled={busy}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            {busy ? "Generating Script…" : "Generate Script"}
          </Btn>
        </div>

        <p className="text-xs text-[#4A4740]">
          AI-generated scripts may contain inaccuracies; review all product claims before recording
          or publishing. Fair-use rate limits apply per session.
        </p>
      </form>

      {script && (
        <section aria-label="Generated three-act demo script" className="grid gap-4 border-t border-[#D6CCB5] pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-serif text-xl font-normal text-[#000000]">
                Three-Act Demo Script
              </h3>
              <p className="text-xs text-[#4A4740]">
                Ready to speak for{" "}
                <span className="font-semibold">{generatedProductName || "your product"}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <CopyBtn text={fullScriptText} />
              <DownloadBtn onClick={handleExportTxt}>Export .txt</DownloadBtn>
              <DownloadBtn onClick={handleExportMd}>Export .md</DownloadBtn>
              <Btn variant="ghost" onClick={runGenerate} disabled={busy}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Regenerate
              </Btn>
            </div>
          </div>

          <div className="grid gap-4">
            {ACT_CARDS.map(({ key, badge, title, subtitle }) => (
              <article
                key={key}
                className="rounded-2xl border border-[#D6CCB5] bg-[#FAF7F0] p-5"
              >
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-full bg-[#000000] px-2.5 py-0.5 text-[11px] font-semibold text-[#FFFFFF]">
                      {badge}
                    </span>
                    <h4 className="mt-1.5 text-base font-semibold text-[#000000]">{title}</h4>
                    <p className="text-xs text-[#4A4740]">{subtitle}</p>
                  </div>
                  <CopyBtn text={script[key]} />
                </div>
                {renderFormattedAct(script[key])}
              </article>
            ))}
          </div>
        </section>
      )}
    </Panel>
  );
}
