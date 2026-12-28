/**
 * Strict, non-silent PDF page-range parser and split-group validator.
 *
 * Supports:
 * - Single-PDF extraction: "1-3, 5, 8-10"
 * - Multi-output splitting: comma-separated ranges when using "1-2, 3-4, 5"
 *   or semicolon/newline groups when an output needs non-contiguous pages (e.g. "1, 3; 2, 4").
 */

export interface ParsedPageRangeSuccess {
  valid: true;
  /** 1-based page numbers in output order */
  pageNumbers: number[];
  /** 0-based page indices ready for pdf-lib copyPages */
  zeroBasedIndices: number[];
  /** 1-based page numbers removed by consistent deduplication */
  duplicatesRemoved: number[];
  summary: string;
}

export interface ParsedPageRangeError {
  valid: false;
  error: string;
}

export type ParsedPageRangeResult = ParsedPageRangeSuccess | ParsedPageRangeError;

export interface SplitRangeGroup {
  groupIndex: number;
  expression: string;
  pageNumbers: number[];
  zeroBasedIndices: number[];
  duplicatesRemoved: number[];
}

export interface ParsedSplitGroupsSuccess {
  valid: true;
  groups: SplitRangeGroup[];
  totalOutputPages: number;
}

export interface ParsedSplitGroupsError {
  valid: false;
  error: string;
}

export type ParsedSplitGroupsResult = ParsedSplitGroupsSuccess | ParsedSplitGroupsError;

const MAX_EXPANDED_PAGES = 2000;

/**
 * Formats 1-based page list concisely for UI display (e.g. "1-3, 5, 7-8").
 */
export function formatPageListSummary(pageNumbers: number[]): string {
  if (pageNumbers.length === 0) return "";
  if (pageNumbers.length <= 12) {
    return pageNumbers.join(", ");
  }
  return `${pageNumbers.slice(0, 8).join(", ")}, … (${pageNumbers.length} pages total)`;
}

/**
 * Parses and strictly validates a single page-range expression (e.g. "1-3, 5, 8-10").
 * Never silently drops invalid, negative, reversed, or out-of-range tokens.
 */
export function parsePageRangeExpression(
  input: string,
  maxPages: number,
  options: { deduplicate?: boolean } = {}
): ParsedPageRangeResult {
  const deduplicate = options.deduplicate ?? true;

  if (!Number.isInteger(maxPages) || maxPages < 1) {
    return {
      valid: false,
      error: "Document must have at least 1 page before selecting ranges.",
    };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: "Enter at least one page or range (e.g., 1-3, 5, 8-10).",
    };
  }

  const parts = trimmed.split(",");
  const rawPageNumbers: number[] = [];

  for (const rawPart of parts) {
    const token = rawPart.trim();
    if (!token) {
      return {
        valid: false,
        error: `Empty segment in "${input}". Remove extra leading, trailing, or repeated commas.`,
      };
    }

    if (token.includes("-")) {
      const bounds = token.split("-");
      if (bounds.length !== 2) {
        return {
          valid: false,
          error: `Invalid range "${token}". Use start-end format such as 1-3.`,
        };
      }
      const startStr = bounds[0]!.trim();
      const endStr = bounds[1]!.trim();
      if (!/^\d+$/.test(startStr) || !/^\d+$/.test(endStr)) {
        return {
          valid: false,
          error: `Invalid range "${token}". Both start and end must be positive whole numbers.`,
        };
      }

      const start = Number.parseInt(startStr, 10);
      const end = Number.parseInt(endStr, 10);
      if (start < 1 || end < 1) {
        return {
          valid: false,
          error: `Invalid range "${token}". Page numbers start at 1.`,
        };
      }
      if (start > end) {
        return {
          valid: false,
          error: `Range "${token}" is reversed. Start page (${start}) must be less than or equal to end page (${end}).`,
        };
      }
      if (end > maxPages) {
        return {
          valid: false,
          error: `Range "${token}" exceeds the document page count (${maxPages} ${
            maxPages === 1 ? "page" : "pages"
          }).`,
        };
      }
      if (rawPageNumbers.length + (end - start + 1) > MAX_EXPANDED_PAGES) {
        return {
          valid: false,
          error: `Selection exceeds the ${MAX_EXPANDED_PAGES}-page safety limit per output.`,
        };
      }

      for (let p = start; p <= end; p++) {
        rawPageNumbers.push(p);
      }
    } else {
      if (!/^\d+$/.test(token)) {
        return {
          valid: false,
          error: `Invalid page number "${token}". Enter positive integers or ranges like 1-3, 5.`,
        };
      }

      const page = Number.parseInt(token, 10);
      if (page < 1) {
        return {
          valid: false,
          error: `Invalid page number "${token}". Page numbers start at 1.`,
        };
      }
      if (page > maxPages) {
        return {
          valid: false,
          error: `Page ${page} is out of range (document has ${maxPages} ${
            maxPages === 1 ? "page" : "pages"
          }).`,
        };
      }
      if (rawPageNumbers.length + 1 > MAX_EXPANDED_PAGES) {
        return {
          valid: false,
          error: `Selection exceeds the ${MAX_EXPANDED_PAGES}-page safety limit per output.`,
        };
      }

      rawPageNumbers.push(page);
    }
  }

  if (rawPageNumbers.length === 0) {
    return {
      valid: false,
      error: "No valid pages selected.",
    };
  }

  const pageNumbers: number[] = [];
  const duplicatesRemoved: number[] = [];

  if (deduplicate) {
    const seen = new Set<number>();
    for (const p of rawPageNumbers) {
      if (seen.has(p)) {
        duplicatesRemoved.push(p);
      } else {
        seen.add(p);
        pageNumbers.push(p);
      }
    }
  } else {
    pageNumbers.push(...rawPageNumbers);
  }

  return {
    valid: true,
    pageNumbers,
    zeroBasedIndices: pageNumbers.map((p) => p - 1),
    duplicatesRemoved,
    summary: formatPageListSummary(pageNumbers),
  };
}

/**
 * Parses range groups for splitting a PDF into multiple separate output PDFs.
 * - If semicolons (;) or newlines exist, each non-empty segment defines one output PDF (allowing commas inside).
 * - Otherwise, each comma-separated token/range (e.g. "1-2, 3-4, 5") creates its own output PDF.
 */
export function parseSplitRangeGroups(
  input: string,
  maxPages: number,
  options: { deduplicateWithinGroup?: boolean } = {}
): ParsedSplitGroupsResult {
  const deduplicateWithinGroup = options.deduplicateWithinGroup ?? true;

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: "Enter ranges to split into separate PDFs (e.g., 1-2, 3-4 or 1,3; 2,4).",
    };
  }

  const usesExplicitGroupSeparator = /[;\r\n]/.test(trimmed);
  const rawSegments = usesExplicitGroupSeparator
    ? trimmed.split(/[;\r\n]+/)
    : trimmed.split(",");

  // Reject trailing/empty group separators consistently
  const cleanedSegments: string[] = [];
  for (const seg of rawSegments) {
    const s = seg.trim();
    if (!s) {
      return {
        valid: false,
        error: `Empty split range group in "${input}". Remove extra commas or semicolons.`,
      };
    }
    cleanedSegments.push(s);
  }

  const groups: SplitRangeGroup[] = [];
  let totalOutputPages = 0;

  for (let i = 0; i < cleanedSegments.length; i++) {
    const expr = cleanedSegments[i]!;
    const parsed = parsePageRangeExpression(expr, maxPages, {
      deduplicate: deduplicateWithinGroup,
    });
    if (!parsed.valid) {
      return {
        valid: false,
        error: `Output ${i + 1} (${expr}): ${parsed.error}`,
      };
    }

    totalOutputPages += parsed.pageNumbers.length;
    if (totalOutputPages > MAX_EXPANDED_PAGES * 2) {
      return {
        valid: false,
        error: `Total split output pages (${totalOutputPages}) exceed the in-browser safety limit.`,
      };
    }

    groups.push({
      groupIndex: i + 1,
      expression: expr,
      pageNumbers: parsed.pageNumbers,
      zeroBasedIndices: parsed.zeroBasedIndices,
      duplicatesRemoved: parsed.duplicatesRemoved,
    });
  }

  return {
    valid: true,
    groups,
    totalOutputPages,
  };
}
