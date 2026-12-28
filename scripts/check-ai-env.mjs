#!/usr/bin/env node
/**
 * Safe environment variable presence checker for Marvedge AI Gateway.
 * Reports ONLY variable names and SET/MISSING status. NEVER prints secret values.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function parseEnvKeyNames(content) {
  const present = new Set();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim();
    }
    if (key && val.length > 0) {
      present.add(key);
    }
  }
  return present;
}

export function evaluateEnvKeys(presentKeys, targetMode = "status") {
  const has = (k) => presentKeys.has(k);
  const hasProvider =
    has("OPENAI_API_KEY") ||
    has("LOVABLE_API_KEY") ||
    has("GEMINI_API_KEY") ||
    has("GOOGLE_GENERATIVE_AI_API_KEY");
  const hasDatabase = has("DATABASE_URL");
  const hasSalt = has("IP_HASH_SALT");

  const checks = [
    { group: "Mode", name: "AI_GATEWAY_MODE", present: has("AI_GATEWAY_MODE") },
    { group: "Mode", name: "AI_MOCK_MODE", present: has("AI_MOCK_MODE") },
    { group: "Mode", name: "AI_PREVIEW_MODE", present: has("AI_PREVIEW_MODE") },
    { group: "Providers", name: "AI_PROVIDER", present: has("AI_PROVIDER") },
    { group: "Providers", name: "OPENAI_API_KEY", present: has("OPENAI_API_KEY") },
    { group: "Providers", name: "LOVABLE_API_KEY", present: has("LOVABLE_API_KEY") },
    { group: "Providers", name: "GEMINI_API_KEY", present: has("GEMINI_API_KEY") },
    {
      group: "Providers",
      name: "GOOGLE_GENERATIVE_AI_API_KEY",
      present: has("GOOGLE_GENERATIVE_AI_API_KEY"),
    },
    { group: "Database", name: "DATABASE_URL", present: has("DATABASE_URL") },
    { group: "Security", name: "IP_HASH_SALT", present: has("IP_HASH_SALT") },
    { group: "Security", name: "AI_VISITOR_SECRET", present: has("AI_VISITOR_SECRET") },
    { group: "Security", name: "PUBLIC_SITE_URL", present: has("PUBLIC_SITE_URL") },
    { group: "Security", name: "AI_BOT_PROTECTION_MODE", present: has("AI_BOT_PROTECTION_MODE") },
    { group: "Security", name: "TURNSTILE_SECRET_KEY", present: has("TURNSTILE_SECRET_KEY") },
    {
      group: "Security",
      name: "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
      present: has("NEXT_PUBLIC_TURNSTILE_SITE_KEY"),
    },
    { group: "Security", name: "TURNSTILE_SITE_KEY", present: has("TURNSTILE_SITE_KEY") },
    { group: "Limits", name: "AI_DAILY_SPEND_CAP_USD", present: has("AI_DAILY_SPEND_CAP_USD") },
    {
      group: "Limits",
      name: "AI_SPEND_ALERT_WARNING_PCT",
      present: has("AI_SPEND_ALERT_WARNING_PCT"),
    },
    { group: "Admin", name: "ADMIN_API_KEY", present: has("ADMIN_API_KEY") },
    { group: "Cron", name: "CRON_SECRET", present: has("CRON_SECRET") },
    {
      group: "Alerts",
      name: "AI_SPEND_ALERT_WEBHOOK_URL",
      present: has("AI_SPEND_ALERT_WEBHOOK_URL"),
    },
    {
      group: "Retention",
      name: "AI_USAGE_RETENTION_DAYS",
      present: has("AI_USAGE_RETENTION_DAYS"),
    },
    {
      group: "Limits",
      name: "AI_RATE_LIMIT_VISITOR_PER_MIN",
      present: has("AI_RATE_LIMIT_VISITOR_PER_MIN"),
    },
    {
      group: "Limits",
      name: "AI_RATE_LIMIT_VISITOR_PER_HOUR",
      present: has("AI_RATE_LIMIT_VISITOR_PER_HOUR"),
    },
    { group: "Limits", name: "AI_RATE_LIMIT_IP_PER_MIN", present: has("AI_RATE_LIMIT_IP_PER_MIN") },
    { group: "Limits", name: "AI_RATE_LIMIT_IP_PER_HOUR", present: has("AI_RATE_LIMIT_IP_PER_HOUR") },
    {
      group: "Limits",
      name: "AI_RATE_LIMIT_COOKIELESS_PER_MIN",
      present: has("AI_RATE_LIMIT_COOKIELESS_PER_MIN"),
    },
    { group: "Timeouts", name: "AI_TIMEOUT_TEXT_MS", present: has("AI_TIMEOUT_TEXT_MS") },
    {
      group: "Timeouts",
      name: "AI_TIMEOUT_TRANSCRIPTION_MS",
      present: has("AI_TIMEOUT_TRANSCRIPTION_MS"),
    },
    {
      group: "Timeouts",
      name: "AI_TIMEOUT_VISION_MS",
      present: has("AI_TIMEOUT_VISION_MS"),
    },
    { group: "Timeouts", name: "AI_TIMEOUT_SPEECH_MS", present: has("AI_TIMEOUT_SPEECH_MS") },
    {
      group: "Voiceover",
      name: "ENABLE_PUBLIC_VOICEOVER",
      present: has("ENABLE_PUBLIC_VOICEOVER"),
    },
    { group: "Voiceover", name: "VOICEOVER_PROVIDER", present: has("VOICEOVER_PROVIDER") },
    { group: "Voiceover", name: "VOICEOVER_PIPER_URL", present: has("VOICEOVER_PIPER_URL") },
  ];

  const missingProductionRequirements = [];
  if (!hasProvider) {
    missingProductionRequirements.push(
      "ONE_OF(OPENAI_API_KEY, LOVABLE_API_KEY, GEMINI_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY)",
    );
  }
  if (!has("DATABASE_URL")) missingProductionRequirements.push("DATABASE_URL");
  if (!hasSalt) missingProductionRequirements.push("IP_HASH_SALT");
  if (!has("PUBLIC_SITE_URL")) missingProductionRequirements.push("PUBLIC_SITE_URL");

  const hasTurnstileSecret = has("TURNSTILE_SECRET_KEY");
  const hasTurnstileSite = has("NEXT_PUBLIC_TURNSTILE_SITE_KEY") || has("TURNSTILE_SITE_KEY");
  if (hasTurnstileSecret && !hasTurnstileSite) {
    missingProductionRequirements.push(
      "NEXT_PUBLIC_TURNSTILE_SITE_KEY (required when TURNSTILE_SECRET_KEY is set)",
    );
  }
  if (hasTurnstileSite && !hasTurnstileSecret) {
    missingProductionRequirements.push(
      "TURNSTILE_SECRET_KEY (required when a Turnstile site key is set)",
    );
  }

  const recommendedProductionVariables = [];
  if (!has("ADMIN_API_KEY")) recommendedProductionVariables.push("ADMIN_API_KEY");
  if (!has("CRON_SECRET")) recommendedProductionVariables.push("CRON_SECRET");
  if (!has("AI_SPEND_ALERT_WEBHOOK_URL")) {
    recommendedProductionVariables.push("AI_SPEND_ALERT_WEBHOOK_URL");
  }
  if (!hasTurnstileSecret) recommendedProductionVariables.push("TURNSTILE_SECRET_KEY");

  const ok =
    targetMode === "production"
      ? missingProductionRequirements.length === 0
      : true;

  return {
    ok,
    hasProvider,
    hasDatabase,
    hasSalt,
    missingProductionRequirements,
    recommendedProductionVariables,
    checks,
  };
}

function main() {
  const strictProd = process.argv.includes("--production");
  const cwd = process.cwd();
  const envLocalPath = resolve(cwd, ".env.local");

  const presentKeys = new Set();
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string" && v.trim().length > 0) {
      presentKeys.add(k);
    }
  }

  const hasEnvLocal = existsSync(envLocalPath);
  if (hasEnvLocal) {
    const fileKeys = parseEnvKeyNames(readFileSync(envLocalPath, "utf8"));
    for (const k of fileKeys) presentKeys.add(k);
  }

  const result = evaluateEnvKeys(presentKeys, strictProd ? "production" : "status");

  console.log(`Marvedge AI Gateway Environment Check (.env.local present: ${hasEnvLocal})`);
  console.log("Note: Values are NEVER read into output or printed.\n");

  for (const item of result.checks) {
    console.log(`  [${item.present ? "SET    " : "MISSING"}] ${item.group.padEnd(10)} ${item.name}`);
  }

  console.log("");
  if (result.missingProductionRequirements.length > 0) {
    console.log(
      `Missing for production live mode: ${result.missingProductionRequirements.join(", ")}`,
    );
  } else {
    console.log("All production live mode requirements are SET.");
  }

  if (result.recommendedProductionVariables.length > 0) {
    console.log(
      `Recommended for production operations: ${result.recommendedProductionVariables.join(", ")}`,
    );
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("check-ai-env.mjs");

if (isDirectExecution) {
  main();
}
