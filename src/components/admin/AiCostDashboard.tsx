"use client";

import { useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { AiCostDashboardData, RecentEventFilter } from "@/lib/ai/dashboard.server";

export function AiCostDashboard({ authConfigured }: { authConfigured: boolean }) {
  const [adminKey, setAdminKey] = useState("");
  const [unlockedKey, setUnlockedKey] = useState<string | null>(null);
  const [dayUtc, setDayUtc] = useState(() => new Date().toISOString().slice(0, 10));
  const [filter, setFilter] = useState<RecentEventFilter>("all_failures");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [data, setData] = useState<AiCostDashboardData | null>(null);

  const fetchMetrics = async (
    keyToUse: string,
    opts?: { nextDay?: string; nextPage?: number; nextFilter?: RecentEventFilter },
  ) => {
    const targetDay = opts?.nextDay ?? dayUtc;
    const targetPage = opts?.nextPage ?? page;
    const targetFilter = opts?.nextFilter ?? filter;

    setBusy(true);
    setErr(null);

    try {
      const qs = new URLSearchParams({
        day: targetDay,
        page: String(targetPage),
        pageSize: "20",
        filter: targetFilter,
      });
      const res = await fetch(`/api/admin/ai/costs?${qs.toString()}`, {
        method: "GET",
        headers: {
          "x-admin-api-key": keyToUse,
        },
        cache: "no-store",
      });

      const payload = (await res.json()) as {
        ok?: boolean;
        dashboard?: AiCostDashboardData;
        error?: { code?: string; message?: string };
      };

      if (!res.ok || !payload.ok || !payload.dashboard) {
        if (res.status === 401 || res.status === 500) {
          setUnlockedKey(null);
          setData(null);
        }
        setErr(payload.error?.message || `Failed to load AI cost data (${res.status}).`);
        return;
      }

      setUnlockedKey(keyToUse);
      setData(payload.dashboard);
    } catch {
      setErr("Unable to reach AI cost accounting endpoint.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = adminKey.trim();
    if (!trimmed) {
      setErr("Enter the server admin API key to continue.");
      return;
    }
    setPage(1);
    await fetchMetrics(trimmed, { nextPage: 1 });
  };

  const handleLock = () => {
    setUnlockedKey(null);
    setAdminKey("");
    setData(null);
    setErr(null);
  };

  if (!authConfigured) {
    return (
      <section
        aria-label="Admin authentication unconfigured"
        className="mx-auto max-w-2xl rounded-3xl border border-[#D95338]/40 bg-[#FFFFFF] p-8 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <ShieldAlert className="h-6 w-6 text-[#9F2D18] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="grid gap-2">
            <h1 className="text-xl font-bold text-[#000000]">
              Admin Access Control Not Configured
            </h1>
            <p className="text-sm text-[#4A4740]">
              The AI cost dashboard is disabled because <code className="rounded bg-[#FAF7F0] px-1.5 py-0.5 font-mono text-xs">ADMIN_API_KEY</code> is not configured on the server. Configure a strong server-side key to enable authenticated read-only access.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (!unlockedKey || !data) {
    return (
      <section
        aria-label="Admin cost dashboard authentication"
        className="mx-auto max-w-lg rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-8 shadow-sm grid gap-5"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#000000] text-white shrink-0">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-xl font-bold text-[#000000]">
              AI Gateway Cost Dashboard
            </h1>
            <p className="text-xs text-[#4A4740] mt-1">
              Protected operational metrics. Authenticate using the server-configured admin API key.
            </p>
          </div>
        </div>

        <form onSubmit={handleUnlock} className="grid gap-4">
          <label className="grid gap-1.5 text-sm">
            <span className="font-semibold text-[#000000]">Admin API Key</span>
            <input
              type="password"
              autoComplete="off"
              aria-label="Admin API Key"
              value={adminKey}
              onChange={(e) => setAdminKey(e.target.value)}
              placeholder="Enter ADMIN_API_KEY"
              className="w-full rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-2.5 text-sm text-[#000000] focus-visible:border-[#000000] focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7895B2]"
            />
          </label>

          {err && (
            <p
              role="alert"
              className="rounded-xl border border-[#D95338]/30 bg-[#D95338]/10 px-3.5 py-2.5 text-xs font-medium text-[#9F2D18]"
            >
              {err}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="btn-primary inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{busy ? "Verifying…" : "Unlock Cost Dashboard"}</span>
          </button>
        </form>
      </section>
    );
  }

  return (
    <div className="grid gap-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-[#D6CCB5] bg-[#FFFFFF] p-6">
        <div>
          <h1 className="text-2xl font-bold text-[#000000]">AI Gateway Cost &amp; Spend Ledger</h1>
          <p className="text-xs text-[#4A4740] mt-1">
            Read-only metrics for <span className="font-mono font-semibold">{data.dayUtc} (UTC)</span> · Last refreshed{" "}
            <span className="font-mono">{data.generatedAtUtc} (UTC)</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs font-semibold text-[#000000]">
            <span>UTC Day</span>
            <input
              type="date"
              aria-label="UTC Day"
              value={dayUtc}
              onChange={(e) => {
                const nextDay = e.target.value;
                setDayUtc(nextDay);
                setPage(1);
                void fetchMetrics(unlockedKey, { nextDay, nextPage: 1 });
              }}
              className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-1.5 text-xs font-mono"
            />
          </label>

          <button
            type="button"
            disabled={busy}
            onClick={() => void fetchMetrics(unlockedKey)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D6CCB5] bg-[#FAF7F0] px-3.5 py-1.5 text-xs font-semibold text-[#000000] hover:border-[#7895B2] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleLock}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#000000] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Lock</span>
          </button>
        </div>
      </div>

      {err && (
        <p
          role="alert"
          className="rounded-2xl border border-[#D95338]/30 bg-[#D95338]/10 px-4 py-3 text-sm font-medium text-[#9F2D18]"
        >
          {err}
        </p>
      )}

      {/* Spend Alert Banner */}
      <div
        role="status"
        data-testid="spend-alert-banner"
        className={`flex items-start gap-3 rounded-2xl border p-4 text-xs ${
          data.alert.level === "critical"
            ? "border-[#D95338]/40 bg-[#D95338]/10 text-[#9F2D18]"
            : data.alert.level === "warning"
              ? "border-amber-400/60 bg-amber-50 text-amber-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
        }`}
      >
        {data.alert.level === "ok" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        )}
        <div className="grid gap-1">
          <span className="font-bold uppercase tracking-wider">
            Spend Alert Status: {data.alert.level}
          </span>
          <span>{data.alert.message}</span>
          <span className="text-[11px] opacity-80">
            Warning thresholds: {data.alert.warningThresholdsPct.join("%, ")}% · Evaluated{" "}
            {data.alert.evaluatedAtUtc} (UTC)
          </span>
        </div>
      </div>

      {/* Top Budget & Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#4A4740]">
            Real Spend vs Daily Cap
          </span>
          <span data-testid="kpi-spend-cap" className="text-2xl font-bold text-[#000000] font-mono">
            {data.budget.spentUsd} / {data.budget.capUsd}
          </span>
          <span className="text-xs text-[#4A4740]">
            Utilization: {data.alert.utilizationPct.toFixed(1)}% (incl. reserves)
          </span>
        </div>

        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#4A4740]">
            Remaining &amp; Reserved
          </span>
          <span data-testid="kpi-remaining" className="text-2xl font-bold text-[#000000] font-mono">
            {data.budget.remainingUsd}
          </span>
          <span className="text-xs text-[#4A4740]">
            Active reserved: <span className="font-mono">{data.budget.reservedUsd}</span>
          </span>
        </div>

        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#4A4740]">
            Requests (Success / Fail / Mock)
          </span>
          <span data-testid="kpi-requests" className="text-2xl font-bold text-[#000000] font-mono">
            {data.summary.totalRequests} total
          </span>
          <span className="text-xs text-[#4A4740]">
            {data.summary.successfulRealRequests} real OK · {data.summary.failedRequests} blocked/failed ·{" "}
            {data.summary.mockRequests} simulated mock
          </span>
        </div>

        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#4A4740]">
            Pricing &amp; Mock Separation
          </span>
          <span className="text-xs text-[#1F2937]">
            Actual priced: <strong className="font-mono">{data.summary.actualPricedUsd}</strong>
          </span>
          <span className="text-xs text-[#1F2937]">
            Estimated: <strong className="font-mono">{data.summary.estimatedOnlyUsd}</strong> · Unknown:{" "}
            <strong className="font-mono">{data.summary.unknownPricingUsd}</strong> ({data.summary.unknownPricingCount})
          </span>
          <span className="text-xs text-[#4A4740]">
            Simulated mock spend: <strong className="font-mono">{data.summary.mockCostUsd}</strong> (not real spend)
          </span>
        </div>
      </div>

      {/* Breakdowns */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#000000]">
            By Provider (Real vs Mock Separated)
          </h2>
          {data.breakdowns.byProvider.length === 0 ? (
            <p className="text-xs text-[#4A4740]">No AI gateway requests recorded for {data.dayUtc} (UTC).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D6CCB5] text-[#4A4740]">
                    <th className="py-1.5 pr-3">Provider</th>
                    <th className="py-1.5 pr-3">Mode</th>
                    <th className="py-1.5 pr-3">Requests</th>
                    <th className="py-1.5">Recorded Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {data.breakdowns.byProvider.map((row) => (
                    <tr key={`${row.key}-${row.isMock}`} className="border-b border-[#FAF7F0]">
                      <td className="py-1.5 pr-3 font-mono font-semibold">{row.key}</td>
                      <td className="py-1.5 pr-3">{row.isMock ? "Simulated Mock" : "Live Provider"}</td>
                      <td className="py-1.5 pr-3 font-mono">{row.count}</td>
                      <td className="py-1.5 font-mono">
                        {row.isMock ? "$0.00 (mock)" : row.estimatedCostUsd}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#000000]">
            By Operation (Live vs Mock Separated)
          </h2>
          {data.breakdowns.byOperation.length === 0 ? (
            <p className="text-xs text-[#4A4740]">No operation metrics recorded for {data.dayUtc} (UTC).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D6CCB5] text-[#4A4740]">
                    <th className="py-1.5 pr-3">Operation</th>
                    <th className="py-1.5 pr-3">Live</th>
                    <th className="py-1.5 pr-3">Mock</th>
                    <th className="py-1.5">Real Cost Sum</th>
                  </tr>
                </thead>
                <tbody>
                  {data.breakdowns.byOperation.map((row) => (
                    <tr key={row.key} className="border-b border-[#FAF7F0]">
                      <td className="py-1.5 pr-3 font-mono font-semibold">{row.key}</td>
                      <td className="py-1.5 pr-3 font-mono">{row.realCount ?? row.count}</td>
                      <td className="py-1.5 pr-3 font-mono">{row.mockCount ?? 0}</td>
                      <td className="py-1.5 font-mono">{row.estimatedCostUsd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Paginated Failures & Timeouts */}
      <div className="rounded-2xl border border-[#D6CCB5] bg-[#FFFFFF] p-5 grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-[#000000]">
              Recent Failures, Rejections &amp; Timeouts ({data.recentFailures.totalCount})
            </h2>
            <p className="text-xs text-[#4A4740]">
              Privacy-safe audit summary with UTC timestamps; prompts, raw IPs, and visitor IDs are excluded.
            </p>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-[#000000]">
            <span>Filter</span>
            <select
              aria-label="Filter recent events"
              value={filter}
              onChange={(e) => {
                const nextFilter = e.target.value as RecentEventFilter;
                setFilter(nextFilter);
                setPage(1);
                void fetchMetrics(unlockedKey, { nextFilter, nextPage: 1 });
              }}
              className="rounded-xl border border-[#D6CCB5] bg-[#FAF7F0] px-2.5 py-1.5 text-xs"
            >
              <option value="all_failures">All failures &amp; blocks</option>
              <option value="provider_errors">Provider errors &amp; timeouts</option>
              <option value="timeouts">Timeouts only</option>
            </select>
          </label>
        </div>

        {data.recentFailures.items.length === 0 ? (
          <p className="text-xs text-[#4A4740] py-4 text-center">
            No failures or timeouts recorded for {data.dayUtc} (UTC).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#D6CCB5] text-[#4A4740]">
                  <th className="py-1.5 pr-3">Time (UTC)</th>
                  <th className="py-1.5 pr-3">Outcome</th>
                  <th className="py-1.5 pr-3">Provider / Model</th>
                  <th className="py-1.5 pr-3">Operation / Tool</th>
                  <th className="py-1.5 pr-3">Cost Status</th>
                  <th className="py-1.5">Duration</th>
                </tr>
              </thead>
              <tbody>
                {data.recentFailures.items.map((item) => (
                  <tr key={item.requestId} className="border-b border-[#FAF7F0]">
                    <td className="py-1.5 pr-3 font-mono whitespace-nowrap">
                      {item.createdAtUtc} (UTC)
                    </td>
                    <td className="py-1.5 pr-3 font-mono font-semibold text-[#9F2D18]">
                      {item.outcome}
                    </td>
                    <td className="py-1.5 pr-3 font-mono">
                      {item.provider} / {item.model}
                    </td>
                    <td className="py-1.5 pr-3 font-mono">
                      {item.operation} · {item.tool}
                    </td>
                    <td className="py-1.5 pr-3 font-mono">
                      {item.costStatus} ({item.estimatedCostUsd})
                    </td>
                    <td className="py-1.5 font-mono">
                      {item.durationMs !== null ? `${item.durationMs}ms` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-[#4A4740]">
          <span>
            Page {data.recentFailures.page} of {data.recentFailures.totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || data.recentFailures.page <= 1}
              onClick={() => {
                const nextPage = Math.max(1, data.recentFailures.page - 1);
                setPage(nextPage);
                void fetchMetrics(unlockedKey, { nextPage });
              }}
              className="rounded-lg border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1 font-semibold text-[#000000] cursor-pointer disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={busy || data.recentFailures.page >= data.recentFailures.totalPages}
              onClick={() => {
                const nextPage = Math.min(data.recentFailures.totalPages, data.recentFailures.page + 1);
                setPage(nextPage);
                void fetchMetrics(unlockedKey, { nextPage });
              }}
              className="rounded-lg border border-[#D6CCB5] bg-[#FAF7F0] px-3 py-1 font-semibold text-[#000000] cursor-pointer disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
