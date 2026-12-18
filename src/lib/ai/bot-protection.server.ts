import "server-only";

import { validatePostOrigin } from "@/lib/links/redirect-decision";
import { AiGatewayError } from "./errors";
import { isProductionStrictSecurity, type AiRequestIdentity } from "./identity.server";

export type BotProtectionMode = "auto" | "turnstile" | "origin_only" | "disabled";

export interface BotCheckInput {
  identity: AiRequestIdentity;
  botToken?: string;
  honeypot?: string;
  fetchFn?: typeof fetch;
  isMockMode?: boolean;
}

export function getBotProtectionConfig(): {
  mode: BotProtectionMode;
  turnstileSecretKey?: string;
  turnstileSiteKey?: string;
  required: boolean;
  misconfigured: boolean;
} {
  const rawMode = (process.env["AI_BOT_PROTECTION_MODE"] || "auto").toLowerCase();
  const mode: BotProtectionMode =
    rawMode === "turnstile" || rawMode === "origin_only" || rawMode === "disabled"
      ? rawMode
      : "auto";

  const turnstileSecretKey = process.env["TURNSTILE_SECRET_KEY"]?.trim() || undefined;
  const turnstileSiteKey =
    process.env["NEXT_PUBLIC_TURNSTILE_SITE_KEY"]?.trim() ||
    process.env["TURNSTILE_SITE_KEY"]?.trim() ||
    undefined;

  const turnstileActive =
    mode === "turnstile" || (mode === "auto" && Boolean(turnstileSecretKey));
  const misconfigured = turnstileActive && (!turnstileSecretKey || !turnstileSiteKey);

  return {
    mode,
    turnstileSecretKey,
    turnstileSiteKey,
    required: turnstileActive,
    misconfigured,
  };
}

const KNOWN_AUTOMATION_UA_REGEX = /^(curl|wget|python-requests|httpx|axios|go-http-client|scrapy|bot|spider)\b/i;

export async function verifyBotProtection(input: BotCheckInput): Promise<void> {
  const cfg = getBotProtectionConfig();

  if (cfg.mode === "disabled") {
    if (isProductionStrictSecurity()) {
      throw new AiGatewayError(
        "misconfigured",
        "Bot protection cannot be disabled in production.",
      );
    }
    return;
  }

  // 1. Honeypot trap (hidden field must remain empty)
  if (input.honeypot && input.honeypot.trim().length > 0) {
    throw new AiGatewayError("bot_blocked", "Automated request rejected.");
  }

  // 2. Origin / Sec-Fetch-Site verification when Request headers are available
  const req = input.identity.request;
  if (req) {
    const origin = req.headers.get("origin");
    const secFetchSite = req.headers.get("sec-fetch-site");
    const publicSiteUrl = process.env["PUBLIC_SITE_URL"];

    if (origin || secFetchSite) {
      if (!validatePostOrigin(req, publicSiteUrl)) {
        throw new AiGatewayError(
          "bot_blocked",
          "Cross-origin requests to AI endpoints are not permitted.",
        );
      }
    } else if (isProductionStrictSecurity()) {
      // In strict production, require either same-origin headers or an active Turnstile verification token
      if (!cfg.required) {
        throw new AiGatewayError(
          "bot_blocked",
          "Missing request origin verification headers.",
        );
      }
    }

    // Reject obvious headless CLI scraping UAs when running on public browser endpoints in strict mode
    const ua = req.headers.get("user-agent") || "";
    if (
      isProductionStrictSecurity() &&
      !cfg.required &&
      (!ua.trim() || KNOWN_AUTOMATION_UA_REGEX.test(ua.trim()))
    ) {
      throw new AiGatewayError(
        "bot_blocked",
        "Automated clients are blocked on this public endpoint.",
      );
    }
  } else if (isProductionStrictSecurity() && !cfg.required) {
    throw new AiGatewayError(
      "bot_blocked",
      "Unable to verify request origin.",
    );
  }

  // 3. Require at least one verifiable client identifier in strict production (signed visitor cookie or trusted IP)
  if (
    isProductionStrictSecurity() &&
    !input.identity.hadValidVisitorCookie &&
    !input.identity.ipHash
  ) {
    throw new AiGatewayError(
      "bot_blocked",
      "Session verification required. Please refresh the page and try again.",
    );
  }

  // 4. Turnstile verification if active
  if (cfg.required) {
    if (!cfg.turnstileSecretKey) {
      throw new AiGatewayError(
        "misconfigured",
        "Bot verification provider secret is not configured.",
      );
    }

    if (!cfg.turnstileSiteKey && (isProductionStrictSecurity() || !input.isMockMode)) {
      throw new AiGatewayError(
        "misconfigured",
        "Bot verification is required, but no public Turnstile site key is configured.",
      );
    }

    const token = input.botToken?.trim();
    if (!token) {
      throw new AiGatewayError(
        "bot_blocked",
        "Human verification check is required before running AI tools.",
      );
    }

    await verifyTurnstileToken({
      secretKey: cfg.turnstileSecretKey,
      token,
      remoteIp: input.identity.rawIp ?? undefined,
      fetchFn: input.fetchFn ?? fetch,
    });
  }
}

async function verifyTurnstileToken(params: {
  secretKey: string;
  token: string;
  remoteIp?: string;
  fetchFn: typeof fetch;
}): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const form = new URLSearchParams();
    form.set("secret", params.secretKey);
    form.set("response", params.token);
    if (params.remoteIp) {
      form.set("remoteip", params.remoteIp);
    }

    const res = await params.fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new AiGatewayError(
        "bot_blocked",
        "Human verification check could not be completed. Please try again.",
      );
    }

    const json = (await res.json()) as { success?: boolean };
    if (!json.success) {
      throw new AiGatewayError(
        "bot_blocked",
        "Human verification failed. Please complete the check and retry.",
      );
    }
  } catch (err) {
    if (err instanceof AiGatewayError) throw err;
    throw new AiGatewayError(
      "bot_blocked",
      "Human verification timed out or failed. Please try again.",
      { cause: err },
    );
  } finally {
    clearTimeout(timer);
  }
}
