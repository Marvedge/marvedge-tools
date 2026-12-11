import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEMO_SCRIPT_LIMITS,
  buildDemoScriptUserPrompt,
  demoScriptInputSchema,
  formatDemoScriptAsMarkdown,
  formatDemoScriptAsText,
  parseDemoScriptOutput,
  sanitizeDemoScriptField,
  sanitizeExportFilename,
} from "@/lib/ai/demo-script";
import { AI_PROMPTS } from "@/lib/ai/prompts";
import { AI_CONFIG_ERROR } from "@/lib/ai/service.server";
import { generateDemoScript } from "@/lib/ai.functions";
import { DemoScriptGenerator } from "@/components/tools/DemoScriptGenerator";

describe("AI Product Demo Script Validation & Sanitization", () => {
  it("rejects missing or whitespace-only product name", () => {
    const empty = demoScriptInputSchema.safeParse({
      productName: "   ",
      productDescription: "A helpful product.",
    });
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toMatch(/Product name is required/i);
    }
  });

  it("rejects missing product information when only productName is supplied", () => {
    const missingDetails = demoScriptInputSchema.safeParse({
      productName: "AcmeTool",
      productDescription: "",
      problemSolved: "",
      keyFeatures: "",
      uniqueSellingPoints: "",
    });
    expect(missingDetails.success).toBe(false);
    if (!missingDetails.success) {
      expect(missingDetails.error.issues[0]?.message).toMatch(/Provide at least a product description/i);
    }
  });

  it("rejects excessively long inputs", () => {
    const tooLongName = demoScriptInputSchema.safeParse({
      productName: "A".repeat(DEMO_SCRIPT_LIMITS.productNameMax + 1),
      productDescription: "Valid description",
    });
    expect(tooLongName.success).toBe(false);

    const tooLongFeatures = demoScriptInputSchema.safeParse({
      productName: "ValidProduct",
      keyFeatures: "F".repeat(DEMO_SCRIPT_LIMITS.keyFeaturesMax + 1),
    });
    expect(tooLongFeatures.success).toBe(false);
  });

  it("strips control characters while preserving newlines", () => {
    const cleaned = sanitizeDemoScriptField("Hello\x00World\r\nLine 2\x07");
    expect(cleaned).toBe("HelloWorld\nLine 2");
  });
});

describe("AI Product Demo Script Prompt & Parser", () => {
  it("enforces three-act spoken presentation and no-invention constraints in prompt", () => {
    const prompt = AI_PROMPTS["demo-script-generator"];
    expect(prompt).toBeDefined();
    expect(prompt).toContain("---ACT_1---");
    expect(prompt).toContain("---ACT_2---");
    expect(prompt).toContain("---ACT_3---");
    expect(prompt).toMatch(/NEVER invent/i);
    expect(prompt).toMatch(/spoken presentation/i);
  });

  it("parses exact ---ACT_1--- / ---ACT_2--- / ---ACT_3--- output", () => {
    const raw = `---ACT_1---
## Act 1: Hook
[Pause and smile] Tired of losing bug reports in Slack?

---ACT_2---
## Act 2: Product Walkthrough
Meet PulseDesk. First, open the shared inbox...

---ACT_3---
## Act 3: Call to Action
Start your free trial today.`;

    const parsed = parseDemoScriptOutput(raw);
    expect(parsed.act1).toContain("Tired of losing bug reports in Slack?");
    expect(parsed.act2).toContain("Meet PulseDesk.");
    expect(parsed.act3).toContain("Start your free trial today.");
  });

  it("parses markdown heading fallback when delimiters are omitted", () => {
    const raw = `## Act 1: Hook
Opening hook line.

## Act 2: Product Walkthrough
Feature walkthrough line.

## Act 3: Call to Action
Closing CTA line.`;

    const parsed = parseDemoScriptOutput(raw);
    expect(parsed.act1).toContain("Opening hook line.");
    expect(parsed.act2).toContain("Feature walkthrough line.");
    expect(parsed.act3).toContain("Closing CTA line.");
  });

  it("throws on empty or malformed AI responses", () => {
    expect(() => parseDemoScriptOutput("   ")).toThrow(/empty/i);
    expect(() => parseDemoScriptOutput("Just a single paragraph with no acts.")).toThrow(/malformed/i);
    expect(() =>
      parseDemoScriptOutput("---ACT_1---\nHook\n---ACT_2---\nWalkthrough"),
    ).toThrow(/malformed/i);
  });
});

let currentTestIp = "203.0.113.10";
let ipSequence = 10;

vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      host: "tools.marvedge.com",
      origin: "https://tools.marvedge.com",
      "x-nf-client-connection-ip": currentTestIp,
      "user-agent": "Mozilla/5.0 Vitest",
    }),
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
  }),
}));

describe("AI Product Demo Script Gateway Integration (Mocked)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    ipSequence += 1;
    currentTestIp = `203.0.113.${ipSequence}`;
    process.env = { ...originalEnv };
    delete process.env["AI_PROVIDER"];
    delete process.env["AI_MOCK_MODE"];
    delete process.env["AI_GATEWAY_MODE"];
    delete process.env["OPENAI_API_KEY"];
    delete process.env["LOVABLE_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    delete process.env["GOOGLE_GENERATIVE_AI_API_KEY"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("fails gracefully when AI provider is not configured", async () => {
    await expect(
      generateDemoScript({
        data: {
          productName: "PulseDesk",
          productDescription: "Shared inbox for small teams.",
        },
      }),
    ).rejects.toThrow(AI_CONFIG_ERROR);
  });

  it("handles AI gateway HTTP failures gracefully", async () => {
    process.env["OPENAI_API_KEY"] = "sk-test-123";
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Upstream rate limit" } }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      }),
    ) as typeof fetch;

    await expect(
      generateDemoScript({
        data: {
          productName: "PulseDesk",
          productDescription: "Shared inbox for small teams.",
        },
      }),
    ).rejects.toThrow(/AI provider rate limit reached/i);
  });

  it("handles empty or malformed AI gateway responses gracefully", async () => {
    process.env["OPENAI_API_KEY"] = "sk-test-123";
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "Not three acts" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as typeof fetch;

    await expect(
      generateDemoScript({
        data: {
          productName: "PulseDesk",
          productDescription: "Shared inbox for small teams.",
        },
      }),
    ).rejects.toThrow(/malformed/i);
  });

  it.each([
    {
      label: "SaaS product",
      input: {
        productName: "LedgerFlow",
        productDescription: "Automated invoice reconciliation for B2B SaaS finance teams.",
        targetAudience: "Controllers and finance leads",
        problemSolved: "Manual CSV matching wastes hours every month-end close.",
        keyFeatures: "Bank feed matching, audit-ready export, exception flags",
        callToAction: "Book a 15-minute walkthrough.",
      },
    },
    {
      label: "Physical product",
      input: {
        productName: "AeroBrew Kettle",
        productDescription: "Precision gooseneck electric kettle with 1-degree temperature hold.",
        targetAudience: "Home pour-over coffee enthusiasts",
        problemSolved: "Standard kettles overshoot temperature and pour unevenly.",
        keyFeatures: "PID temperature hold, flow-restrictor spout, matte steel body",
        supportingEvidence: "Holds water within 1 degree for 60 minutes.",
        callToAction: "Order with a 30-day home trial.",
      },
    },
    {
      label: "AI-powered product",
      input: {
        productName: "ClipScribe AI",
        productDescription: "Browser-based meeting recorder that drafts structured action items.",
        targetAudience: "Remote product managers",
        problemSolved: "Teams forget who owns follow-ups after back-to-back calls.",
        keyFeatures: "Speaker diarization, owner extraction, Markdown export",
        uniqueSellingPoints: "Processes audio locally before optional cloud summary.",
        callToAction: "Try ClipScribe free on your next call.",
      },
    },
  ])("generates a 3-act script for $label", async ({ input }) => {
    process.env["OPENAI_API_KEY"] = "sk-test-123";
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `---ACT_1---\n## Act 1: Hook\nHook for ${input.productName}\n---ACT_2---\n## Act 2: Product Walkthrough\nWalkthrough for ${input.productName}\n---ACT_3---\n## Act 3: Call to Action\n${input.callToAction}`,
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    globalThis.fetch = mockFetch as typeof fetch;

    const result = await generateDemoScript({ data: input });
    expect(result.act1).toContain(input.productName);
    expect(result.act2).toContain(input.productName);
    expect(result.act3).toContain(input.callToAction);

    const parsedPrompt = buildDemoScriptUserPrompt(demoScriptInputSchema.parse(input));
    expect(parsedPrompt).toContain(input.productName);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("runs end-to-end in AI_MOCK_MODE=true without malformed errors and logs tool demo-script-generator", async () => {
    process.env["AI_MOCK_MODE"] = "true";
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const result = await generateDemoScript({
      data: {
        productName: "PulseDesk",
        productDescription: "Unified inbox for SaaS support teams.",
        targetAudience: "Customer support leads",
        problemSolved: "Tickets get lost across shared email inboxes.",
        keyFeatures: "Collision detection, saved replies, SLA timers",
        callToAction: "Start your 14-day free trial",
      },
    });

    expect(result.act1).toContain("PulseDesk");
    expect(result.act2).toContain("PulseDesk");
    expect(result.act3).toContain("Start your 14-day free trial");

    const gatewayLogs = infoSpy.mock.calls.map((c) => String(c[0]));
    expect(gatewayLogs.some((line) => line.includes('"tool":"demo-script-generator"'))).toBe(true);
    expect(gatewayLogs.some((line) => line.includes('"tool":"youtube-title-generator"'))).toBe(false);
  });
});

describe("Demo Script Copy & Export Helpers", () => {
  const sampleScript = {
    act1: "## Act 1: Hook\nOpening line.",
    act2: "## Act 2: Product Walkthrough\nWalkthrough line.",
    act3: "## Act 3: Call to Action\nClosing CTA.",
  };

  it("formats plain text (.txt) and Markdown (.md) exports cleanly", () => {
    const txt = formatDemoScriptAsText(sampleScript, "PulseDesk");
    expect(txt).toContain("PulseDesk — 3-Act Product Demo Script");
    expect(txt).toContain("Opening line.");
    expect(txt).toContain("Closing CTA.");

    const md = formatDemoScriptAsMarkdown(sampleScript, "PulseDesk");
    expect(md.startsWith("# PulseDesk — Product Demo Script")).toBe(true);
    expect(md).toContain("## Act 1: Hook");
    expect(md).toContain("## Act 3: Call to Action");
  });

  it("sanitizes export filenames safely", () => {
    expect(sanitizeExportFilename("PulseDesk Pro! (v2)")).toBe("pulsedesk-pro-v2-demo-script");
    expect(sanitizeExportFilename("   ")).toBe("product-demo-script");
  });
});

describe("DemoScriptGenerator UI Component", () => {
  it("renders all expected form fields and Generate Script button", () => {
    const html = renderToStaticMarkup(<DemoScriptGenerator />);
    const container = document.createElement("div");
    container.innerHTML = html;

    expect(container.textContent).toMatch(/Product name \*/i);
    expect(container.textContent).toMatch(/Target audience/i);
    expect(container.textContent).toMatch(/Product description/i);
    expect(container.textContent).toMatch(/Problem the product solves/i);
    expect(container.textContent).toMatch(/Key features and benefits/i);
    expect(container.textContent).toMatch(/Unique selling points/i);
    expect(container.textContent).toMatch(/Supporting evidence/i);
    expect(container.textContent).toMatch(/Desired call to action/i);
    expect(container.textContent).toMatch(/Additional instructions/i);
    expect(container.textContent).toMatch(/Generate Script/i);
    expect(container.textContent).toMatch(/Load Sample Product/i);
  });
});
