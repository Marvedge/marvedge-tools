import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATION_PATH = join(
  process.cwd(),
  "supabase",
  "migrations",
  "202611300001_abuse_protection_schema.sql",
);

describe("T-00036 migration SQL invariants", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf-8");

  const newTables = [
    "blocklist_entries",
    "blocklist_sync_runs",
    "abuse_reports",
    "moderation_actions",
    "audit_log",
  ];

  it("enables RLS and revokes PUBLIC/anon/authenticated on every new table", () => {
    for (const table of newTables) {
      expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC;`);
      expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM anon;`);
      expect(sql).toContain(`REVOKE ALL ON TABLE public.${table} FROM authenticated;`);
    }
  });

  it("enforces append-only constraints on audit_log (no UPDATE/DELETE grant + trigger)", () => {
    const sqlWithoutLineComments = sql.replace(/--.*$/gm, "");
    expect(sqlWithoutLineComments).toContain(
      "GRANT SELECT, INSERT ON TABLE public.audit_log TO service_role;",
    );
    expect(sqlWithoutLineComments).not.toMatch(/GRANT[^;]*UPDATE[^;]*ON TABLE public\.audit_log/i);
    expect(sqlWithoutLineComments).not.toMatch(/GRANT[^;]*DELETE[^;]*ON TABLE public\.audit_log/i);
    expect(sqlWithoutLineComments).toContain("BEFORE UPDATE OR DELETE ON public.audit_log");
    expect(sqlWithoutLineComments).toContain("prevent_audit_log_mutation()");
  });

  it("includes required unique/dedupe constraints and CHECK constraints", () => {
    expect(sql).toContain("CONSTRAINT blocklist_entries_type_val_source_unique UNIQUE");
    expect(sql).toContain("CONSTRAINT abuse_reports_dedupe_day_unique UNIQUE");
    expect(sql).toContain("pg_column_size(metadata) <= 4096");
    expect(sql).toContain("report_count integer NOT NULL DEFAULT 0");
  });

  it("pins search_path = public on functions and restricts cleanup_rate_limits_batch to service_role", () => {
    expect(sql).toContain("SET search_path = public");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM PUBLIC;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM anon;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.cleanup_rate_limits_batch(int, int) FROM authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.cleanup_rate_limits_batch(int, int) TO service_role;");
  });

  it("documents rollback notes", () => {
    expect(sql).toContain("Rollback Notes");
    expect(sql).toContain("DROP TABLE IF EXISTS public.audit_log;");
  });
});
