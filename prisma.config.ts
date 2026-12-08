import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

// Load .env.local first (Next.js convention), then fallback to .env
if (existsSync(".env.local")) {
  loadDotenv({ path: ".env.local" });
}
if (existsSync(".env")) {
  loadDotenv({ path: ".env" });
}

const databaseUrl = process.env["DATABASE_URL"]?.trim();

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  ...(databaseUrl
    ? {
        datasource: {
          url: databaseUrl,
        },
      }
    : {}),
});
