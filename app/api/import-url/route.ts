import { NextRequest, NextResponse } from "next/server";
import dns from "node:dns/promises";
import net from "node:net";

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB

export function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === "::1" || normalized === "0.0.0.0" || normalized === "::") return true;

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
  const v4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  if (net.isIPv4(v4)) {
    const parts = v4.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata & link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:")) {
      return true;
    }
    return false;
  }

  return true;
}

export async function validateSafeUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Localhost and internal network URLs are blocked.");
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error("Private or internal IP addresses are blocked.");
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records.length || records.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error("Target host resolves to a blocked or private IP address.");
  }

  return parsed;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { url?: string; maxBytes?: number };
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    const maxBytes =
      typeof body?.maxBytes === "number" && body.maxBytes > 0
        ? Math.min(body.maxBytes, DEFAULT_MAX_BYTES)
        : DEFAULT_MAX_BYTES;

    if (!rawUrl) {
      return NextResponse.json({ error: "Please enter a file URL." }, { status: 400 });
    }

    let currentUrl = await validateSafeUrl(rawUrl);
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        response = await fetch(currentUrl.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          return NextResponse.json({ error: "Redirect response missing Location header." }, { status: 400 });
        }
        currentUrl = await validateSafeUrl(new URL(location, currentUrl).toString());
        continue;
      }
      break;
    }

    if (!response || !response.ok) {
      return NextResponse.json(
        { error: `Failed to fetch file (HTTP ${response?.status ?? 502}).` },
        { status: 400 },
      );
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("text/html")) {
      return NextResponse.json(
        { error: "That URL points to a webpage, not a direct media or image file." },
        { status: 400 },
      );
    }

    const contentLength = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return NextResponse.json(
        { error: "Remote file exceeds the maximum allowed file size." },
        { status: 413 },
      );
    }

    if (!response.body) {
      return NextResponse.json({ error: "Empty response body from remote URL." }, { status: 400 });
    }

    let received = 0;
    const reader = response.body.getReader();
    const stream = new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        received += value.byteLength;
        if (received > maxBytes) {
          await reader.cancel();
          controller.error(new Error("Remote file exceeds the maximum allowed file size."));
          return;
        }
        controller.enqueue(value);
      },
      cancel() {
        void reader.cancel();
      },
    });

    const filename = currentUrl.pathname.split("/").pop() || "imported-file";
    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to import URL.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
