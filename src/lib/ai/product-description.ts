import { z } from "zod";

export const PRODUCT_DESC_LIMITS = {
  notesMin: 5,
  notesMax: 4000,
  toneMax: 80,
  audienceMax: 200,
  languageMax: 50,
  minVariants: 1,
  maxVariants: 3,
} as const;

export const WRITE_LENGTH_OPTIONS = [
  "1 paragraph",
  "2 paragraphs",
  "Bullet points",
  "Full Ecommerce Listing",
  "Social Ad Copy",
] as const;

export type WriteLengthOption = (typeof WRITE_LENGTH_OPTIONS)[number];

export interface ProductDescriptionInput {
  productNotes: string;
  tone: string;
  targetAudience?: string;
  language?: string;
  length: string;
  detailLevel: "concise" | "detailed";
  variantCount?: number;
}

export interface ProductDescriptionVariant {
  id: number;
  headline: string;
  description: string;
  bullets: string[];
  specs: string;
}

export function sanitizeProductField(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

export const productDescriptionInputSchema = z.object({
  productNotes: z
    .string()
    .transform((v) => sanitizeProductField(v))
    .refine((v) => v.length >= PRODUCT_DESC_LIMITS.notesMin, {
      message: "Please enter at least 5 characters of product details or notes.",
    })
    .refine((v) => v.length <= PRODUCT_DESC_LIMITS.notesMax, {
      message: `Product notes must be ${PRODUCT_DESC_LIMITS.notesMax.toLocaleString()} characters or fewer.`,
    }),
  tone: z
    .string()
    .transform((v) => sanitizeProductField(v))
    .refine((v) => v.length >= 1 && v.length <= PRODUCT_DESC_LIMITS.toneMax, {
      message: "Please select or enter a valid writing tone (1–80 characters).",
    }),
  targetAudience: z
    .string()
    .transform((v) => sanitizeProductField(v))
    .refine((v) => v.length <= PRODUCT_DESC_LIMITS.audienceMax, {
      message: `Target audience must be ${PRODUCT_DESC_LIMITS.audienceMax} characters or fewer.`,
    })
    .optional()
    .default("General Shoppers"),
  language: z
    .string()
    .transform((v) => sanitizeProductField(v))
    .refine((v) => v.length <= PRODUCT_DESC_LIMITS.languageMax, {
      message: `Language must be ${PRODUCT_DESC_LIMITS.languageMax} characters or fewer.`,
    })
    .optional()
    .default("English"),
  length: z
    .string()
    .transform((v) => sanitizeProductField(v))
    .refine((v) => v.length >= 1 && v.length <= 60, {
      message: "Please select a valid length/format option.",
    }),
  detailLevel: z.enum(["concise", "detailed"]).default("concise"),
  variantCount: z
    .number()
    .int()
    .min(PRODUCT_DESC_LIMITS.minVariants)
    .max(PRODUCT_DESC_LIMITS.maxVariants)
    .optional()
    .default(2),
});

export type ValidatedProductDescriptionInput = z.infer<typeof productDescriptionInputSchema>;

export function buildProductDescriptionUserPrompt(input: ValidatedProductDescriptionInput): string {
  const audience = input.targetAudience || "General Shoppers";
  const language = input.language || "English";
  const detailText =
    input.detailLevel === "concise"
      ? "Concise (tight, punchy, high-converting)"
      : "Detailed (in-depth benefits, practical usage, and rich storytelling)";

  return [
    `Product Details / Notes:\n${input.productNotes}`,
    `Language: ${language}`,
    `Writing Tone: ${input.tone}`,
    `Target Audience: ${audience}`,
    `Length / Format: ${input.length}`,
    `Detail Level: ${detailText}`,
    `Number of Distinct Variants: ${input.variantCount}`,
    "",
    `Generate ${input.variantCount} distinct, benefit-led variant(s) using ONLY the supplied product details.`,
  ].join("\n");
}

function parseSingleVariantBlock(block: string, id: number, specs: string): ProductDescriptionVariant | null {
  const normalized = block.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return null;

  const headlineMatch = normalized.match(/Headline:\s*(.+)/i);
  const descMatch = normalized.match(/Description:\s*([\s\S]*?)(?=\n\s*Bullets:|$)/i);
  const bulletsMatch = normalized.match(/Bullets:\s*([\s\S]*)$/i);

  const headline = headlineMatch?.[1]?.trim() ?? "";
  const description = descMatch?.[1]?.trim() ?? "";
  const bullets = bulletsMatch?.[1]
    ? bulletsMatch[1]
        .split("\n")
        .map((line) => line.replace(/^[-*•\d.)]+\s*/, "").trim())
        .filter((line) => line.length > 0)
    : [];

  if (!headline && !description) {
    return null;
  }

  return {
    id,
    headline: headline || `Product Description Variant ${id}`,
    description: description || normalized,
    bullets,
    specs,
  };
}

/**
 * Parses AI output into 1–3 structured benefit-led ProductDescriptionVariant items.
 * Throws when output is empty or completely malformed.
 */
export function parseProductDescriptionVariants(
  raw: string,
  specs = "",
): ProductDescriptionVariant[] {
  const cleaned = raw.replace(/\r\n?/g, "\n").trim();
  if (!cleaned) {
    throw new Error("AI service returned an empty product description.");
  }

  const variantChunks = cleaned
    .split(/---VARIANT_\d+---/i)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  const variants: ProductDescriptionVariant[] = [];
  for (let i = 0; i < variantChunks.length; i++) {
    const parsed = parseSingleVariantBlock(variantChunks[i]!, i + 1, specs);
    if (parsed) {
      variants.push(parsed);
    }
  }

  if (variants.length > 0) {
    return variants;
  }

  // Fallback for single un-delimited Headline/Description/Bullets output
  const single = parseSingleVariantBlock(cleaned, 1, specs);
  if (single) {
    return [single];
  }

  throw new Error(
    "AI response was malformed and did not contain a valid product description.",
  );
}

export function formatVariantAsText(variant: ProductDescriptionVariant): string {
  const lines = [variant.headline, "", variant.description];
  if (variant.bullets.length > 0) {
    lines.push("", "Key Benefits:", ...variant.bullets.map((b) => `• ${b}`));
  }
  return lines.join("\n");
}

export function formatAllVariantsAsMarkdown(variants: ProductDescriptionVariant[]): string {
  return variants
    .map((v, idx) => {
      const parts = [`## Variant ${idx + 1}: ${v.headline}`, "", v.description];
      if (v.bullets.length > 0) {
        parts.push("", ...v.bullets.map((b) => `- ${b}`));
      }
      return parts.join("\n");
    })
    .join("\n\n---\n\n");
}
