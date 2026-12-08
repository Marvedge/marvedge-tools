import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool, type PoolConfig } from "pg";

const globalForPrisma = globalThis as unknown as {
  __marvedgePgPool?: Pool;
  __marvedgePrismaClient?: PrismaClient;
};

function buildPoolConfig(connectionString: string): PoolConfig {
  let ssl: PoolConfig["ssl"];
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLocal && sslMode !== "disable" && sslMode !== "no-verify") {
      // Neon PostgreSQL requires TLS; verify server certificate by default.
      ssl = { rejectUnauthorized: true };
    }
  } catch {
    throw new Error("Invalid DATABASE_URL format");
  }

  return {
    connectionString,
    ...(ssl ? { ssl } : {}),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  };
}

export function getPgPool(): Pool {
  if (globalForPrisma.__marvedgePgPool) {
    return globalForPrisma.__marvedgePgPool;
  }

  const connectionString = process.env["DATABASE_URL"]?.trim();
  if (!connectionString) {
    throw new Error("Missing DATABASE_URL server environment variable");
  }

  const pool = new Pool(buildPoolConfig(connectionString));
  pool.on("error", () => {
    console.error(JSON.stringify({ event: "postgres_pool_error" }));
  });

  if (process.env["NODE_ENV"] !== "production") {
    globalForPrisma.__marvedgePgPool = pool;
  }

  return pool;
}

export function getPrismaClient(): PrismaClient {
  if (globalForPrisma.__marvedgePrismaClient) {
    return globalForPrisma.__marvedgePrismaClient;
  }

  const pool = getPgPool();
  const adapter = new PrismaPg(pool);
  const client = new PrismaClient({ adapter });

  if (process.env["NODE_ENV"] !== "production") {
    globalForPrisma.__marvedgePrismaClient = client;
  }

  return client;
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const obj = err as { code?: unknown; cause?: { code?: unknown } };
  return (
    obj.code === "P2002" ||
    obj.code === "23505" ||
    obj.cause?.code === "23505"
  );
}
