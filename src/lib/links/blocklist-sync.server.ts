import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { getPrismaClient } from "@/lib/db/prisma.server";
import {
  computeUrlHash,
  normalizeDomain,
  sharedBlocklistCache,
  type BlocklistEntryType,
} from "./blocklist";
import { normalizeAndValidateUrl } from "./url-policy";

export interface BlocklistFeedConfig {
  id: string;
  url: string;
  format: "domains" | "hosts" | "urls";
  category: "phishing" | "malware" | "spam" | "scam" | "other";
  severity: "low" | "medium" | "high" | "critical";
  requiresAuthKeyEnv?: string;
  minSanityCount: number;
}

/**
 * Fixed, allowlisted, freely-licensed / opt-in threat feeds.
 * URLs are never derived from user input.
 */
export const FEED_REGISTRY: Readonly<Record<string, BlocklistFeedConfig>> = {
  phishing_army_blocklist: {
    id: "phishing_army_blocklist",
    url: "https://phishing.army/download/phishing_army_blocklist.txt",
    format: "domains",
    category: "phishing",
    severity: "high",
    minSanityCount: 10,
  },
  urlhaus_hostfile: {
    id: "urlhaus_hostfile",
    url: "https://urlhaus.abuse.ch/downloads/hostfile/",
    format: "hosts",
    category: "malware",
    severity: "critical",
    requiresAuthKeyEnv: "URLHAUS_AUTH_KEY",
    minSanityCount: 10,
  },
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_LINE_LENGTH = 2048;
const ALLOWED_CONTENT_TYPES = ["text/plain", "text/csv", "application/octet-stream"];

export interface SyncRunSummary {
  source: string;
  status: "success" | "failed" | "not_modified" | "skipped";
  fetched: number;
  inserted: number;
  updated: number;
  removed: number;
  error?: string;
}

export interface SyncDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db?: any;
  fetchFn?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
  sources?: string[];
  minSanityCountOverride?: number;
}

/**
 * Validates Authorization: Bearer <CRON_SECRET> using constant-time SHA-256 comparison.
 * Fails closed (503) if CRON_SECRET is unset or empty.
 */
export function verifyCronAuth(
  req: Request,
  configuredSecret?: string,
): { ok: true } | { ok: false; status: number; message: string } {
  const secret =
    configuredSecret !== undefined ? configuredSecret : process.env["CRON_SECRET"];
  if (!secret || secret.trim().length === 0) {
    return { ok: false, status: 503, message: "Cron endpoint is disabled (missing CRON_SECRET)." };
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }

  const expectedDigest = createHash("sha256").update(secret).digest();
  const providedDigest = createHash("sha256").update(token).digest();
  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    return { ok: false, status: 401, message: "Unauthorized." };
  }

  return { ok: true };
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "unknown_error");
  // Strip any accidental query strings or tokens
  return raw.replace(/key=[^&\s]+/gi, "key=[REDACTED]").slice(0, 500);
}

/**
 * Streams a response body with a strict byte cap so oversized feeds never exhaust memory.
 */
async function readStreamWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("feed_oversized");
    }
    return text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  const chunks: string[] = [];

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error("feed_oversized");
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

export interface ParsedFeedItem {
  entry_type: BlocklistEntryType;
  value_normalized: string;
  value_hash: string;
}

/**
 * Defensively parses feed lines (domains, hosts-file, or URLs), normalizing via Stage 3 policy
 * and skipping malformed, oversized, duplicate, or invalid entries.
 */
export function parseFeedContent(
  text: string,
  format: BlocklistFeedConfig["format"],
): ParsedFeedItem[] {
  const seen = new Set<string>();
  const items: ParsedFeedItem[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    if (rawLine.length > DEFAULT_MAX_LINE_LENGTH) continue;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;

    if (format === "urls") {
      const valRes = normalizeAndValidateUrl(trimmed);
      if (!valRes.allowed || !valRes.url || !valRes.urlHash) continue;
      const key = `url_exact:${valRes.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        entry_type: "url_exact",
        value_normalized: valRes.url,
        value_hash: valRes.urlHash,
      });
      continue;
    }

    // "hosts" format: `127.0.0.1 evil.com` or `0.0.0.0 evil.com`
    let candidateDomain = trimmed;
    if (format === "hosts") {
      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;
      candidateDomain = parts[1] ?? "";
    }

    // Remove inline comments
    const hashIdx = candidateDomain.indexOf("#");
    if (hashIdx !== -1) candidateDomain = candidateDomain.slice(0, hashIdx).trim();

    const normalized = normalizeDomain(candidateDomain);
    if (!normalized || normalized.length < 3 || normalized.length > 253) continue;
    if (normalized === "localhost" || !normalized.includes(".")) continue;
    // Validate domain syntax via WHATWG URL
    const check = normalizeAndValidateUrl(`https://${normalized}/`);
    if (!check.allowed || !check.host) continue;

    const key = `domain_suffix:${check.host}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      entry_type: "domain_suffix",
      value_normalized: check.host,
      value_hash: computeUrlHash(check.host),
    });
  }

  return items;
}

async function fetchWithRetry(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  fetchFn: typeof fetch,
  retries = 2,
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      // Reject redirects to other hosts (allow 304 Not Modified)
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        throw new Error(`redirect_rejected_${res.status}`);
      }
      if (res.status >= 500 && attempt < retries) {
        lastErr = new Error(`upstream_http_${res.status}`);
        await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      if (msg.startsWith("redirect_rejected_") || attempt >= retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 150 * Math.pow(2, attempt)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function syncSingleFeed(
  feed: BlocklistFeedConfig,
  deps?: SyncDeps,
): Promise<SyncRunSummary> {
  const db = deps?.db ?? getPrismaClient();
  const fetchFn = deps?.fetchFn ?? fetch;
  const maxBytes = deps?.maxBytes ?? DEFAULT_MAX_BYTES;
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const minSanity = deps?.minSanityCountOverride ?? feed.minSanityCount;

  // Enforce fixed HTTPS feed URL
  let parsedFeedUrl: URL;
  try {
    parsedFeedUrl = new URL(feed.url);
    if (parsedFeedUrl.protocol !== "https:") {
      throw new Error("feed_must_be_https");
    }
  } catch (err) {
    return {
      source: feed.id,
      status: "failed",
      fetched: 0,
      inserted: 0,
      updated: 0,
      removed: 0,
      error: sanitizeErrorMessage(err),
    };
  }

  // Optional auth key check
  const requestHeaders: Record<string, string> = {
    "User-Agent": "MarvedgeBlocklistSync/1.0",
  };
  if (feed.requiresAuthKeyEnv) {
    const authKey = process.env[feed.requiresAuthKeyEnv];
    if (!authKey || authKey.trim().length === 0) {
      return {
        source: feed.id,
        status: "skipped",
        fetched: 0,
        inserted: 0,
        updated: 0,
        removed: 0,
      };
    }
    requestHeaders["Auth-Key"] = authKey.trim();
  }

  // Load last successful ETag / Last-Modified
  try {
    const prevRun = await db.blocklistSyncRun.findFirst({
      where: {
        source: feed.id,
        status: { in: ["success", "not_modified"] },
      },
      orderBy: { startedAt: "desc" },
      select: { etag: true, lastModified: true },
    });

    if (prevRun?.etag) requestHeaders["If-None-Match"] = prevRun.etag;
    if (prevRun?.lastModified) requestHeaders["If-Modified-Since"] = prevRun.lastModified;
  } catch {
    // Proceed without conditional headers
  }

  let runId: string | null = null;
  try {
    const runRow = await db.blocklistSyncRun.create({
      data: { source: feed.id, startedAt: new Date(), status: "running" },
      select: { id: true },
    });
    runId = runRow?.id ?? null;
  } catch {
    // Non-fatal if run row insert fails
  }

  const finishRun = async (summary: SyncRunSummary, etag?: string | null, lastModified?: string | null) => {
    if (runId) {
      await db.blocklistSyncRun.update({
        where: { id: runId },
        data: {
          finishedAt: new Date(),
          status: summary.status,
          fetched: summary.fetched,
          inserted: summary.inserted,
          updated: summary.updated,
          removed: summary.removed,
          error: summary.error ?? null,
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {}),
        },
      });
    }
    return summary;
  };

  try {
    const res = await fetchWithRetry(parsedFeedUrl.toString(), requestHeaders, timeoutMs, fetchFn);
    const etag = res.headers.get("etag");
    const lastModified = res.headers.get("last-modified");

    if (res.status === 304) {
      return await finishRun(
        { source: feed.id, status: "not_modified", fetched: 0, inserted: 0, updated: 0, removed: 0 },
        etag,
        lastModified,
      );
    }

    if (!res.ok) {
      throw new Error(`feed_http_${res.status}`);
    }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType &&
      !ALLOWED_CONTENT_TYPES.some((allowed) => contentType.includes(allowed))
    ) {
      throw new Error(`unexpected_content_type:${contentType.slice(0, 50)}`);
    }

    const bodyText = await readStreamWithLimit(res, maxBytes);
    const parsedItems = parseFeedContent(bodyText, feed.format);

    // Sanity check: never wipe existing entries if feed is empty or suspiciously tiny
    if (parsedItems.length === 0 || parsedItems.length < minSanity) {
      throw new Error(`sanity_threshold_not_met:${parsedItems.length}`);
    }

    // Batch upsert in chunks of 1000 with bounded concurrency (2) and per-batch retry
    let upserted = 0;
    const BATCH_SIZE = 1000;
    const CONCURRENCY = 2;
    type UpsertRow = {
      entryType: string;
      valueNormalized: string;
      valueHash: string;
      source: string;
      category: string;
      severity: string;
      active: boolean;
    };
    const batches: UpsertRow[][] = [];
    for (let i = 0; i < parsedItems.length; i += BATCH_SIZE) {
      batches.push(
        parsedItems.slice(i, i + BATCH_SIZE).map((item) => ({
          entryType: item.entry_type,
          valueNormalized: item.value_normalized,
          valueHash: item.value_hash,
          source: feed.id,
          category: feed.category,
          severity: feed.severity,
          active: true,
        })),
      );
    }

    const upsertBatchWithRetry = async (batch: UpsertRow[]) => {
      let lastDetail = "";
      const entryTypes = batch.map((r) => r.entryType);
      const valuesNormalized = batch.map((r) => r.valueNormalized);
      const valueHashes = batch.map((r) => r.valueHash);
      const sources = batch.map((r) => r.source);
      const categories = batch.map((r) => r.category);
      const severities = batch.map((r) => r.severity);
      const actives = batch.map((r) => r.active);

      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          await db.$executeRaw`
            INSERT INTO public.blocklist_entries (
              entry_type, value_normalized, value_hash, source, category, severity, active
            )
            SELECT * FROM unnest(
              ${entryTypes}::text[],
              ${valuesNormalized}::text[],
              ${valueHashes}::text[],
              ${sources}::text[],
              ${categories}::text[],
              ${severities}::text[],
              ${actives}::boolean[]
            )
            ON CONFLICT (entry_type, value_normalized, source)
            DO UPDATE SET
              value_hash = EXCLUDED.value_hash,
              category = EXCLUDED.category,
              severity = EXCLUDED.severity,
              active = true
          `;
          return;
        } catch (err) {
          lastDetail = err instanceof Error ? err.message : String(err);
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 300 * Math.pow(3, attempt)));
        }
      }
      throw new Error(lastDetail ? `blocklist_upsert_failed:${lastDetail}` : "blocklist_upsert_failed");
    };

    for (let i = 0; i < batches.length; i += CONCURRENCY) {
      const wave = batches.slice(i, i + CONCURRENCY);
      await Promise.all(wave.map((batch) => upsertBatchWithRetry(batch)));
      for (const batch of wave) {
        upserted += batch.length;
      }
    }

    // Deactivate stale entries for this source no longer present in the feed
    let removed = 0;
    try {
      const activeSet = new Set(parsedItems.map((p) => `${p.entry_type}:${p.value_normalized}`));
      const existingRows: Array<{ id: string; entryType: string; valueNormalized: string }> = [];
      const PAGE_SIZE = 1000;
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const rows = (await db.blocklistEntry.findMany({
          where: { source: feed.id, active: true },
          select: { id: true, entryType: true, valueNormalized: true },
          skip: offset,
          take: PAGE_SIZE,
        })) as Array<{ id: string; entryType: string; valueNormalized: string }>;
        existingRows.push(...rows);
        if (rows.length < PAGE_SIZE) {
          break;
        }
      }

      const staleIds = existingRows
        .filter((r) => !activeSet.has(`${r.entryType}:${r.valueNormalized}`))
        .map((r) => r.id);

      const DEACTIVATE_CHUNK = 200;
      for (let i = 0; i < staleIds.length; i += DEACTIVATE_CHUNK) {
        const chunk = staleIds.slice(i, i + DEACTIVATE_CHUNK);
        await db.blocklistEntry.updateMany({
          where: { id: { in: chunk } },
          data: { active: false },
        });
      }
      removed = staleIds.length;
    } catch {
      // Non-fatal stale deactivation error
    }

    sharedBlocklistCache.invalidate();

    return await finishRun(
      {
        source: feed.id,
        status: "success",
        fetched: parsedItems.length,
        inserted: upserted,
        updated: 0,
        removed,
      },
      etag,
      lastModified,
    );
  } catch (err) {
    const summary: SyncRunSummary = {
      source: feed.id,
      status: "failed",
      fetched: 0,
      inserted: 0,
      updated: 0,
      removed: 0,
      error: sanitizeErrorMessage(err),
    };
    console.error(
      JSON.stringify({
        event: "blocklist_sync_failed",
        source: feed.id,
        error: summary.error,
      }),
    );
    return await finishRun(summary);
  }
}

export async function runBlocklistSyncService(deps?: SyncDeps): Promise<SyncRunSummary[]> {
  const configuredEnv = process.env["BLOCKLIST_SYNC_SOURCES"];
  const sourceIds =
    deps?.sources ??
    (configuredEnv
      ? configuredEnv
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : ["phishing_army_blocklist", "urlhaus_hostfile"]);

  const results: SyncRunSummary[] = [];
  for (const id of sourceIds) {
    const feed = FEED_REGISTRY[id];
    if (!feed) continue;
    const summary = await syncSingleFeed(feed, deps);
    results.push(summary);
  }
  return results;
}
