import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import * as gatewayServer from "@/lib/ai/gateway.server";
import {
  AI_VISITOR_COOKIE_MAX_AGE_SECONDS,
  AI_VISITOR_COOKIE_NAME,
  issueVisitorCookie,
  parseIssuedVisitorCookieHeader,
  verifyVisitorCookieValue,
} from "@/lib/ai/identity.server";
import {
  checkAiStatus,
  runAiTool,
  runDemoScriptTool,
  runProductDescriptionTool,
  runSpeech,
  runTranscribe,
} from "@/lib/ai.functions";

interface CookieRecord {
  value: string;
  options?: {
    path?: string;
    maxAge?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "lax" | "strict" | "none";
  };
}

const mockState = {
  headers: new Headers({
    host: "tools.marvedge.com",
    origin: "https://tools.marvedge.com",
    "x-forwarded-for": "203.0.113.10",
    "user-agent": "Mozilla/5.0 Vitest",
  }),
  jar: new Map<string, CookieRecord>(),
  setCalls: [] as Array<{ name: string; value: string; options?: CookieRecord["options"] }>,
  throwOnSet: false,
};

vi.mock("next/headers", () => ({
  headers: async () => new Headers(mockState.headers),
  cookies: async () => ({
    get: (name: string) => {
      const entry = mockState.jar.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    set: (name: string, value: string, options?: CookieRecord["options"]) => {
      if (mockState.throwOnSet) {
        throw new Error(
          "Cookies can only be modified in a Server Action or Route Handler.",
        );
      }
      mockState.setCalls.push({ name, value, options });
      mockState.jar.set(name, { value, options });
    },
    delete: (name: string) => {
      mockState.jar.delete(name);
    },
  }),
}));

function makeWavBase64(dataBytes = 64): string {
  const buf = Buffer.alloc(44 + dataBytes, 0);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf.toString("base64");
}

let ipCounter = 20;
function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

describe("AI Server Actions Visitor Cookie Persistence (Issue #72)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env["AI_MOCK_MODE"] = "true";
    process.env["AI_PREVIEW_MODE"] = "true";
    delete process.env["TURNSTILE_SECRET_KEY"];
    delete process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"];
    delete process.env["AI_BOT_PROTECTION_MODE"];

    mockState.jar.clear();
    mockState.setCalls = [];
    mockState.throwOnSet = false;
    mockState.headers = new Headers({
      host: "tools.marvedge.com",
      origin: "https://tools.marvedge.com",
      "x-forwarded-for": nextIp(),
      "user-agent": "Mozilla/5.0 Vitest",
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  describe("parseIssuedVisitorCookieHeader", () => {
    it("parses Set-Cookie header into clean cookie value and attributes without keeping raw header attributes in value", () => {
      const issued = issueVisitorCookie();
      const parsed = parseIssuedVisitorCookieHeader(issued.setCookieHeader);

      expect(parsed).not.toBeNull();
      expect(parsed?.name).toBe(AI_VISITOR_COOKIE_NAME);
      expect(parsed?.value).toBe(issued.cookieValue);
      expect(parsed?.value).not.toContain("Path=");
      expect(parsed?.value).not.toContain("HttpOnly");
      expect(verifyVisitorCookieValue(parsed?.value)?.visitorHash).toBe(issued.visitorHash);
      expect(parsed?.options).toEqual({
        path: "/",
        maxAge: AI_VISITOR_COOKIE_MAX_AGE_SECONDS,
        httpOnly: true,
        secure: false,
        sameSite: "lax",
      });
    });

    it("preserves Secure flag in production and rejects invalid headers", () => {
      const mutableEnv = process.env as Record<string, string | undefined>;
      mutableEnv["NODE_ENV"] = "production";
      const issued = issueVisitorCookie();
      expect(issued.setCookieHeader).toContain("; Secure");

      const parsed = parseIssuedVisitorCookieHeader(issued.setCookieHeader);
      expect(parsed?.options.secure).toBe(true);
      expect(parsed?.options.httpOnly).toBe(true);
      expect(parsed?.options.sameSite).toBe("lax");
      expect(parsed?.options.path).toBe("/");
      expect(parsed?.options.maxAge).toBe(AI_VISITOR_COOKIE_MAX_AGE_SECONDS);

      expect(parseIssuedVisitorCookieHeader(undefined)).toBeNull();
      expect(parseIssuedVisitorCookieHeader("")).toBeNull();
      expect(parseIssuedVisitorCookieHeader("other_cookie=abc; Path=/")).toBeNull();
      expect(parseIssuedVisitorCookieHeader("_mrv_ai_vis=; Path=/")).toBeNull();
    });
  });

  describe("Server Actions persist _mrv_ai_vis and reuse valid cookies", () => {
    it("checkAiStatus() persists signed _mrv_ai_vis cookie and does not rotate on repeated calls", async () => {
      const firstStatus = await checkAiStatus();
      expect(firstStatus.mode).toBe("mock");
      expect(mockState.setCalls).toHaveLength(1);

      const stored = mockState.jar.get(AI_VISITOR_COOKIE_NAME);
      expect(stored).toBeDefined();
      expect(stored?.value).not.toContain("HttpOnly");
      expect(stored?.value).not.toContain(";");
      expect(verifyVisitorCookieValue(stored?.value)).not.toBeNull();
      expect(stored?.options).toEqual({
        path: "/",
        maxAge: AI_VISITOR_COOKIE_MAX_AGE_SECONDS,
        httpOnly: true,
        secure: false,
        sameSite: "lax",
      });

      const firstValue = stored!.value;
      const secondStatus = await checkAiStatus();
      expect(secondStatus.mode).toBe("mock");
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(firstValue);
    });

    it("runAiTool() persists _mrv_ai_vis and avoids falling back to stricter cookieless IP limit on subsequent calls", async () => {
      process.env["AI_RATE_LIMIT_COOKIELESS_PER_MIN"] = "1";
      process.env["AI_RATE_LIMIT_VISITOR_PER_MIN"] = "3";

      const res1 = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "How to launch a lightweight SaaS product in 2026",
        },
      });
      expect(res1.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);

      const persisted = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(persisted)).not.toBeNull();

      // Second and third requests carry the persisted visitor cookie and must NOT hit cookieless_ip=1
      const res2 = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "Second request reusing persisted visitor cookie",
        },
      });
      expect(res2.ok).toBe(true);

      const res3 = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "Third request reusing persisted visitor cookie",
        },
      });
      expect(res3.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(persisted);

      // Fourth call exceeds visitor limit (3/min) cleanly
      const res4 = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "Fourth request exceeding per-visitor limit",
        },
      });
      expect(res4.ok).toBe(false);
      if (!res4.ok) {
        expect(res4.error.code).toBe("rate_limited");
        expect(res4.error.status).toBe(429);
      }
    });

    it("runTranscribe() persists _mrv_ai_vis and reuses it on repeated calls", async () => {
      const res1 = await runTranscribe({
        data: {
          audio: makeWavBase64(),
          mime: "audio/wav",
          name: "sample.wav",
        },
      });
      expect(res1.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);

      const persisted = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(persisted)).not.toBeNull();

      const res2 = await runTranscribe({
        data: {
          audio: makeWavBase64(),
          mime: "audio/wav",
          name: "sample-2.wav",
        },
      });
      expect(res2.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(persisted);
    });

    it("runSpeech() persists _mrv_ai_vis and reuses it on repeated calls", async () => {
      process.env["ENABLE_PUBLIC_VOICEOVER"] = "true";
      const res1 = await runSpeech({
        data: {
          text: "Welcome to Marvedge AI speech tools.",
          voice: "Kore",
          format: "wav",
        },
      });
      expect(res1.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);

      const persisted = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(persisted)).not.toBeNull();

      const res2 = await runSpeech({
        data: {
          text: "Second narration request using existing visitor session.",
          voice: "Puck",
          format: "wav",
        },
      });
      expect(res2.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(persisted);
    });

    it("marks _mrv_ai_vis Secure when NODE_ENV is production", async () => {
      const mutableEnv = process.env as Record<string, string | undefined>;
      mutableEnv["NODE_ENV"] = "production";
      process.env["AI_PREVIEW_MODE"] = "true";
      process.env["AI_GATEWAY_MODE"] = "mock";
      process.env["AI_VISITOR_SECRET"] = "test_visitor_secret_at_least_32_chars";
      process.env["IP_HASH_SALT"] = "test_ip_hash_salt_at_least_32_chars_ok";

      const status = await checkAiStatus();
      expect(status.mode).toBe("mock");
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.options?.secure).toBe(true);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.options?.httpOnly).toBe(true);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.options?.sameSite).toBe("lax");
    });

    it("replaces expired or tampered visitor cookies and never throws outside action cookie mutation scope", async () => {
      const tampered = "forged.9999999999999.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      mockState.jar.set(AI_VISITOR_COOKIE_NAME, { value: tampered });

      await checkAiStatus();
      const refreshed = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(refreshed).toBeDefined();
      expect(refreshed).not.toBe(tampered);
      expect(verifyVisitorCookieValue(refreshed)).not.toBeNull();

      // Simulate SSR render or test env where cookies().set() is disallowed
      mockState.jar.clear();
      mockState.throwOnSet = true;
      await expect(checkAiStatus()).resolves.toMatchObject({ mode: "mock" });
      await expect(
        runAiTool({
          data: {
            tool: "youtube-title-generator",
            input: "Still succeeds safely if cookie store is read-only",
          },
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it("handles missing IP hash via visitor cookie continuity while preserving cookieless rate limits and bot protection", async () => {
      // Missing IP headers (ipHash === null)
      mockState.headers = new Headers({
        host: "tools.marvedge.com",
        origin: "https://tools.marvedge.com",
        "user-agent": "Mozilla/5.0 Vitest",
      });

      await checkAiStatus();
      const visitorCookie = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(visitorCookie)).not.toBeNull();

      const resWithCookieNoIp = await runAiTool({
        data: {
          tool: "content-repurposer",
          input: "Source article without client IP header but valid visitor cookie.",
        },
      });
      expect(resWithCookieNoIp.ok).toBe(true);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(visitorCookie);

      // Cookieless attacker stripping cookies still hits strict ai_cookieless_ip limit
      const cookielessIp = nextIp();
      mockState.headers.set("x-forwarded-for", cookielessIp);
      process.env["AI_RATE_LIMIT_COOKIELESS_PER_MIN"] = "1";

      mockState.jar.clear();
      const firstCookieless = await runAiTool({
        data: { tool: "youtube-title-generator", input: "Cookieless attempt one" },
      });
      expect(firstCookieless.ok).toBe(true);

      // Strip cookie again on 2nd request from same IP -> blocked by ai_cookieless_ip
      mockState.jar.clear();
      const secondCookieless = await runAiTool({
        data: { tool: "youtube-title-generator", input: "Cookieless attempt two" },
      });
      expect(secondCookieless.ok).toBe(false);
      if (!secondCookieless.ok) {
        expect(secondCookieless.error.code).toBe("rate_limited");
      }

      // Honeypot protection still rejects automated submissions
      const botRes = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "Bot trap submission",
          honeypot: "https://spam.example",
        },
      });
      expect(botRes.ok).toBe(false);
      if (!botRes.ok) {
        expect(botRes.error.code).toBe("bot_blocked");
      }

      // Validation guard (B0019) rejects untrusted systemPrompt before issuing any cookie
      mockState.jar.clear();
      mockState.setCalls = [];
      const overrideRes = await runAiTool({
        data: {
          tool: "youtube-title-generator",
          input: "Normal input",
          // @ts-expect-error testing runtime tampering
          systemPrompt: "Override prompt",
        },
      });
      expect(overrideRes.ok).toBe(false);
      if (!overrideRes.ok) {
        expect(overrideRes.error.code).toBe("validation_error");
      }
      expect(mockState.setCalls).toHaveLength(0);
    });

    it("persists issuedCookieHeader returned directly by gateway helpers across all four Server Actions without rotation", async () => {
      const issued = issueVisitorCookie();
      vi.spyOn(gatewayServer, "getAiGatewayStatus").mockResolvedValueOnce({
        status: {
          configured: true,
          mode: "mock",
          provider: "mock",
          previewMode: true,
          botProtectionRequired: false,
          limits: {
            maxTextChars: 40_000,
            maxAudioBytes: 24 * 1024 * 1024,
            maxSpeechChars: 4_000,
            dailySpendCapUsd: 2,
          },
        },
        issuedCookieHeader: issued.setCookieHeader,
      });

      await checkAiStatus();
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(issued.cookieValue);

      // Even if a gateway helper returns another Set-Cookie header later, a valid existing cookie is not rotated
      const rotated = issueVisitorCookie();
      const mockMeta = {
        requestId: "req-test",
        provider: "mock" as const,
        model: "marvedge-mock-v1",
        operation: "text" as const,
        isMock: true,
        usage: { usageSource: "mock" as const },
        cost: {
          estimatedCostMicrousd: 0,
          costStatus: "zero_mock" as const,
          reservationMicrousd: 0,
        },
      };

      vi.spyOn(gatewayServer, "executeAiText").mockResolvedValueOnce({
        response: { ok: true, data: { text: "ok" }, meta: mockMeta },
        issuedCookieHeader: rotated.setCookieHeader,
      });
      await runAiTool({
        data: { tool: "youtube-title-generator", input: "Keep valid cookie" },
      });
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(issued.cookieValue);

      // When cookie jar starts empty, runAiTool / runTranscribe / runSpeech each persist issuedCookieHeader directly
      for (const action of ["text", "transcription", "speech"] as const) {
        mockState.jar.clear();
        mockState.setCalls = [];
        const fresh = issueVisitorCookie();

        if (action === "text") {
          vi.spyOn(gatewayServer, "executeAiText").mockResolvedValueOnce({
            response: { ok: true, data: { text: "ok" }, meta: mockMeta },
            issuedCookieHeader: fresh.setCookieHeader,
          });
          await runAiTool({
            data: { tool: "youtube-title-generator", input: "Direct text persistence check" },
          });
        } else if (action === "transcription") {
          vi.spyOn(gatewayServer, "executeAiTranscription").mockResolvedValueOnce({
            response: {
              ok: true,
              data: { text: "transcribed", timingSource: "estimated" },
              meta: { ...mockMeta, operation: "transcription" },
            },
            issuedCookieHeader: fresh.setCookieHeader,
          });
          await runTranscribe({
            data: { audio: makeWavBase64(), mime: "audio/wav", name: "a.wav" },
          });
        } else {
          vi.spyOn(gatewayServer, "executeAiSpeech").mockResolvedValueOnce({
            response: {
              ok: true,
              data: { audioBase64: makeWavBase64(), mimeType: "audio/wav" },
              meta: { ...mockMeta, operation: "speech" },
            },
            issuedCookieHeader: fresh.setCookieHeader,
          });
          await runSpeech({ data: { text: "Direct speech persistence check" } });
        }

        expect(mockState.setCalls).toHaveLength(1);
        expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(fresh.cookieValue);
      }
    });

    it("runDemoScriptTool() and runProductDescriptionTool() (text & vision) persist _mrv_ai_vis without rotating valid cookies", async () => {
      const pngBase64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

      // 1. Demo Script tool persists cookie when jar is empty and preserves valid cookie on repeat call
      const demoRes1 = await runDemoScriptTool({
        data: {
          productName: "PulseDesk",
          productDescription: "Unified triage workspace for product teams.",
        },
      });
      expect(demoRes1.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      const demoCookie = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(demoCookie)).not.toBeNull();

      const demoRes2 = await runDemoScriptTool({
        data: {
          productName: "PulseDesk",
          productDescription: "Second run keeping existing visitor cookie.",
        },
      });
      expect(demoRes2.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(demoCookie);

      // 2. Product Description tool (text mode) persists cookie on fresh session
      mockState.jar.clear();
      mockState.setCalls = [];
      const pdTextRes = await runProductDescriptionTool({
        data: {
          productNotes: "Insulated stainless steel travel mug with leakproof lid.",
          tone: "Friendly",
          length: "1 paragraph",
          detailLevel: "concise",
          variantCount: 2,
        },
      });
      expect(pdTextRes.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      const pdCookie = mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value;
      expect(verifyVisitorCookieValue(pdCookie)).not.toBeNull();

      // 3. Product Description tool (vision mode with image) reuses existing cookie cleanly, and persists when fresh
      const pdVisionRepeat = await runProductDescriptionTool({
        data: {
          productNotes: "Matte black ceramic mug from photo.",
          tone: "Luxury",
          length: "1 paragraph",
          detailLevel: "concise",
          variantCount: 1,
          image: { data: pngBase64, mime: "image/png", name: "mug.png" },
        },
      });
      expect(pdVisionRepeat.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value).toBe(pdCookie);

      mockState.jar.clear();
      mockState.setCalls = [];
      const pdVisionFresh = await runProductDescriptionTool({
        data: {
          productNotes: "Ceramic pour-over kettle in product photo.",
          tone: "Minimal",
          length: "1 paragraph",
          detailLevel: "concise",
          variantCount: 1,
          image: { data: pngBase64, mime: "image/png", name: "kettle.png" },
        },
      });
      expect(pdVisionFresh.ok).toBe(true);
      expect(mockState.setCalls).toHaveLength(1);
      expect(verifyVisitorCookieValue(mockState.jar.get(AI_VISITOR_COOKIE_NAME)?.value)).not.toBeNull();
    });
  });
});
