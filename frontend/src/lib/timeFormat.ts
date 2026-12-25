/**
 * Safe timestamp parsing and en-IN / local timezone formatting helpers.
 * Never returns "Invalid Date" or "NaN".
 */

export interface SubmissionTimestampSource {
  submitted_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export function parseValidDate(iso?: string | null): Date | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts);
}

export function getSubmissionTimestamp(
  source: SubmissionTimestampSource
): string | null {
  return source.submitted_at || source.updated_at || source.created_at || null;
}

function getLocalCalendarDayDiff(from: Date, to: Date): number {
  const startOfFrom = new Date(
    from.getFullYear(),
    from.getMonth(),
    from.getDate()
  ).getTime();
  const startOfTo = new Date(
    to.getFullYear(),
    to.getMonth(),
    to.getDate()
  ).getTime();
  return Math.round((startOfFrom - startOfTo) / 86_400_000);
}

function formatShortDate(date: Date, now: Date): string {
  const includeYear = date.getFullYear() !== now.getFullYear();
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
  }).format(date);
}

export function formatExactDateTime(
  iso?: string | null,
  options?: { alwaysIncludeYear?: boolean }
): string {
  const date = parseValidDate(iso);
  if (!date) return "";
  const now = new Date();
  const includeYear =
    Boolean(options?.alwaysIncludeYear) ||
    date.getFullYear() !== now.getFullYear();
  const formatted = new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return formatted.replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
}

export function formatRelativeTime(iso?: string | null): string {
  const date = parseValidDate(iso);
  if (!date) return "";
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const calendarDayDiff = getLocalCalendarDayDiff(now, date);
  if (calendarDayDiff === 1) return "Yesterday";
  const diffDays = Math.max(calendarDayDiff, Math.floor(diffHr / 24));
  if (diffDays < 7) return `${Math.max(2, diffDays)}d ago`;
  return formatShortDate(date, now);
}

export function formatSubmissionLabel(
  iso?: string | null
): { text: string; tooltip: string } | null {
  const date = parseValidDate(iso);
  if (!date) return null;
  const rel = formatRelativeTime(iso);
  const exact = formatExactDateTime(iso);
  const full = formatExactDateTime(iso, { alwaysIncludeYear: true });
  if (!exact || !full) return null;
  const isRelative =
    rel === "Just now" || rel === "Yesterday" || rel.endsWith(" ago");
  return {
    text: isRelative ? `Requested ${rel} · ${exact}` : `Requested ${exact}`,
    tooltip: `Requested on ${full}`,
  };
}
