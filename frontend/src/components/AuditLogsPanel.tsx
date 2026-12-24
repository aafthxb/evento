"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { PaginationBar } from "@/components/PaginationBar";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  adminLogsApi,
  ApiError,
  getAccessToken,
  type AuditLogEntry,
} from "@/lib/api";
import { canViewAuditLogs } from "@/lib/permissions";

function getActionBadgeClass(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes("delete") || lower.includes("remove") || lower.includes("reject")) {
    return "bg-status-danger-bg text-status-danger border-status-danger/20";
  }
  if (lower.includes("approve") || lower.includes("verify") || lower.includes("publish") || lower.includes("checkin")) {
    return "bg-status-live-bg text-status-live border-status-live/20";
  }
  if (lower.includes("submit") || lower.includes("handover") || lower.includes("assign")) {
    return "bg-status-warning-bg text-status-warning border-status-warning/20";
  }
  return "bg-primary-container/80 text-primary border-primary/20";
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatMetadataEntries(meta: Record<string, unknown> | undefined): string[] {
  if (!meta) return [];
  const entries: string[] = [];
  for (const [key, val] of Object.entries(meta)) {
    if (val === null || val === undefined || val === "") continue;
    if (Array.isArray(val)) {
      if (val.length === 0) continue;
      entries.push(`${key}: ${val.join(", ")}`);
    } else if (typeof val === "object") {
      entries.push(`${key}: ${JSON.stringify(val)}`);
    } else {
      entries.push(`${key}: ${String(val)}`);
    }
  }
  return entries.slice(0, 4);
}

function AuditLogsSkeleton() {
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label="Loading audit logs"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-10 w-28 rounded" />
      </header>
      <section className="glass-panel rounded-md p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <Skeleton className="h-10 w-full rounded" />
        <Skeleton className="h-10 w-full rounded" />
        <Skeleton className="h-10 w-full rounded" />
      </section>
      <section className="glass-panel rounded-md overflow-hidden p-5 flex flex-col gap-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 py-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-5 w-28 rounded-sm" />
            <Skeleton className="h-4 w-52 flex-1" />
          </div>
        ))}
      </section>
    </div>
  );
}

export function AuditLogsPanel() {
  const { user, authLoading } = useAuth();
  const hasAccess = canViewAuditLogs(user);

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [availableActions, setAvailableActions] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [actorInput, setActorInput] = useState("");
  const [debouncedActor, setDebouncedActor] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedActor(actorInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [actorInput]);

  const loadLogs = useCallback(async () => {
    if (!getAccessToken() || !hasAccess) return;
    setLoading(true);
    setError(null);
    try {
      const res = await adminLogsApi.list({
        page,
        pageSize,
        action: actionFilter || undefined,
        actor: debouncedActor || undefined,
        search: debouncedSearch || undefined,
      });
      setLogs(res.items);
      setTotal(res.total);
      setAvailableActions(res.available_actions);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load audit logs. Verify the Django API is running."
      );
    } finally {
      setLoading(false);
    }
  }, [hasAccess, page, pageSize, actionFilter, debouncedActor, debouncedSearch]);

  useEffect(() => {
    if (authLoading || !user || !hasAccess) return;
    void loadLogs();
  }, [authLoading, user, hasAccess, loadLogs]);

  const clearFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setActionFilter("");
    setActorInput("");
    setDebouncedActor("");
    setPage(1);
  };

  if (authLoading) {
    return <AuditLogsSkeleton />;
  }

  if (!user || !hasAccess) {
    return (
      <div className="flex flex-col gap-6">
        <MobileHeader title="Audit Logs" backHref="/dashboard" backLabel="Dashboard" />
        <header className="hidden md:flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Audit Logs
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Chronological trail of role assignments, event approvals,
            guest check-ins, and system changes.
          </p>
        </header>

        <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
          <span className="w-12 h-12 rounded-full bg-status-danger-bg text-status-danger flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </span>
          <h2 className="font-headline text-headline-md text-on-surface">
            Access Restricted
          </h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            {!user
              ? "Sign in with an authorized account that has logs.view permission to view system activity audit logs."
              : "Audit Logs require Admin access or the logs.view permission."}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {!user ? (
              <Link
                href="/register?mode=login&next=/admin/logs"
                className="inline-flex items-center min-h-[40px] px-5 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors"
              >
                Sign In
              </Link>
            ) : (
              <Link
                href="/dashboard"
                className="inline-flex items-center min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface hover:border-primary hover:text-primary transition-colors"
              >
                Back to Dashboard
              </Link>
            )}
          </div>
        </section>
      </div>
    );
  }

  const hasFilters = Boolean(searchInput || actionFilter || actorInput);

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <MobileHeader
        title="Audit Logs"
        rightAction={
          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            aria-label="Refresh audit logs"
            className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          </button>
        }
      />

      <header className="hidden md:flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Audit Logs
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Chronological trail of role changes, event lifecycle actions,
            handovers, payments, check-ins, and template updates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLogs()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface-secondary hover:text-primary hover:border-primary transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {/* Filter Toolbar */}
      <section
        aria-label="Filter audit logs"
        className="glass-panel rounded-md p-4 flex flex-col gap-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-5">
            <Search
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search action, target, or actor..."
              aria-label="Search audit logs"
              className="w-full h-10 pl-9 pr-3 rounded glass-input font-body text-body-sm"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by action"
              className="w-full h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              <option value="">All actions</option>
              {availableActions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <input
              type="text"
              value={actorInput}
              onChange={(e) => setActorInput(e.target.value)}
              placeholder="Filter by actor email/name"
              aria-label="Filter by actor"
              className="w-full h-10 px-3 rounded glass-input font-body text-body-sm"
            />
          </div>

          <div className="md:col-span-1 flex items-center justify-end">
            {hasFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                aria-label="Clear filters"
                className="w-full md:w-auto h-10 px-3 rounded glass-input inline-flex items-center justify-center gap-1 font-label text-label-sm text-on-surface-secondary hover:text-status-danger"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span className="md:hidden">Clear</span>
              </button>
            ) : (
              <span className="hidden md:inline font-mono text-[11px] text-on-surface-muted tabular-nums">
                {total}
              </span>
            )}
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {/* Results Card */}
      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-primary" aria-hidden="true" />
            <h2 className="font-headline text-headline-sm text-on-surface">
              Activity Trail
            </h2>
          </div>
          <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
            {total} {total === 1 ? "entry" : "entries"}
          </span>
        </div>

        {loading && logs.length === 0 ? (
          <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
            Loading audit logs...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center flex flex-col items-center gap-2">
            <ScrollText className="w-7 h-7 text-on-surface-muted" aria-hidden="true" />
            <p className="font-body text-body-sm text-on-surface-muted">
              {hasFilters
                ? "No audit logs match your current filters."
                : "No activity has been recorded yet."}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[820px] table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 px-5 w-44">Timestamp</th>
                    <th className="py-2.5 px-4 w-52">Actor</th>
                    <th className="py-2.5 px-4 w-44">Action</th>
                    <th className="py-2.5 px-4 w-64">Target</th>
                    <th className="py-2.5 px-5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {logs.map((entry) => {
                    const details = formatMetadataEntries(entry.metadata);
                    return (
                      <tr key={entry.id} className="align-top hover:bg-white/35 transition-colors">
                        <td className="py-3 px-5 font-mono text-[11.5px] text-on-surface-secondary tabular-nums whitespace-nowrap">
                          {formatTimestamp(entry.created_at)}
                        </td>
                        <td className="py-3 px-4 min-w-0">
                          <div className="font-medium text-on-surface truncate">
                            {entry.actor_name || "System"}
                          </div>
                          {entry.actor_email && (
                            <div className="font-mono text-[11px] text-on-surface-muted truncate">
                              {entry.actor_email}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-mono text-[11px] font-medium whitespace-nowrap ${getActionBadgeClass(
                              entry.action
                            )}`}
                          >
                            {entry.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 min-w-0">
                          <div className="font-medium text-on-surface truncate">
                            {entry.target_label || entry.target_id || "—"}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-muted truncate">
                            {entry.target_type}
                            {entry.target_id ? ` · ${entry.target_id.slice(0, 8)}` : ""}
                          </div>
                        </td>
                        <td className="py-3 px-5">
                          {details.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {details.map((text, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded bg-surface-subtle/80 border border-border-subtle font-mono text-[11px] text-on-surface-secondary max-w-full truncate"
                                >
                                  {text}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-on-surface-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-border-footer">
              {logs.map((entry) => {
                const details = formatMetadataEntries(entry.metadata);
                return (
                  <article key={entry.id} className="p-4 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-mono text-[11px] font-medium ${getActionBadgeClass(
                          entry.action
                        )}`}
                      >
                        {entry.action}
                      </span>
                      <span className="font-mono text-[10.5px] text-on-surface-muted tabular-nums">
                        {formatTimestamp(entry.created_at)}
                      </span>
                    </div>
                    <div className="font-medium text-body-sm text-on-surface break-words">
                      {entry.target_label || entry.target_id || entry.target_type}
                    </div>
                    <div className="text-[12px] text-on-surface-secondary">
                      By <span className="font-medium">{entry.actor_name || "System"}</span>
                      {entry.actor_email ? ` (${entry.actor_email})` : ""}
                    </div>
                    {details.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {details.map((text, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-surface-subtle/80 border border-border-subtle font-mono text-[10.5px] text-on-surface-secondary max-w-full truncate"
                          >
                            {text}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}

        <PaginationBar
          page={page}
          pageSize={pageSize}
          totalItems={total}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          pageSizeOptions={[10, 25, 50, 100]}
        />
      </section>
    </div>
  );
}
