"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Bug,
  Download,
  Loader2,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
import { BugReportsAdminPanel } from "@/components/BugReportsAdminPanel";
import { MobileHeader } from "@/components/MobileHeader";
import {
  AuditLogsSkeleton,
  AuditLogsTableSkeleton,
} from "@/components/PageSkeletons";
import { PaginationBar } from "@/components/PaginationBar";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  adminLogsApi,
  ApiError,
  getAccessToken,
  type AuditLogEntry,
} from "@/lib/api";
import { canViewAuditLogs, isAdmin } from "@/lib/permissions";

const FALLBACK_AUDIT_ACTIONS: readonly string[] = [
  "account.bulk_import",
  "account.create",
  "account.delete",
  "bug_report.create",
  "bug_report.status_update",
  "collaborator.invite",
  "collaborator.remove",
  "community.create",
  "community.delete",
  "community.handover",
  "community.update",
  "event.approve",
  "event.complete",
  "event.create",
  "event.delete",
  "event.edit",
  "event.publish",
  "event.reject",
  "event.reopen",
  "event.submit",
  "event.unpublish",
  "event.withdraw",
  "guest.add",
  "guest.approve",
  "guest.checkin",
  "guest.reject",
  "guest.remove",
  "payment.reject",
  "payment.verify",
  "profile.admin_update",
  "role.assign",
  "role.create",
  "role.delete",
  "role.remove",
  "role.update",
  "role.update_assignment",
  "template.update",
];

const TIME_RANGE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "All time" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
  { value: "10d", label: "Last 10 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
];

const EXPORT_RANGE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "24h", label: "Last day (24 hours)" },
  { value: "7d", label: "Last 7 days" },
  { value: "10d", label: "Last 10 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
  { value: "all", label: "All time" },
];

function getActionBadgeClass(action: string): string {
  const lower = action.toLowerCase();
  if (lower.includes("delete") || lower.includes("remove") || lower.includes("reject")) {
    return "bg-status-danger-bg text-status-danger border-status-danger/20";
  }
  if (
    lower.includes("unpublish") ||
    lower.includes("withdraw") ||
    lower.includes("submit") ||
    lower.includes("handover") ||
    lower.includes("assign")
  ) {
    return "bg-status-warning-bg text-status-warning border-status-warning/20";
  }
  if (
    lower.includes("approve") ||
    lower.includes("verify") ||
    lower.includes("publish") ||
    lower.includes("reopen") ||
    lower.includes("checkin")
  ) {
    return "bg-status-live-bg text-status-live border-status-live/20";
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

export function AuditLogsPanel() {
  const { user, authLoading } = useAuth();
  const hasAccess = canViewAuditLogs(user);
  const userIsAdmin = isAdmin(user);

  const [activeTab, setActiveTab] = useState<"audit" | "bugs">("audit");
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [availableActions, setAvailableActions] = useState<string[]>([
    ...FALLBACK_AUDIT_ACTIONS,
  ]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [timeRangeFilter, setTimeRangeFilter] = useState("");

  // Export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportTimeRange, setExportTimeRange] = useState("10d");
  const [exportFormat, setExportFormat] = useState<"csv" | "json">("csv");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadLogs = useCallback(async () => {
    if (!getAccessToken() || !hasAccess) return;
    const reqSeq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await adminLogsApi.list({
        page,
        pageSize,
        action: actionFilter || undefined,
        search: debouncedSearch || undefined,
        timeRange: timeRangeFilter || undefined,
      });
      if (reqSeq !== reqSeqRef.current) return;
      setLogs(res.items);
      setTotal(res.total);
      if (res.available_actions?.length) {
        setAvailableActions(
          Array.from(new Set([...FALLBACK_AUDIT_ACTIONS, ...res.available_actions])).sort()
        );
      }
      setHasLoaded(true);
    } catch (err) {
      if (reqSeq !== reqSeqRef.current) return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load audit logs. Verify the Django API is running."
      );
      setHasLoaded(true);
    } finally {
      if (reqSeq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [hasAccess, page, pageSize, actionFilter, debouncedSearch, timeRangeFilter]);

  useEffect(() => {
    if (authLoading || !user || !hasAccess) return;
    void loadLogs();
  }, [authLoading, user, hasAccess, loadLogs]);

  const clearFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setActionFilter("");
    setTimeRangeFilter("");
    setPage(1);
  };

  const openExportModal = () => {
    setExportError(null);
    setExportTimeRange(timeRangeFilter || "10d");
    setExportModalOpen(true);
  };

  const handleExportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setExporting(true);
    setExportError(null);
    try {
      await adminLogsApi.exportLogs({
        format: exportFormat,
        timeRange: exportTimeRange,
        action: actionFilter || undefined,
        search: debouncedSearch || undefined,
      });
      setExportModalOpen(false);
    } catch (err) {
      setExportError(
        err instanceof ApiError
          ? err.message
          : "Could not export audit logs. Please try again."
      );
    } finally {
      setExporting(false);
    }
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
                href="/register?mode=login&next=/logs"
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

  const hasFilters = Boolean(searchInput || actionFilter || timeRangeFilter);
  const isRefetching = loading && hasLoaded;

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <MobileHeader
        title="Audit Logs"
        rightAction={
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openExportModal}
              aria-label="Export audit logs"
              className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              aria-label="Refresh audit logs"
              className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>
          </div>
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
        <div className="flex items-center gap-2">
          {activeTab === "audit" && (
            <>
              <button
                type="button"
                onClick={openExportModal}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-primary hover:border-primary transition-colors"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Export</span>
              </button>
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface-secondary hover:text-primary hover:border-primary transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </>
          )}
        </div>
      </header>

      {userIsAdmin && (
        <div className="flex">
          <SlidingTabs
            ariaLabel="Logs section tabs"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              {
                value: "audit",
                label: (
                  <>
                    <ScrollText className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Audit Logs</span>
                  </>
                ),
              },
              {
                value: "bugs",
                label: (
                  <>
                    <Bug className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Bug Reports</span>
                  </>
                ),
              },
            ]}
          />
        </div>
      )}

      {userIsAdmin && activeTab === "bugs" ? (
        <BugReportsAdminPanel />
      ) : (
        <>
      {/* Filter Toolbar */}
      <section
        aria-label="Filter audit logs"
        className="glass-panel rounded-md p-4 flex flex-col gap-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-5">
            <Search
              className="w-4 h-4 stroke-[2] text-on-surface-secondary z-10 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search action, target, or actor..."
              aria-label="Search audit logs"
              className="w-full h-10 pl-9 pr-8 rounded glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted [&::-webkit-search-cancel-button]:hidden"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedSearch("");
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 z-10 p-1 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface-subtle/70 transition-colors"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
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
            <select
              value={timeRangeFilter}
              onChange={(e) => {
                setTimeRangeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by time range"
              className="w-full h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              {TIME_RANGE_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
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
          <div className="inline-flex items-center gap-2.5">
            {isRefetching && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 font-label text-label-sm text-primary"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Loading…</span>
              </span>
            )}
            <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
              {total} {total === 1 ? "entry" : "entries"}
            </span>
          </div>
        </div>

        {!hasLoaded || (loading && logs.length === 0) ? (
          <AuditLogsTableSkeleton />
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
            <div
              className={`hidden md:block overflow-x-auto [scrollbar-gutter:stable] transition-opacity ${
                isRefetching ? "opacity-60" : ""
              }`}
            >
              <table className="w-full min-w-[920px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 pl-5 pr-4 min-w-[215px] whitespace-nowrap">Timestamp</th>
                    <th className="py-2.5 px-4 min-w-[170px]">Actor</th>
                    <th className="py-2.5 px-4 w-fit whitespace-nowrap">Action</th>
                    <th className="py-2.5 px-4 min-w-[220px]">Target</th>
                    <th className="py-2.5 pl-4 pr-5 min-w-[170px]">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {logs.map((entry) => {
                    const details = formatMetadataEntries(entry.metadata);
                    return (
                      <tr key={entry.id} className="align-top hover:bg-white/35 transition-colors">
                        <td className="py-3 pl-5 pr-4 min-w-[215px] font-mono text-[11.5px] text-on-surface-secondary tabular-nums whitespace-nowrap">
                          {formatTimestamp(entry.created_at)}
                        </td>
                        <td className="py-3 px-4 min-w-0">
                          <div className="font-medium text-on-surface break-words">
                            {entry.actor_name || "System"}
                          </div>
                          {entry.actor_email && (
                            <div className="font-mono text-[11px] text-on-surface-muted break-all">
                              {entry.actor_email}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 w-px whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-mono text-[11px] font-medium whitespace-nowrap ${getActionBadgeClass(
                              entry.action
                            )}`}
                          >
                            {entry.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 min-w-[220px]">
                          <div className="font-medium text-on-surface break-words [overflow-wrap:anywhere]">
                            {entry.target_label || entry.target_id || "—"}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-muted break-all">
                            {entry.target_type}
                            {entry.target_id ? ` · ${entry.target_id.slice(0, 8)}` : ""}
                          </div>
                        </td>
                        <td className="py-3 pl-4 pr-5">
                          {details.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {details.map((text, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded bg-surface-subtle/80 border border-border-subtle font-mono text-[11px] text-on-surface-secondary max-w-full break-words [overflow-wrap:anywhere]"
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
            <div
              className={`md:hidden divide-y divide-border-footer transition-opacity ${
                isRefetching ? "opacity-60" : ""
              }`}
            >
              {logs.map((entry) => {
                const details = formatMetadataEntries(entry.metadata);
                return (
                  <article key={entry.id} className="p-4 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-sm border font-mono text-[11px] font-medium ${getActionBadgeClass(
                          entry.action
                        )}`}
                      >
                        {entry.action}
                      </span>
                      <span className="font-mono text-[10.5px] text-on-surface-muted tabular-nums whitespace-nowrap shrink-0">
                        {formatTimestamp(entry.created_at)}
                      </span>
                    </div>
                    <div className="font-medium text-body-sm text-on-surface break-words [overflow-wrap:anywhere]">
                      {entry.target_label || entry.target_id || entry.target_type}
                    </div>
                    <div className="text-[12px] text-on-surface-secondary break-words [overflow-wrap:anywhere]">
                      By <span className="font-medium">{entry.actor_name || "System"}</span>
                      {entry.actor_email ? ` (${entry.actor_email})` : ""}
                    </div>
                    {details.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {details.map((text, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-surface-subtle/80 border border-border-subtle font-mono text-[10.5px] text-on-surface-secondary max-w-full break-words [overflow-wrap:anywhere]"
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
          loading={isRefetching}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          pageSizeOptions={[10, 25, 50, 100]}
        />
      </section>

      <AdminModal
        open={exportModalOpen}
        title="Export Audit Logs"
        subtitle="Download matching audit log entries for the selected time range."
        closeLabel="Close export modal"
        onClose={() => {
          if (!exporting) setExportModalOpen(false);
        }}
      >
        <form onSubmit={handleExportSubmit} className="flex flex-col gap-4">
          {exportError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
            >
              {exportError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="export-time-range"
                className="font-label text-label-sm text-on-surface"
              >
                Time Range
              </label>
              <select
                id="export-time-range"
                value={exportTimeRange}
                onChange={(e) => setExportTimeRange(e.target.value)}
                disabled={exporting}
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              >
                {EXPORT_RANGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="export-format"
                className="font-label text-label-sm text-on-surface"
              >
                File Format
              </label>
              <select
                id="export-format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as "csv" | "json")}
                disabled={exporting}
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              >
                <option value="csv">CSV (.csv)</option>
                <option value="json">JSON (.json)</option>
              </select>
            </div>
          </div>

          {(actionFilter || debouncedSearch) && (
            <div className="px-3 py-2 rounded glass-subtle border border-border-subtle font-body text-[12px] text-on-surface-secondary">
              Current filters will be applied:
              {actionFilter ? (
                <span className="ml-1 font-mono text-on-surface">
                  action={actionFilter}
                </span>
              ) : null}
              {debouncedSearch ? (
                <span className="ml-1 font-mono text-on-surface">
                  search=&ldquo;{debouncedSearch}&rdquo;
                </span>
              ) : null}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setExportModalOpen(false)}
              className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={exporting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{exporting ? "Exporting..." : "Download Export"}</span>
            </button>
          </div>
        </form>
      </AdminModal>
        </>
      )}
    </div>
  );
}
