"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { checkAiStatus, generateDemoScript } from "@/lib/ai.functions";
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

export function DemoScriptGenerator() {
  const [form, setForm] = useState<DemoScriptInput>(INITIAL_FORM);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [script, setScript] = useState<ParsedDemoScript | null>(null);
  const [aiStatus, setAiStatus] = useState<{ configured: boolean; provider?: string | null } | null>(null);

  useEffect(() => {
    checkAiStatus()
      .then(setAiStatus)
      .catch(() => setAiStatus({ configured: false }));
  }, []);

  const updateField = (field: keyof DemoScriptInput, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const runGenerate = async () => {
    setErr(null);
    const parsed = demoScriptInputSchema.safeParse(form);
    if (!parsed.success) {
      setErr(parsed.error.issues[0]?.message || "Please check your product details.");
      return;
    }

    setBusy(true);
    try {
      const res = await generateDemoScript({ data: parsed.data });
      setScript({ act1: res.act1, act2: res.act2, act3: res.act3 });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to generate demo script. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGenerate();
  };

  const handleExportTxt = () => {
    if (!script) return;
    const text = formatDemoScriptAsText(script, form.productName);
    download(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      `${sanitizeExportFilename(form.productName)}.txt`,
    );
  };

  const handleExportMd = () => {
    if (!script) return;
    const md = formatDemoScriptAsMarkdown(script, form.productName);
    download(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
      `${sanitizeExportFilename(form.productName)}.md`,
    );
  };

  const fullScriptText = script ? formatDemoScriptAsText(script, form.productName) : "";

  return (
    <Panel>
      {aiStatus && !aiStatus.configured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/70 p-4 text-sm text-amber-950">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <p className="font-semibold">AI provider not configured</p>
            <p className="mt-0.5 text-xs text-amber-900">
              Set <code className="rounded bg-amber-100 px-1">OPENAI_API_KEY</code>,{" "}
              <code className="rounded bg-amber-100 px-1">LOVABLE_API_KEY</code>, or{" "}
              <code className="rounded bg-amber-100 px-1">GEMINI_API_KEY</code> in{" "}
              <code className="rounded bg-amber-100 px-1">.env.local</code> to enable live script
              generation.
            </p>
          </div>
        </div>
      )}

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

        <div className="grid gap-4 md:grid-cols-2">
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
        </div>

        <Field label="Product description">
          <textarea
            rows={2}
            maxLength={DEMO_SCRIPT_LIMITS.productDescriptionMax}
            value={form.productDescription ?? ""}
            onChange={(e) => updateField("productDescription", e.target.value)}
            placeholder="What is the product and what does it do in plain language?"
            className={inputCls}
          />
        </Field>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Problem the product solves">
            <textarea
              rows={3}
              maxLength={DEMO_SCRIPT_LIMITS.problemSolvedMax}
              value={form.problemSolved ?? ""}
              onChange={(e) => updateField("problemSolved", e.target.value)}
              placeholder="What frustration or bottleneck does your audience face today?"
              className={inputCls}
            />
          </Field>

          <Field label="Key features and benefits">
            <textarea
              rows={3}
              maxLength={DEMO_SCRIPT_LIMITS.keyFeaturesMax}
              value={form.keyFeatures ?? ""}
              onChange={(e) => updateField("keyFeatures", e.target.value)}
              placeholder="List the core features to demonstrate and the practical benefit of each."
              className={inputCls}
            />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Unique selling points / differentiators">
            <textarea
              rows={2}
              maxLength={DEMO_SCRIPT_LIMITS.uniqueSellingPointsMax}
              value={form.uniqueSellingPoints ?? ""}
              onChange={(e) => updateField("uniqueSellingPoints", e.target.value)}
              placeholder="What sets this product apart from alternatives?"
              className={inputCls}
            />
          </Field>

          <Field label="Supporting evidence or examples (optional)">
            <textarea
              rows={2}
              maxLength={DEMO_SCRIPT_LIMITS.supportingEvidenceMax}
              value={form.supportingEvidence ?? ""}
              onChange={(e) => updateField("supportingEvidence", e.target.value)}
              placeholder="Real customer examples, verified benchmarks, or concrete demo scenarios."
              className={inputCls}
            />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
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
        </div>

        <ErrorNote msg={err} />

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
      </form>

      {script && (
        <section aria-label="Generated three-act demo script" className="grid gap-4 border-t border-[#D6CCB5] pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-serif text-xl font-normal text-[#000000]">
                Three-Act Demo Script
              </h3>
              <p className="text-xs text-[#4A4740]">
                Ready to speak for <span className="font-semibold">{form.productName}</span>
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
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#1A1A1A]">
                  {script[key]}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </Panel>
  );
}
