"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  User,
  XCircle,
} from "lucide-react";

import { formatEventStatusLabel } from "@/config/brand";
import type { EventSummary } from "@/lib/api";
import {
  formatSubmissionLabel,
  getSubmissionTimestamp,
} from "@/lib/timeFormat";

function formatCreatorRole(role: string): string {
  const normalized = role.trim().toLowerCase();
  if (!normalized) return "";
  if (normalized === "hod") return "HOD";
  return normalized
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const MAX_DASHBOARD_APPROVALS = 5;

interface DashboardPendingApprovalsProps {
  events: EventSummary[];
  onDecision: (
    event: EventSummary,
    action: "approve" | "reject",
    notes?: string
  ) => Promise<void>;
  busyEventId: string | null;
  exitingEventIds?: ReadonlySet<string>;
  error: string | null;
}

export function DashboardPendingApprovals({
  events,
  onDecision,
  busyEventId,
  exitingEventIds,
  error,
}: DashboardPendingApprovalsProps) {
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNotes, setRejectNotes] = useState("");
  const [pendingAction, setPendingAction] = useState<{
    eventId: string;
    action: "approve" | "reject";
  } | null>(null);

  const approvablePending = events.filter(
    (e) => e.status === "pending_approval" && e.can_approve === true
  );

  if (approvablePending.length === 0) {
    return null;
  }

  const activeCount = approvablePending.filter(
    (e) => !exitingEventIds?.has(e.id)
  ).length;
  const visibleEvents = approvablePending.slice(0, MAX_DASHBOARD_APPROVALS);
  const remainingCount = Math.max(0, activeCount - visibleEvents.filter((e) => !exitingEventIds?.has(e.id)).length);

  const openRejectPrompt = (eventId: string) => {
    setRejectingId(eventId);
    setRejectNotes("");
  };

  const cancelReject = () => {
    setRejectingId(null);
    setRejectNotes("");
  };

  const runDecision = async (
    ev: EventSummary,
    action: "approve" | "reject",
    notes = ""
  ) => {
    if (pendingAction !== null || busyEventId !== null) return;
    setPendingAction({ eventId: ev.id, action });
    try {
      await onDecision(ev, action, notes);
      if (action === "reject") {
        setRejectingId(null);
        setRejectNotes("");
      }
    } finally {
      setPendingAction(null);
    }
  };

  const confirmReject = async (ev: EventSummary) => {
    await runDecision(ev, "reject", rejectNotes.trim());
  };

  return (
    <section
      aria-label="Pending Approvals"
      className="glass-panel rounded-[22px] md:rounded-md p-5 flex flex-col gap-4 md:gap-3.5"
    >
      <div className="flex items-center gap-2.5 md:gap-2 min-w-0">
        <span className="w-8 h-8 rounded-full md:rounded-md bg-amber-500/12 text-amber-700 flex items-center justify-center shrink-0">
          <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
        </span>
        <h2 className="font-headline text-[15px] font-bold md:text-headline-sm md:font-semibold text-on-surface truncate">
          Pending Approvals
        </h2>
        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 font-label text-[11px] font-semibold tabular-nums shrink-0">
          {activeCount}
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="px-3 py-2 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      <div className="flex flex-col gap-3 md:gap-2.5">
        {visibleEvents.map((ev) => {
          const isExiting = Boolean(exitingEventIds?.has(ev.id));
          const isBusy = busyEventId === ev.id || pendingAction?.eventId === ev.id;
          const isLocked = isBusy || isExiting;
          const isApproving =
            isBusy && pendingAction?.action === "approve";
          const isRejectingBusy =
            isBusy && pendingAction?.action === "reject";
          const isRejecting = rejectingId === ev.id;
          const statusLabel = formatEventStatusLabel(ev.status);
          const submittedTs = getSubmissionTimestamp(ev);
          const submissionInfo = formatSubmissionLabel(submittedTs);

          return (
            <div
              key={ev.id}
              aria-hidden={isExiting || undefined}
              className={`group relative rounded-[16px] md:rounded glass-input p-4 md:p-3.5 flex flex-col gap-3 md:gap-2.5 cursor-pointer hover:border-primary/40 hover:shadow-md transition-all duration-200 ${
                isExiting ? "opacity-0 scale-[0.98] -translate-y-1 pointer-events-none" : ""
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 md:gap-2.5">
                <div className="flex flex-col gap-1.5 md:gap-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/manage/${ev.slug}`}
                      className="font-headline text-[14.5px] font-semibold md:text-headline-sm text-on-surface group-hover:text-primary hover:text-primary transition-colors truncate focus-visible:outline-none after:absolute after:inset-0 after:rounded-[16px] md:after:rounded after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-primary focus-visible:after:ring-offset-1"
                    >
                      {ev.title}
                    </Link>
                    <span className="px-2 py-0.5 rounded-full md:rounded-sm bg-amber-500/15 text-amber-800 font-label text-[11px] font-semibold whitespace-nowrap shrink-0">
                      {statusLabel}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] md:font-body md:text-body-sm text-on-surface-secondary">
                    <span className="font-medium text-primary truncate">
                      {ev.community_name}
                    </span>
                    <span className="capitalize text-on-surface-muted">
                      {ev.community_kind}
                    </span>
                    <span className="inline-flex items-center gap-1 text-on-surface-muted tabular-nums">
                      <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {new Date(ev.start_at).toLocaleDateString("en-IN", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                  {ev.created_by?.full_name && (
                    <div
                      className="relative z-10 w-fit max-w-full inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] md:text-[12px] text-on-surface-muted min-w-0"
                      title={[ev.created_by.email, formatCreatorRole(ev.created_by.role)]
                        .filter(Boolean)
                        .join(" · ")}
                    >
                      <User className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Requested by{" "}
                        <span className="font-medium text-on-surface-secondary">
                          {ev.created_by.full_name}
                        </span>
                      </span>
                      {ev.created_by.role && (
                        <span className="text-on-surface-muted">
                          ({formatCreatorRole(ev.created_by.role)})
                        </span>
                      )}
                      {ev.created_by.email && (
                        <span className="hidden sm:inline truncate text-on-surface-muted/85">
                          · {ev.created_by.email}
                        </span>
                      )}
                    </div>
                  )}
                  {submissionInfo && submittedTs && (
                    <div
                      className="relative z-10 w-fit max-w-full inline-flex items-center gap-1.5 text-[11.5px] md:text-[12px] text-on-surface-muted tabular-nums min-w-0"
                      title={submissionInfo.tooltip}
                    >
                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <time dateTime={submittedTs} className="truncate">
                        {submissionInfo.text.replace(/^Requested\s+/, "")}
                      </time>
                    </div>
                  )}
                </div>

                <div
                  className="relative z-10 flex flex-wrap items-center gap-2.5 md:gap-2 w-fit max-w-full shrink-0 pt-1 sm:pt-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      void runDecision(ev, "approve");
                    }}
                    className="btn-glass-primary w-fit inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 md:px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-semibold whitespace-nowrap"
                  >
                    {isApproving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{isApproving ? "Approving..." : "Approve"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isRejecting) {
                        cancelReject();
                      } else {
                        openRejectPrompt(ev.id);
                      }
                    }}
                    className="btn-glass-danger w-fit inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 md:px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-semibold whitespace-nowrap"
                  >
                    {isRejectingBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>{isRejectingBusy ? "Rejecting..." : "Reject"}</span>
                  </button>
                  <Link
                    href={`/manage/${ev.slug}`}
                    aria-disabled={isLocked || undefined}
                    tabIndex={isLocked ? -1 : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isLocked) e.preventDefault();
                    }}
                    className={`btn-glass-secondary w-fit inline-flex items-center justify-center min-h-[34px] md:min-h-[36px] px-2.5 md:px-3 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-medium whitespace-nowrap ${
                      isLocked ? "pointer-events-none opacity-60" : ""
                    }`}
                  >
                    Review
                  </Link>
                </div>
              </div>

              {isRejecting && (
                <div
                  className="relative z-10 pt-2 border-t border-border-subtle/60 flex flex-col sm:flex-row sm:items-center gap-2 cursor-default"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    disabled={isLocked}
                    value={rejectNotes}
                    onChange={(e) => setRejectNotes(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    placeholder="Reason for rejection (optional)"
                    aria-label={`Rejection reason for ${ev.title}`}
                    className="flex-1 min-w-0 min-h-[36px] px-3 rounded bg-white border border-border-subtle font-body text-body-sm text-on-surface disabled:opacity-60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                  <div
                    className="flex flex-wrap items-center gap-2 w-fit max-w-full shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={(e) => {
                        e.stopPropagation();
                        void confirmReject(ev);
                      }}
                      className="btn-glass-danger-solid w-fit inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 md:px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-semibold whitespace-nowrap"
                    >
                      {isRejectingBusy && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                      )}
                      <span>{isRejectingBusy ? "Rejecting..." : "Confirm Reject"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={(e) => {
                        e.stopPropagation();
                        cancelReject();
                      }}
                      className="btn-glass-secondary w-fit inline-flex items-center justify-center min-h-[36px] px-3 md:px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-medium whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {remainingCount > 0 && (
        <div className="pt-1 flex justify-end">
          <Link
            href="/manage?status=pending_approval"
            className="inline-flex items-center gap-1 font-label text-[12px] md:text-label-sm text-primary hover:underline"
          >
            <span>View all {activeCount} pending in Manage Events</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}
    </section>
  );
}
