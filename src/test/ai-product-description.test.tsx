import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PRODUCT_DESC_LIMITS,
  buildProductDescriptionUserPrompt,
  formatAllVariantsAsMarkdown,
  formatVariantAsText,
  parseProductDescriptionVariants,
  productDescriptionInputSchema,
  sanitizeProductField,
} from "@/lib/ai/product-description";
import { AI_PROMPTS } from "@/lib/ai/prompts";
import { AI_CONFIG_ERROR } from "@/lib/ai/service.server";
import { generateProductDescription } from "@/lib/ai.functions";
import { ProductDescriptionGenerator } from "@/components/tools/ProductDescriptionGenerator";

describe("T-00042: AI Product Description Validation & Prompt", () => {
  it("rejects empty, too-short, or oversized product notes", () => {
    const tooShort = productDescriptionInputSchema.safeParse({
      productNotes: "Mug",
      tone: "Friendly",
      length: "1 paragraph",
      detailLevel: "concise",
    });
    expect(tooShort.success).toBe(false);

    const tooLong = productDescriptionInputSchema.safeParse({
      productNotes: "A".repeat(PRODUCT_DESC_LIMITS.notesMax + 1),
      tone: "Friendly",
      length: "1 paragraph",
      detailLevel: "concise",
    });
    expect(tooLong.success).toBe(false);

    const badVariants = productDescriptionInputSchema.safeParse({
      productNotes: "Insulated stainless travel mug, 16oz.",
      tone: "Professional",
      length: "1 paragraph",
      detailLevel: "concise",
      variantCount: 5,
    });
    expect(badVariants.success).toBe(false);
  });

  it("strips control characters while preserving newlines", () => {
    expect(sanitizeProductField("Steel\x00 Mug\r\n12oz\x07")).toBe("Steel Mug\n12oz");
  });

  it("enforces benefit-led output, tone/length adherence, and no fabricated claims in prompt", () => {
    const prompt = AI_PROMPTS["product-description-generator"];
    expect(prompt).toBeDefined();
    expect(prompt).toMatch(/benefit-led/i);
    expect(prompt).toMatch(/NEVER invent/i);
    expect(prompt).toContain("---VARIANT_1---");
  });

  it("builds user prompt with tone, length, detail level, audience, language, and variant count", () => {
    const parsed = productDescriptionInputSchema.parse({
      productNotes: "Noise-canceling wireless headphones with 30-hour battery.",
      tone: "Luxury",
      targetAudience: "Busy Professionals",
      language: "English",
      length: "Full Ecommerce Listing",
      detailLevel: "detailed",
      variantCount: 3,
    });

    const userPrompt = buildProductDescriptionUserPrompt(parsed);
    expect(userPrompt).toContain("Writing Tone: Luxury");
    expect(userPrompt).toContain("Length / Format: Full Ecommerce Listing");
    expect(userPrompt).toContain("Detailed");
    expect(userPrompt).toContain("Number of Distinct Variants: 3");
  });
});

describe("T-00042: Multi-Variant Parser & Export Formatters", () => {
  it("parses multiple ---VARIANT_n--- sections into structured benefit-led variants", () => {
    const raw = `---VARIANT_1---
Headline: Stay Focused Anywhere with 30-Hour Quiet
Description: Block out cabin noise and focus on deep work from takeoff to landing.
Bullets:
- Cuts ambient distractions during flights and commutes
- Runs for 30 hours on a single charge

---VARIANT_2---
Headline: Studio-Grade Calm for Busy Professionals
Description: Designed for uninterrupted calls and distraction-free focus sessions.
Bullets:
- Lightweight ear cushions stay comfortable all afternoon
- Clear voice pickup on video calls`;

    const variants = parseProductDescriptionVariants(raw, "Luxury • Detailed");
    expect(variants).toHaveLength(2);
    expect(variants[0]?.headline).toContain("30-Hour Quiet");
    expect(variants[0]?.bullets).toHaveLength(2);
    expect(variants[1]?.headline).toContain("Studio-Grade Calm");
    expect(variants[1]?.specs).toBe("Luxury • Detailed");
  });

  it("falls back to single un-delimited output and rejects empty/malformed responses", () => {
    const single = parseProductDescriptionVariants(
      "Headline: Compact Desk Lamp\nDescription: Warm glare-free light.\nBullets:\n- Saves desk space",
    );
    expect(single).toHaveLength(1);
    expect(single[0]?.headline).toBe("Compact Desk Lamp");

    expect(() => parseProductDescriptionVariants("   ")).toThrow(/empty/i);
    expect(() => parseProductDescriptionVariants("Random unstructured text without fields")).toThrow(
      /malformed/i,
    );
  });

  it("formats single variant as text and all variants as markdown", () => {
    const variants = [
      {
        id: 1,
        headline: "Headline A",
        description: "Body A",
        bullets: ["Benefit 1", "Benefit 2"],
        specs: "Formal",
      },
      {
        id: 2,
        headline: "Headline B",
        description: "Body B",
        bullets: ["Benefit 3"],
        specs: "Formal",
      },
    ];

    const txt = formatVariantAsText(variants[0]!);
    expect(txt).toContain("Headline A");
    expect(txt).toContain("• Benefit 1");

    const md = formatAllVariantsAsMarkdown(variants);
    expect(md).toContain("## Variant 1: Headline A");
    expect(md).toContain("## Variant 2: Headline B");
  });
});

describe("T-00042: AI Gateway Integration & UI Render", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env["OPENAI_API_KEY"];
    delete process.env["LOVABLE_API_KEY"];
    delete process.env["OPENAI_BASE_URL"];
    delete process.env["OPENAI_MODEL"];
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("fails with AI_CONFIG_ERROR when provider is unconfigured", async () => {
    await expect(
      generateProductDescription({
        data: {
          productNotes: "Ceramic pour-over dripper with ribbed interior.",
          tone: "Friendly",
          length: "1 paragraph",
          detailLevel: "concise",
          variantCount: 2,
        },
      }),
    ).rejects.toThrow(AI_CONFIG_ERROR);
  });

  it("returns multiple variants from mocked AI gateway across tone and length options", async () => {
    process.env["OPENAI_API_KEY"] = "sk-test-123";
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `---VARIANT_1---
Headline: Brew Balanced Pour-Over Every Morning
Description: Enjoy cleaner extraction without bitter over-steeping.
Bullets:
- Spiral ribs guide even water flow
- Ceramic body holds heat steadily

---VARIANT_2---
Headline: Cafe-Style Clarity in Your Own Kitchen
Description: Craft smooth, aromatic cups with effortless temperature stability.
Bullets:
- Easy-rinse glazed surface
- Fits standard carafes and mugs`,
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as typeof fetch;

    const res = await generateProductDescription({
      data: {
        productNotes: "Ceramic pour-over dripper with spiral ribs.",
        tone: "Persuasive",
        length: "2 paragraphs",
        detailLevel: "detailed",
        variantCount: 2,
      },
    });

    expect(res.variants).toHaveLength(2);
    expect(res.variants[0]?.specs).toContain("Persuasive Tone");
    expect(res.variants[0]?.specs).toContain("DETAILED");
  });

  it("runs end-to-end in AI_MOCK_MODE=true without malformed errors and logs tool product-description-generator", async () => {
    process.env["AI_MOCK_MODE"] = "true";
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    const res = await generateProductDescription({
      data: {
        productNotes: "Ceramic pour-over dripper with spiral ribs.",
        tone: "Friendly",
        length: "2 paragraphs",
        detailLevel: "detailed",
        variantCount: 3,
      },
    });

    expect(res.variants).toHaveLength(3);
    expect(res.variants[0]?.headline).toContain("Ceramic pour-over dripper");
    expect(res.variants[0]?.bullets.length).toBeGreaterThan(0);

    const gatewayLogs = infoSpy.mock.calls.map((c) => String(c[0]));
    expect(gatewayLogs.some((line) => line.includes('"tool":"product-description-generator"'))).toBe(
      true,
    );
    expect(gatewayLogs.some((line) => line.includes('"tool":"youtube-title-generator"'))).toBe(false);
  });

  it("renders ProductDescriptionGenerator with tone, length, detail, and variants controls", () => {
    const html = renderToStaticMarkup(<ProductDescriptionGenerator />);
    const container = document.createElement("div");
    container.innerHTML = html;

    expect(container.textContent).toContain("Write");
    expect(container.textContent).toContain("Make");
    expect(container.textContent).toContain("Concise");
    expect(container.textContent).toContain("Detailed");
    expect(container.textContent).toContain("Variants");
    expect(container.textContent).toContain("Export .md");
    expect(container.textContent).toContain("Generate Description");
  });
});
