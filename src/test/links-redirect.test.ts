import { describe, it, expect, vi } from "vitest";
import {
  decideRedirect,
  validatePostOrigin,
  type RedirectLinkState,
} from "@/lib/links/redirect-decision";
import {
  handleGoPostService,
  resolveShortLinkService,
  requestPasswordAccessService,
  getLinkInfoService,
} from "@/lib/links/service.server";
import { generateCreatorToken } from "@/lib/links/token";
import { hashPassword } from "@/lib/links/password";

describe("redirect-decision: decideRedirect matrix", () => {
  const activeLink: RedirectLinkState = {
    status: "active",
    url: "https://example.com/target",
    target_host: "example.com",
    expires_at: null,
    password_hash: null,
  };

  it("decides 302 redirect on clean active hit", () => {
    const res = decideRedirect({ code: "clean-link", link: activeLink });
    expect(res.kind).toBe("redirect");
    if (res.kind === "redirect") {
      expect(res.status).toBe(302);
      expect(res.url).toBe("https://example.com/target");
      expect(res.headers["Location"]).toBe("https://example.com/target");
      expect(res.headers["Cache-Control"]).toBe("no-store");
      expect(res.headers["Referrer-Policy"]).toBe("no-referrer");
      expect(res.headers["X-Robots-Tag"]).toBe("noindex");
    }
  });

  it("decides 404 missing when link is null", () => {
    const res = decideRedirect({ code: "missing-link", link: null });
    expect(res.kind).toBe("missing");
    expect(res.status).toBe(404);
  });

  it("decides 410 on expired link", () => {
    const res = decideRedirect({
      code: "exp-link",
      link: {
        ...activeLink,
        expires_at: new Date(Date.now() - 1000).toISOString(),
      },
    });
    expect(res.kind).toBe("expired");
    expect(res.status).toBe(410);
  });

  it("decides 410 on disabled link", () => {
    const res = decideRedirect({
      code: "dis-link",
      link: { ...activeLink, status: "disabled" },
    });
    expect(res.kind).toBe("disabled");
    expect(res.status).toBe(410);
  });

  it("decides 410 on blocked link or blocked domain", () => {
    const res1 = decideRedirect({
      code: "blk-link",
      link: { ...activeLink, status: "blocked" },
    });
    expect(res1.kind).toBe("blocked");
    expect(res1.status).toBe(410);

    const res2 = decideRedirect({
      code: "blk-link-2",
      link: activeLink,
      isHostBlocked: true,
    });
    expect(res2.kind).toBe("blocked");
    expect(res2.status).toBe(410);
  });

  it("decides 429 when rate limit is exceeded", () => {
    const res = decideRedirect({
      code: "any-link",
      link: activeLink,
      rateLimitAllowed: false,
      retryAfter: 45,
    });
    expect(res.kind).toBe("rate_limited");
    expect(res.status).toBe(429);
    if (res.kind === "rate_limited") {
      expect(res.retryAfter).toBe(45);
    }
  });

  it("decides 200 password prompt for password-protected link", () => {
    const res = decideRedirect({
      code: "pw-link",
      link: { ...activeLink, password_hash: "pbkdf2$hash" },
    });
    expect(res.kind).toBe("password");
    expect(res.status).toBe(200);
  });

  it("decides 200 password_pending_review without disclosing destination URL", () => {
    const res = decideRedirect({
      code: "flagged-pw",
      link: {
        ...activeLink,
        status: "pending_review",
        password_hash: "pbkdf2$hash",
      },
    });
    expect(res.kind).toBe("password_pending_review");
    expect(res.status).toBe(200);
    // @ts-expect-error verifying no url on password_pending_review
    expect(res.url).toBeUndefined();
  });

  it("decides 200 pending_review with destination URL for unprotected flagged link", () => {
    const res = decideRedirect({
      code: "flagged-unprotected",
      link: { ...activeLink, status: "pending_review" },
    });
    expect(res.kind).toBe("pending_review");
    expect(res.status).toBe(200);
    if (res.kind === "pending_review") {
      expect(res.url).toBe("https://example.com/target");
    }
  });
});

describe("redirect-decision: validatePostOrigin (Amendment A5)", () => {
  it("allows matching request host and public site url", () => {
    const req1 = new Request("https://marvedge.com/go/abc", {
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
    });
    expect(validatePostOrigin(req1, "https://marvedge.com")).toBe(true);

    const req2 = new Request("https://marvedge.com/go/abc", {
      headers: {
        host: "localhost:3000",
        origin: "https://marvedge.com",
      },
    });
    expect(validatePostOrigin(req2, "https://marvedge.com")).toBe(true);
  });

  it("rejects cross-origin requests", () => {
    const req = new Request("https://marvedge.com/go/abc", {
      headers: {
        host: "marvedge.com",
        origin: "https://evil-attacker.com",
      },
    });
    expect(validatePostOrigin(req, "https://marvedge.com")).toBe(false);
  });

  it("falls back to sec-fetch-site header", () => {
    const reqSame = new Request("https://marvedge.com/go/abc", {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(validatePostOrigin(reqSame)).toBe(true);

    const reqCross = new Request("https://marvedge.com/go/abc", {
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(validatePostOrigin(reqCross)).toBe(false);
  });

  it("rejects when no origin or sec-fetch-site is provided", () => {
    const req = new Request("https://marvedge.com/go/abc");
    expect(validatePostOrigin(req)).toBe(false);
  });

  it("handles Origin: null safely using Sec-Fetch-Site: same-origin", () => {
    const reqSame = new Request("http://localhost:3000/go/abc", {
      headers: { origin: "null", "sec-fetch-site": "same-origin" },
    });
    expect(validatePostOrigin(reqSame)).toBe(true);

    const reqCross = new Request("http://localhost:3000/go/abc", {
      headers: { origin: "null", "sec-fetch-site": "cross-site" },
    });
    expect(validatePostOrigin(reqCross)).toBe(false);
  });
});

describe("handleGoPostService (Native POST handler on /go/:code)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const createMockDb = (initialLinks: Record<string, any> = {}) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const links = new Map<string, any>(
      Object.entries(initialLinks).map(([k, v]) => [
        k,
        {
          ...v,
          targetHost: v.targetHost ?? v.target_host ?? null,
          expiresAt: v.expiresAt ?? v.expires_at ?? null,
          passwordHash: v.passwordHash ?? v.password_hash ?? null,
          creatorTokenHash: v.creatorTokenHash ?? v.creator_token_hash ?? null,
        },
      ]),
    );
    const clicks: string[] = [];

    const db = {
      clicks,
      shortLink: {
        findUnique: async ({ where }: { where: { code: string } }) =>
          links.has(where.code) ? { ...links.get(where.code) } : null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        update: async ({ where, data }: { where: { code: string }; data: any }) => {
          if (links.has(where.code)) {
            links.set(where.code, { ...links.get(where.code), ...data });
          }
          return links.get(where.code);
        },
      },
      blockedDomain: {
        findMany: async () => [{ domain: "malware.com" }],
      },
      auditLog: {
        create: async () => ({}),
      },
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join(" ");
        if (sql.includes("register_click")) {
          clicks.push(String(values[0]));
        }
        return 1;
      },
    };
    return db;
  };

  it("rejects cross-origin POST with 403", async () => {
    const body = new FormData();
    body.set("action", "continue");
    const req = new Request("https://marvedge.com/go/test-link", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://attacker.com",
      },
      body,
    });
    const db = createMockDb();
    const res = await handleGoPostService(req, "test-link", { db, req });
    expect(res.status).toBe(403);
  });

  it("handles action=continue for interstitial link, awaits click, and returns 302", async () => {
    const db = createMockDb({
      "pending-1": {
        code: "pending-1",
        url: "https://example.com/target",
        target_host: "example.com",
        status: "pending_review",
        expires_at: null,
        password_hash: null,
      },
    });

    const body = new FormData();
    body.set("action", "continue");
    const req = new Request("https://marvedge.com/go/pending-1", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
      body,
    });

    const res = await handleGoPostService(req, "pending-1", { db, req });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/target");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(db.clicks).toEqual(["pending-1"]);
  });

  it("handles action=unlock with correct password and returns 302", async () => {
    const pwHash = await hashPassword("super-secret");
    const db = createMockDb({
      "pw-link": {
        code: "pw-link",
        url: "https://example.com/secret-doc",
        target_host: "example.com",
        status: "active",
        expires_at: null,
        password_hash: pwHash,
      },
    });

    const body = new FormData();
    body.set("action", "unlock");
    body.set("password", "super-secret");
    const req = new Request("https://marvedge.com/go/pw-link", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
      body,
    });

    const res = await handleGoPostService(req, "pw-link", {
      db,
      req,
      rateLimitFn: async () => ({
        allowed: true,
        remaining: 5,
        retryAfter: 0,
      }),
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/secret-doc");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("handles action=unlock with wrong password and returns 401", async () => {
    const pwHash = await hashPassword("super-secret");
    const db = createMockDb({
      "pw-link": {
        code: "pw-link",
        url: "https://example.com/secret-doc",
        target_host: "example.com",
        status: "active",
        expires_at: null,
        password_hash: pwHash,
      },
    });

    const body = new FormData();
    body.set("action", "unlock");
    body.set("password", "wrong-password");
    const req = new Request("https://marvedge.com/go/pw-link", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
      body,
    });

    const res = await handleGoPostService(req, "pw-link", {
      db,
      req,
      rateLimitFn: async () => ({
        allowed: true,
        remaining: 5,
        retryAfter: 0,
      }),
    });

    expect(res.status).toBe(401);
    expect(res.headers.get("X-Attempts-Remaining")).toBe("5");
    expect(res.headers.get("X-Attempts-Limit")).toBe("3");
  });

  it("returns attemptsRemaining and maxAttempts on wrong password in resolveShortLinkService", async () => {
    const pwHash = await hashPassword("super-secret");
    const db = createMockDb({
      "pw-counter": {
        code: "pw-counter",
        url: "https://example.com/secret-doc",
        target_host: "example.com",
        status: "active",
        expires_at: null,
        password_hash: pwHash,
      },
    });

    const res = await resolveShortLinkService(
      { code: "pw-counter", password: "nope" },
      {
        db,
        req: new Request("https://marvedge.com/go/pw-counter"),
        rateLimitFn: async () => ({
          allowed: true,
          remaining: 2,
          retryAfter: 0,
        }),
      },
    );

    expect(res.status).toBe("wrong");
    if (res.status === "wrong") {
      expect(res.attemptsRemaining).toBe(2);
      expect(res.maxAttempts).toBe(3);
    }
  });

  it("records sanitized password access request and stays non-enumerating for missing links", async () => {
    const logged: Array<{ eventType: string; linkId: string | null; metadata?: unknown }> = [];
    const pwHash = await hashPassword("super-secret");
    const db = {
      ...createMockDb({
        "pw-req": {
          code: "pw-req",
          url: "https://example.com/secret",
          target_host: "example.com",
          status: "active",
          expires_at: null,
          password_hash: pwHash,
        },
      }),
      auditLog: {
        create: async ({ data }: { data: { eventType: string; linkId: string | null; metadata?: unknown } }) => {
          logged.push(data);
          return data;
        },
      },
    };

    const req = new Request("https://marvedge.com/go/pw-req", {
      method: "POST",
      headers: { host: "marvedge.com", origin: "https://marvedge.com" },
    });

    const okRes = await requestPasswordAccessService(
      { code: "pw-req", email: "Alice@Example.com", note: "Hi\nfrom Alice" },
      {
        db,
        req,
        rateLimitFn: async () => ({ allowed: true, remaining: 2, retryAfter: 0 }),
      },
    );
    expect(okRes.ok).toBe(true);
    expect(logged).toHaveLength(1);
    expect(logged[0]?.eventType).toBe("password.requested");
    expect(logged[0]?.linkId).toBe("pw-req");
    expect((logged[0]?.metadata as Record<string, unknown>)?.requester_email).toBe(
      "alice@example.com",
    );

    const badEmailRes = await requestPasswordAccessService(
      { code: "pw-req", email: "not-an-email" },
      {
        db,
        req,
        rateLimitFn: async () => ({ allowed: true, remaining: 2, retryAfter: 0 }),
      },
    );
    expect(badEmailRes.ok).toBe(false);
    expect(badEmailRes.error).toBe("invalid_email");

    const missingRes = await requestPasswordAccessService(
      { code: "does-not-exist", note: "test" },
      {
        db,
        req,
        rateLimitFn: async () => ({ allowed: true, remaining: 1, retryAfter: 0 }),
      },
    );
    expect(missingRes.ok).toBe(true);
    expect(logged).toHaveLength(1);
  });

  it("handles action=request_password and rate-limits excessive requests", async () => {
    const pwHash = await hashPassword("super-secret");
    const db = createMockDb({
      "pw-req-post": {
        code: "pw-req-post",
        url: "https://example.com/secret",
        target_host: "example.com",
        status: "active",
        expires_at: null,
        password_hash: pwHash,
      },
    });

    const makeReq = (email = "visitor@example.com") => {
      const body = new FormData();
      body.set("action", "request_password");
      body.set("requesterEmail", email);
      body.set("note", "Need access to slides");
      return new Request("https://marvedge.com/go/pw-req-post", {
        method: "POST",
        headers: { host: "marvedge.com", origin: "https://marvedge.com" },
        body,
      });
    };

    const invalidEmailRes = await handleGoPostService(makeReq("bad-email"), "pw-req-post", {
      db,
      rateLimitFn: async () => ({ allowed: true, remaining: 2, retryAfter: 0 }),
    });
    expect(invalidEmailRes.status).toBe(400);
    expect(invalidEmailRes.headers.get("X-Go-Error")).toBe("invalid_email");

    const okRes = await handleGoPostService(makeReq(), "pw-req-post", {
      db,
      rateLimitFn: async () => ({ allowed: true, remaining: 2, retryAfter: 0 }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("X-Go-Action")).toBe("request_password_sent");

    const limitedRes = await handleGoPostService(makeReq(), "pw-req-post", {
      db,
      rateLimitFn: async () => ({ allowed: false, remaining: 0, retryAfter: 1800 }),
    });
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("X-Go-Action")).toBe("request_password_error");
    expect(limitedRes.headers.get("Retry-After")).toBe("1800");
  });

  it("handles action=reset_password validation, unauthorized token, and valid creator reset", async () => {
    const { token, hash } = generateCreatorToken();
    const pwHash = await hashPassword("old-secret-1");
    const db = createMockDb({
      "pw-reset": {
        code: "pw-reset",
        url: "https://example.com/secret",
        target_host: "example.com",
        status: "disabled",
        expires_at: null,
        password_hash: pwHash,
        creator_token_hash: hash,
      },
    });

    const makeReq = (fields: Record<string, string>) => {
      const form = new FormData();
      form.set("action", "reset_password");
      for (const [k, v] of Object.entries(fields)) form.set(k, v);
      return new Request("https://marvedge.com/go/pw-reset", {
        method: "POST",
        headers: { host: "marvedge.com", origin: "https://marvedge.com" },
        body: form,
      });
    };

    const allowRl = async () => ({ allowed: true, remaining: 50, retryAfter: 0 });

    const mismatch = await handleGoPostService(
      makeReq({ creatorToken: token, newPassword: "new-password-1", confirmPassword: "different-password" }),
      "pw-reset",
      { db, rateLimitFn: allowRl },
    );
    expect(mismatch.status).toBe(400);
    expect(mismatch.headers.get("X-Go-Error")).toBe("password_mismatch");

    const badToken = await handleGoPostService(
      makeReq({
        creatorToken: "invalid-token",
        newPassword: "new-password-1",
        confirmPassword: "new-password-1",
      }),
      "pw-reset",
      { db, rateLimitFn: allowRl },
    );
    expect(badToken.status).toBe(401);
    expect(badToken.headers.get("X-Go-Error")).toBe("unauthorized");

    const validReset = await handleGoPostService(
      makeReq({
        creatorToken: token,
        newPassword: "new-password-1",
        confirmPassword: "new-password-1",
        reenable: "1",
      }),
      "pw-reset",
      { db, rateLimitFn: allowRl },
    );
    expect(validReset.status).toBe(200);
    expect(validReset.headers.get("X-Go-Action")).toBe("reset_password_ok");
  });

  it("renders Request Password and Forgot Password views on GET /go/[code]", async () => {
    const { GET } = await import("../../app/go/[code]/route");

    const reqRes = await GET(new Request("https://marvedge.com/go/abc123?view=request"), {
      params: Promise.resolve({ code: "abc123" }),
    });
    expect(reqRes.status).toBe(200);
    const reqHtml = await reqRes.text();
    expect(reqHtml).toContain("Request Password");
    expect(reqHtml).toContain('name="action" value="request_password"');
    expect(reqHtml).toContain('name="requesterEmail"');
    expect(reqHtml).toContain("Send Password Request");

    const forgotRes = await GET(new Request("https://marvedge.com/go/abc123?view=forgot"), {
      params: Promise.resolve({ code: "abc123" }),
    });
    expect(forgotRes.status).toBe(200);
    const forgotHtml = await forgotRes.text();
    expect(forgotHtml).toContain("Forgot Password?");
    expect(forgotHtml).toContain('name="action" value="reset_password"');
    expect(forgotHtml).toContain("Creator Management Key");
  });

  it("returns requester email and note in getLinkInfoService for authenticated creator", async () => {
    const { token, hash } = generateCreatorToken();
    const pwHash = await hashPassword("secret-pass-1");
    const createdAt = new Date("2026-12-29T05:00:00.000Z");
    const db = {
      ...createMockDb({
        "pw-info": {
          code: "pw-info",
          url: "https://example.com/secret",
          target_host: "example.com",
          status: "active",
          clicks: 3,
          createdAt,
          expires_at: null,
          password_hash: pwHash,
          creator_token_hash: hash,
          lastClickedAt: null,
        },
      }),
      auditLog: {
        findFirst: async () => null,
        count: async ({ where }: { where: { eventType: string } }) =>
          where.eventType === "password.requested" ? 1 : 0,
        findMany: async () => [
          {
            id: "req-1",
            metadata: { requester_email: "alice@example.com", note: "Need the deck" },
            createdAt,
          },
        ],
      },
    };

    const info = await getLinkInfoService(
      { code: "pw-info", creatorToken: token },
      {
        db,
        req: new Request("https://marvedge.com/"),
        rateLimitFn: async () => ({ allowed: true, remaining: 50, retryAfter: 0 }),
      },
    );

    expect(info.ok).toBe(true);
    if (info.ok) {
      expect(info.link.passwordRequestsCount).toBe(1);
      expect(info.link.passwordRequests).toEqual([
        {
          id: "req-1",
          email: "alice@example.com",
          note: "Need the deck",
          createdAt: "2026-12-29T05:00:00.000Z",
        },
      ]);
    }
  });

  it("handles action=continue on expired link and returns 410", async () => {
    const db = createMockDb({
      "exp-link": {
        code: "exp-link",
        url: "https://example.com/target",
        target_host: "example.com",
        status: "active",
        expires_at: new Date(Date.now() - 60000).toISOString(),
        password_hash: null,
      },
    });

    const body = new FormData();
    body.set("action", "continue");
    const req = new Request("https://marvedge.com/go/exp-link", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
      body,
    });

    const res = await handleGoPostService(req, "exp-link", { db, req });
    expect(res.status).toBe(410);
    expect(db.clicks).toHaveLength(0);
  });

  it("rate-limits action=continue POST requests and returns 429", async () => {
    const db = createMockDb({
      "flagged-link": {
        code: "flagged-link",
        url: "https://example.com/target",
        target_host: "example.com",
        status: "pending_review",
        expires_at: null,
        password_hash: null,
      },
    });

    const body = new FormData();
    body.set("action", "continue");
    const req = new Request("https://marvedge.com/go/flagged-link", {
      method: "POST",
      headers: {
        host: "marvedge.com",
        origin: "https://marvedge.com",
      },
      body,
    });

    const res = await handleGoPostService(req, "flagged-link", {
      db,
      req,
      rateLimitFn: async () => ({ allowed: false, remaining: 0, retryAfter: 42 }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(db.clicks).toHaveLength(0);
  });

  it("blocks redirect if stored DB URL has unsafe scheme or CRLF", async () => {
    const db = createMockDb({
      "bad-scheme": {
        code: "bad-scheme",
        url: "javascript:alert(1)",
        target_host: null,
        status: "active",
        expires_at: null,
        password_hash: null,
      },
    });

    const res = await resolveShortLinkService({ code: "bad-scheme" }, { db });
    expect(res.status).toBe("blocked");
    expect(db.clicks).toHaveLength(0);
  });

  it("fails closed (410 blocked) on redirect when blocklist DB check errors", async () => {
    const db = createMockDb({
      "ok-link": {
        code: "ok-link",
        url: "https://example.com/target",
        target_host: "example.com",
        status: "active",
        expires_at: null,
        password_hash: null,
      },
    });
    const failingDb = {
      ...db,
      blockedDomain: {
        findMany: async () => {
          throw new Error("db_error");
        },
      },
    };

    const res = await resolveShortLinkService({ code: "ok-link" }, { db: failingDb });
    expect(res.status).toBe("blocked");
    expect(db.clicks).toHaveLength(0);
  });

  it("returns branded 503 HTML page on GET /go/[code] when DB/salt throws (B0027)", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSalt = process.env.IP_HASH_SALT;
    const envMut = process.env as Record<string, string | undefined>;
    envMut.NODE_ENV = "production";
    delete envMut.IP_HASH_SALT;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const { GET } = await import("../../app/go/[code]/route");
      const req = new Request("https://marvedge.com/go/abc123zz", {
        headers: { "x-vercel-forwarded-for": "203.0.113.55" },
      });
      const res = await GET(req, { params: Promise.resolve({ code: "abc123zz" }) });
      expect(res.status).toBe(503);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("Retry-After")).toBe("60");
      const html = await res.text();
      expect(html).toContain("Service Temporarily Unavailable");
      expect(html).toContain("Marvedge");
    } finally {
      errSpy.mockRestore();
      envMut.NODE_ENV = prevNodeEnv;
      if (prevSalt !== undefined) envMut.IP_HASH_SALT = prevSalt;
      else delete envMut.IP_HASH_SALT;
    }
  });
});
