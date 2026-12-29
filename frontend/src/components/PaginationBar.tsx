"use client";

import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  loading?: boolean;
  className?: string;
}

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 30, 50, 100] as const;

function getPageTokens(currentPage: number, totalPages: number): (number | "ellipsis-left" | "ellipsis-right")[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }
  const tokens: (number | "ellipsis-left" | "ellipsis-right")[] = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) tokens.push("ellipsis-left");
  for (let p = left; p <= right; p += 1) {
    tokens.push(p);
  }
  if (right < totalPages - 1) tokens.push("ellipsis-right");
  tokens.push(totalPages);
  return tokens;
}

export function PaginationBar({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  loading = false,
  className = "",
}: PaginationBarProps) {
  if (totalItems <= 0) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(safePage * pageSize, totalItems);
  const pageTokens = getPageTokens(safePage, totalPages);

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 border-t border-white/40 bg-white/35 backdrop-blur-sm ${className}`}
    >
      <span className="inline-flex items-center gap-2 text-xs text-slate-500 tabular-nums whitespace-nowrap">
        <span>
          Showing {startItem}–{endItem} of {totalItems}
        </span>
        {loading && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 text-primary"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Loading…</span>
          </span>
        )}
      </span>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <label className="inline-flex items-center">
          <span className="sr-only">Rows per page</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            disabled={loading}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-8 px-2.5 bg-white/65 border border-slate-200/80 rounded-lg text-xs font-medium text-slate-700 whitespace-nowrap focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50 disabled:pointer-events-none"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size} / page
              </option>
            ))}
          </select>
        </label>

        <nav aria-label="Pagination" className="inline-flex items-center gap-1 whitespace-nowrap">
          <button
            type="button"
            onClick={() => onPageChange(safePage - 1)}
            disabled={loading || safePage <= 1}
            aria-label="Previous page"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-white/65 border border-slate-200/80 text-slate-600 hover:text-slate-900 hover:bg-white/90 transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {pageTokens.map((token) =>
            typeof token === "string" ? (
              <span
                key={token}
                className="h-8 px-1.5 inline-flex items-center justify-center text-xs text-slate-400 select-none"
              >
                …
              </span>
            ) : (
              <button
                key={token}
                type="button"
                disabled={loading}
                onClick={() => onPageChange(token)}
                aria-current={token === safePage ? "page" : undefined}
                className={`h-8 min-w-[32px] px-2 inline-flex items-center justify-center rounded-lg text-xs tabular-nums whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none ${
                  token === safePage
                    ? "bg-[#1D4ED8]/10 text-[#1D4ED8] ring-1 ring-[#1D4ED8]/25 font-semibold"
                    : "bg-white/65 border border-slate-200/80 text-slate-600 font-medium hover:text-slate-900 hover:bg-white/90"
                }`}
              >
                {token}
              </button>
            )
          )}

          <button
            type="button"
            onClick={() => onPageChange(safePage + 1)}
            disabled={loading || safePage >= totalPages}
            aria-label="Next page"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-white/65 border border-slate-200/80 text-slate-600 hover:text-slate-900 hover:bg-white/90 transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </nav>
      </div>
    </div>
  );
}
