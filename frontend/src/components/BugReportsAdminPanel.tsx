"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bug,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

import { AuditLogsTableSkeleton } from "@/components/PageSkeletons";
import { PaginationBar } from "@/components/PaginationBar";
import { useToast } from "@/components/ToastProvider";
import {
  ApiError,
  bugReportsApi,
  getAccessToken,
  type BugReportCategory,
  type BugReportItem,
  type BugReportStatus,
} from "@/lib/api";
import { safeExternalUrl } from "@/lib/htmlSanitize";

const CATEGORY_LABELS: Record<BugReportCategory, string> = {
  ui_layout: "UI / Layout",
  tickets_qr: "Tickets / QR",
  payments: "Payments",
  permissions: "Permissions",
  other: "Other",
};

const STATUS_OPTIONS: readonly { value: BugReportStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
];

function getStatusBadgeClass(status: BugReportStatus): string {
  switch (status) {
    case "open":
      return "bg-status-danger-bg text-status-danger border-status-danger/25";
    case "in_progress":
      return "bg-status-warning-bg text-status-warning border-status-warning/25";
    case "resolved":
      return "bg-status-live-bg text-status-live border-status-live/25";
    default:
      return "bg-slate-200/70 text-slate-700 border-slate-300";
  }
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
  });
}

export function BugReportsAdminPanel() {
  const toast = useToast();

  const [reports, setReports] = useState<BugReportItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [total, setTotal] = useState(0);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");

  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadReports = useCallback(async () => {
    if (!getAccessToken()) return;
    const reqSeq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await bugReportsApi.list({
        page,
        pageSize,
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        search: debouncedSearch || undefined,
      });
      if (reqSeq !== reqSeqRef.current) return;
      setReports(res.items);
      setTotal(res.total);
      setHasLoaded(true);
    } catch (err) {
      if (reqSeq !== reqSeqRef.current) return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load bug reports. Verify the Django API is running."
      );
      setHasLoaded(true);
    } finally {
      if (reqSeq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [page, pageSize, statusFilter, categoryFilter, debouncedSearch]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleStatusChange = async (reportId: string, nextStatus: BugReportStatus) => {
    setUpdatingId(reportId);
    try {
      const updated = await bugReportsApi.updateStatus(reportId, nextStatus);
      setReports((prev) =>
        prev.map((item) => (item.id === reportId ? updated : item))
      );
      toast.success(`Status updated to ${nextStatus.replace("_", " ")}.`);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not update status."
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const hasFilters = Boolean(searchInput || statusFilter || categoryFilter);
  const isRefetching = loading && hasLoaded;

  return (
    <div className="flex flex-col gap-5">
      {/* Filter Toolbar */}
      <section
        aria-label="Filter bug reports"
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
              placeholder="Search title, description, or reporter..."
              aria-label="Search bug reports"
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
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
              className="w-full h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              <option value="">All statuses</option>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by category"
              className="w-full h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              <option value="">All categories</option>
              {(Object.entries(CATEGORY_LABELS) as [BugReportCategory, string][]).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </select>
          </div>

          <div className="md:col-span-1 flex items-center justify-end">
            <button
              type="button"
              onClick={() => void loadReports()}
              disabled={loading}
              aria-label="Refresh bug reports"
              className="w-full md:w-10 h-10 rounded glass-input flex items-center justify-center text-on-surface-secondary hover:text-primary hover:border-primary transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-muted font-body">
          <span className="inline-flex items-center gap-2">
            <span>
              Showing {reports.length} of {total} bug report{total === 1 ? "" : "s"}
            </span>
            {isRefetching && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 text-primary font-label"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Loading…</span>
              </span>
            )}
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setDebouncedSearch("");
                setStatusFilter("");
                setCategoryFilter("");
                setPage(1);
              }}
              className="font-label text-label-sm text-primary hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-md bg-status-danger-bg border border-status-danger/25 px-4 py-3 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {!hasLoaded && reports.length === 0 ? (
        <AuditLogsTableSkeleton rows={6} />
      ) : reports.length === 0 ? (
        <section className="glass-panel rounded-md p-10 flex flex-col items-center text-center gap-2">
          <span className="w-11 h-11 rounded-full bg-primary-container/70 text-primary flex items-center justify-center">
            <Bug className="w-5 h-5" aria-hidden="true" />
          </span>
          <h2 className="font-headline text-headline-sm text-on-surface">
            No bug reports found
          </h2>
          <p className="font-body text-body-sm text-on-surface-secondary max-w-sm">
            {hasFilters
              ? "Try adjusting or clearing your filters."
              : "Submitted bug reports from users and guests will appear here."}
          </p>
        </section>
      ) : (
        <section className="glass-panel rounded-md overflow-hidden">
          <div className={`overflow-x-auto transition-opacity ${isRefetching ? "opacity-60" : ""}`}>
            <table className="w-full text-left border-collapse min-w-[780px]">
              <thead>
                <tr className="border-b border-slate-200/80 bg-white/40 font-label text-[11px] uppercase tracking-wider text-on-surface-muted">
                  <th className="py-3 px-4">Report</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Reporter</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60">
                {reports.map((report) => (
                  <tr key={report.id} className="hover:bg-white/40 transition-colors align-top">
                    <td className="py-3.5 px-4 max-w-[340px]">
                      <div className="flex flex-col gap-1">
                        <p className="font-label text-label-md font-semibold text-on-surface break-words">
                          {report.title}
                        </p>
                        <p className="font-body text-xs text-on-surface-secondary whitespace-pre-wrap break-words line-clamp-3">
                          {report.description}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 mt-1">
                          {(() => {
                            const safePageUrl = safeExternalUrl(report.page_url, {
                              allowRelative: true,
                            });
                            return safePageUrl ? (
                              <a
                                href={safePageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-label text-[11px] text-primary hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                <span>Page</span>
                              </a>
                            ) : null;
                          })()}
                          {(() => {
                            const safeScreenshotUrl = safeExternalUrl(report.screenshot_url, {
                              allowRelative: true,
                            });
                            return safeScreenshotUrl ? (
                              <a
                                href={safeScreenshotUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-label text-[11px] text-primary hover:underline"
                              >
                                <ImageIcon className="w-3 h-3" aria-hidden="true" />
                                <span>Screenshot</span>
                              </a>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded border border-primary/20 bg-primary-container/75 text-primary font-label text-[11px] font-semibold">
                        {CATEGORY_LABELS[report.category] ?? report.category}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex flex-col">
                        <span className="font-label text-label-sm font-semibold text-on-surface">
                          {report.reporter_name || "Guest"}
                        </span>
                        {report.reporter_email && (
                          <span className="font-body text-[11px] text-on-surface-muted">
                            {report.reporter_email}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap font-body text-xs text-on-surface-secondary">
                      {formatTimestamp(report.created_at)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-right">
                      <select
                        value={report.status}
                        disabled={updatingId === report.id}
                        aria-label={`Status for ${report.title}`}
                        onChange={(e) =>
                          void handleStatusChange(
                            report.id,
                            e.target.value as BugReportStatus
                          )
                        }
                        className={`h-8 px-2.5 rounded border font-label text-[11px] font-semibold cursor-pointer disabled:opacity-60 ${getStatusBadgeClass(
                          report.status
                        )}`}
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-200/70 px-4 py-3">
            <PaginationBar
              page={page}
              pageSize={pageSize}
              totalItems={total}
              loading={isRefetching}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setPageSize(next);
                setPage(1);
              }}
            />
          </div>
        </section>
      )}
    </div>
  );
}
