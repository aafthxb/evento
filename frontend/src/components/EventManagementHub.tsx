"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Loader2,
  MapPin,
  Share2,
  User,
  XCircle,
} from "lucide-react";

import { CollaboratorsPanel } from "@/components/CollaboratorsPanel";
import { EventEditor } from "@/components/EventEditor";
import { GuestsPanel } from "@/components/GuestsPanel";
import { InsightsPanel } from "@/components/InsightsPanel";
import { MobileHeader } from "@/components/MobileHeader";
import { refreshNotifications } from "@/components/NotificationBell";
import { ODAndReportsPanel } from "@/components/ODAndReportsPanel";
import { EventManagementHubSkeleton } from "@/components/PageSkeletons";
import { PaymentsWaitlistPanel } from "@/components/PaymentsWaitlistPanel";
import { QRScannerPanel } from "@/components/QRScannerPanel";
import { TemplateBuilderPanel } from "@/components/TemplateBuilderPanel";
import { useToast } from "@/components/ToastProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  formatEventStatusLabel,
  MANAGEMENT_HUB_TABS,
  type ManagementHubTabId,
} from "@/config/brand";
import {
  ApiError,
  eventsApi,
  getAccessToken,
  type EventDetail,
} from "@/lib/api";
import { emitDataSync } from "@/lib/dataSync";

const STATUS_BADGE: Record<string, string> = {
  published: "bg-status-live-bg text-status-live",
  completed: "bg-primary-container text-primary",
  pending_approval: "bg-status-warning-bg text-status-warning",
  rejected: "bg-status-danger-bg text-status-danger",
  draft: "bg-surface-subtle text-on-surface-secondary",
};

const MOBILE_STATUS_BADGE: Record<string, string> = {
  published: "bg-emerald-500/15 text-emerald-700",
  completed: "bg-[#1D4ED8]/10 text-primary",
  pending_approval: "bg-amber-500/15 text-amber-800",
  rejected: "bg-rose-500/15 text-rose-700",
  draft: "bg-slate-200/80 text-on-surface-secondary",
};

function formatCreatorRole(role: string): string {
  const normalized = role.trim().toLowerCase();
  if (!normalized) return "";
  if (normalized === "hod") return "HOD";
  return normalized
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

interface EventManagementHubProps {
  slug: string;
}

export function EventManagementHub({ slug }: EventManagementHubProps) {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") || "overview";

  const [activeTab, setActiveTab] = useState<ManagementHubTabId>(
    MANAGEMENT_HUB_TABS.some((t) => t.id === initialTab)
      ? (initialTab as ManagementHubTabId)
      : "overview"
  );
  const toast = useToast();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    "submit" | "approve" | "reject" | "complete" | "publish" | null
  >(null);
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectNotes, setRejectNotes] = useState("");
  const actionBusy = pendingAction !== null;
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileTabScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [mobileCanScrollLeft, setMobileCanScrollLeft] = useState(false);
  const [mobileCanScrollRight, setMobileCanScrollRight] = useState(false);

  const updateScrollButtons = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = tabScrollRef.current;
      if (el) {
        setCanScrollLeft(el.scrollLeft > 2);
        setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
      }
      const mel = mobileTabScrollRef.current;
      if (mel) {
        setMobileCanScrollLeft(mel.scrollLeft > 2);
        setMobileCanScrollRight(mel.scrollLeft + mel.clientWidth < mel.scrollWidth - 2);
      }
    });
  }, []);

  useEffect(() => {
    const el = tabScrollRef.current;
    const mel = mobileTabScrollRef.current;
    if (!el && !mel) return;

    updateScrollButtons();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateScrollButtons);
      if (el) resizeObserver.observe(el);
      if (mel) resizeObserver.observe(mel);
    }

    window.addEventListener("resize", updateScrollButtons);
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateScrollButtons);
    };
  }, [event, updateScrollButtons]);

  const scrollTabsBy = (delta: number) => {
    tabScrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  const scrollMobileTabsBy = (delta: number) => {
    mobileTabScrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  const handleSharePublicLink = async () => {
    if (!event) return;
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/event/${event.slug}`
        : `/event/${event.slug}`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title: event.title, url });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Public event link copied");
    } catch {
      toast.error("Could not copy link");
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await eventsApi.getBySlug(slug, Boolean(getAccessToken()));
      setEvent(detail);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load event. Please sign in and try again."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const handleStatusAction = async (
    action: "submit" | "approve" | "reject" | "complete" | "publish",
    notes = ""
  ) => {
    if (!event || pendingAction !== null) return;
    setPendingAction(action);
    setError(null);
    try {
      const updated = await eventsApi.transitionStatus(event.id, action, notes);
      setEvent(updated);
      if (action === "reject") {
        setShowRejectBox(false);
        setRejectNotes("");
      }
      emitDataSync("events", {
        source: "EventManagementHub",
        action: "update",
        eventId: event.id,
      });
      void refreshNotifications({ force: true });

      if (action === "approve") {
        toast.success(`"${event.title}" approved and is now live`);
      } else if (action === "reject") {
        toast.warning(`"${event.title}" rejected`);
      } else if (action === "submit") {
        toast.success(`"${event.title}" submitted for approval`);
      } else if (action === "complete") {
        toast.success(`"${event.title}" marked as completed`);
      } else if (action === "publish") {
        toast.success(`"${event.title}" is now live`);
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Action failed.";
      setError(message);
      toast.error(message);
    } finally {
      setPendingAction(null);
    }
  };

  if (loading) {
    return <EventManagementHubSkeleton />;
  }

  if (!event) {
    return (
      <div className="flex flex-col gap-4">
        <MobileHeader backHref="/manage" backLabel="Back to Managed Events" title="Event" />
        <div className="glass-panel rounded-md p-8 flex flex-col items-center gap-3 text-center mt-1 md:mt-0">
          <p className="font-body text-body-md text-status-danger">{error || "Event not found."}</p>
          <Link href="/manage" className="font-label text-label-md text-primary hover:underline">
            ← Back to Managed Events
          </Link>
        </div>
      </div>
    );
  }

  const statusLabel = formatEventStatusLabel(event.status);
  const hasAnyWritePermission = Boolean(
    event.can_edit ||
      event.can_delete ||
      event.can_approve ||
      event.can_manage_collaborators ||
      event.can_scan ||
      event.can_verify ||
      event.can_customize_templates ||
      event.can_manage_certificates ||
      event.can_generate_od ||
      event.can_create_report
  );
  const isReadOnly = Boolean(event.can_view_manage && !hasAnyWritePermission);

  return (
    <div className="flex flex-col gap-3.5 md:gap-6">
      {/* Mobile Nested Header + SlidingTabs */}
      <MobileHeader
        backHref="/manage"
        backLabel="Back to Managed Events"
        title={event.title}
        rightAction={
          <button
            type="button"
            onClick={handleSharePublicLink}
            aria-label="Share public event link"
            className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform"
          >
            <Share2 className="w-[18px] h-[18px]" aria-hidden="true" />
          </button>
        }
        subContent={
          <div className="pb-2.5 flex items-center px-2 gap-0.5">
            <button
              type="button"
              onClick={() => scrollMobileTabsBy(-180)}
              disabled={!mobileCanScrollLeft}
              aria-label="Scroll tabs left"
              className="w-6 h-8 flex items-center justify-center text-on-surface-secondary shrink-0 disabled:opacity-25"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <div
              ref={mobileTabScrollRef}
              onScroll={updateScrollButtons}
              className="flex-1 min-w-0 overflow-x-auto no-scrollbar py-0.5"
            >
              <SlidingTabs
                options={MANAGEMENT_HUB_TABS.map((tab) => ({
                  value: tab.id,
                  label: tab.label,
                }))}
                value={activeTab}
                onChange={setActiveTab}
                ariaLabel="Event management sections"
                className="!rounded-full bg-white/55 border border-white/80 p-1"
                buttonClassName="min-h-[34px] px-3.5 !rounded-full text-[12px] shrink-0 whitespace-nowrap"
                pillClassName="bg-[#1D4ED8] rounded-full shadow-sm"
                activeTextClassName="text-white font-semibold"
                inactiveTextClassName="text-on-surface-secondary font-medium"
              />
            </div>
            <button
              type="button"
              onClick={() => scrollMobileTabsBy(180)}
              disabled={!mobileCanScrollRight}
              aria-label="Scroll tabs right"
              className="w-6 h-8 flex items-center justify-center text-on-surface-secondary shrink-0 disabled:opacity-25"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        }
      />

      {/* Mobile Metadata Strip directly below SlidingTabs */}
      <div className="md:hidden flex items-center justify-between gap-2 px-0.5">
        <Link
          href={`/event/${event.slug}`}
          className="font-mono text-[11.5px] text-on-surface-secondary hover:text-primary truncate"
        >
          /manage/{event.slug}
        </Link>
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${
            MOBILE_STATUS_BADGE[event.status] || MOBILE_STATUS_BADGE.draft
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {/* Desktop Header */}
      <header className="hidden md:flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/manage"
            className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-primary hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>/manage/{event.slug}</span>
          </Link>
          <Link
            href={`/event/${event.slug}`}
            className="btn-glass-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded font-label text-label-sm"
          >
            <span>View public page</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-headline text-headline-lg text-on-surface">{event.title}</h1>
          <span
            className={`px-2.5 py-1 rounded-sm font-label text-label-sm ${
              STATUS_BADGE[event.status] || STATUS_BADGE.draft
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </header>

      {isReadOnly && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-md bg-primary-container/60 border border-primary/20 text-primary font-label text-label-sm flex items-center gap-2"
        >
          <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Read-only view — you don&apos;t have permission to modify this event.</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm break-words overflow-hidden"
        >
          {error}
        </div>
      )}

      {/* Desktop Horizontal Management Hub Tab Bar */}
      <div className="hidden md:flex items-center gap-1.5 w-full">
        <button
          type="button"
          onClick={() => scrollTabsBy(-220)}
          disabled={!canScrollLeft}
          aria-label="Scroll management tabs left"
          className="w-8 h-9 shrink-0 rounded-md glass-subtle border border-white/40 flex items-center justify-center text-on-surface-secondary hover:text-primary transition-all duration-200 disabled:opacity-30 disabled:pointer-events-none"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="relative flex-1 min-w-0">
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute left-0 top-0 bottom-0 w-8 z-20 rounded-l-md bg-gradient-to-r from-[#EAF2FF]/90 via-[#EAF2FF]/50 to-transparent transition-opacity duration-200 ${
              canScrollLeft ? "opacity-100" : "opacity-0"
            }`}
          />
          <div
            ref={tabScrollRef}
            onScroll={updateScrollButtons}
            className="w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            <SlidingTabs
              options={MANAGEMENT_HUB_TABS.map((tab) => ({
                value: tab.id,
                label: tab.label,
              }))}
              value={activeTab}
              onChange={setActiveTab}
              ariaLabel="Event management sections"
              buttonClassName="px-3.5 py-2 min-h-[36px] font-label text-label-md shrink-0 whitespace-nowrap"
            />
          </div>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute right-0 top-0 bottom-0 w-8 z-20 rounded-r-md bg-gradient-to-l from-[#EAF2FF]/90 via-[#EAF2FF]/50 to-transparent transition-opacity duration-200 ${
              canScrollRight ? "opacity-100" : "opacity-0"
            }`}
          />
        </div>

        <button
          type="button"
          onClick={() => scrollTabsBy(220)}
          disabled={!canScrollRight}
          aria-label="Scroll management tabs right"
          className="w-8 h-9 shrink-0 rounded-md glass-subtle border border-white/40 flex items-center justify-center text-on-surface-secondary hover:text-primary transition-all duration-200 disabled:opacity-30 disabled:pointer-events-none"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Active Tab Panel */}
      <div key={activeTab} className="min-h-[640px] animate-fade-in-up">
        {/* TAB: Overview */}
      {activeTab === "overview" && (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="glass-panel rounded-md p-4 flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-muted">Registrations</span>
              <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                {event.registered_count}
                {event.max_seats ? ` / ${event.max_seats}` : ""}
              </span>
              <span className="font-body text-body-sm text-on-surface-secondary">
                {event.enable_waitlist ? "Waitlist enabled" : "Direct confirmation"}
              </span>
            </div>
            <div className="glass-panel rounded-md p-4 flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-muted">Community</span>
              <span className="font-headline text-headline-md text-on-surface">
                {event.community_name}
              </span>
              <span className="font-body text-body-sm text-on-surface-secondary capitalize">
                {event.community_kind} · {event.attendance_mode} attendance
              </span>
            </div>
            <div className="glass-panel rounded-md p-4 flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-muted">Approver</span>
              <span className="font-headline text-headline-md text-on-surface">
                {event.approver_name || "Unassigned"}
              </span>
              <span className="font-body text-body-sm text-on-surface-secondary">
                {event.approval_notes || "No review notes yet"}
              </span>
            </div>
          </div>

          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col gap-1.5 text-body-sm text-on-surface-secondary">
              <div className="inline-flex items-center gap-2">
                <Calendar className="w-4 h-4 text-primary" aria-hidden="true" />
                <span>{new Date(event.start_at).toLocaleString()}</span>
              </div>
              <div className="inline-flex items-center gap-2">
                <MapPin className="w-4 h-4 text-primary" aria-hidden="true" />
                <span>
                  {event.event_mode === "online" ? "Online" : event.venue || "Campus venue"}
                </span>
              </div>
              {(event.created_by?.full_name || event.created_by_name) && (
                <div
                  className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
                  title={[
                    event.created_by?.email,
                    event.created_by?.role ? formatCreatorRole(event.created_by.role) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                >
                  <User className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                  <span>
                    Created by{" "}
                    <span className="font-medium text-on-surface">
                      {event.created_by?.full_name || event.created_by_name}
                    </span>
                  </span>
                  {event.created_by?.role && (
                    <span className="text-on-surface-muted">
                      ({formatCreatorRole(event.created_by.role)})
                    </span>
                  )}
                  {event.created_by?.email && (
                    <span className="text-on-surface-muted break-all">
                      · {event.created_by.email}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-stretch gap-2.5 w-full md:w-auto">
              {event.can_edit && (event.status === "draft" || event.status === "rejected") && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleStatusAction("submit")}
                  className="btn-glass-tint flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] md:min-h-[36px] px-3.5 py-2 rounded-xl md:rounded font-label text-[13px] md:text-label-sm font-semibold"
                >
                  {pendingAction === "submit" && (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {pendingAction === "submit" ? "Submitting..." : "Submit for Approval"}
                  </span>
                </button>
              )}
              {event.can_approve && event.status === "pending_approval" && (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setShowRejectBox((prev) => {
                        const next = !prev;
                        if (!next) setRejectNotes("");
                        return next;
                      });
                    }}
                    className="btn-glass-danger flex-1 min-w-0 md:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] md:min-h-[36px] px-3 md:px-3.5 py-2 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold whitespace-nowrap"
                  >
                    {pendingAction === "reject" ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{pendingAction === "reject" ? "Rejecting..." : "Reject"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleStatusAction("approve")}
                    className="btn-glass-primary flex-1 min-w-0 md:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] md:min-h-[36px] px-3 md:px-3.5 py-2 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold whitespace-nowrap"
                  >
                    {pendingAction === "approve" ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    {pendingAction === "approve" ? (
                      <span>Approving...</span>
                    ) : (
                      <>
                        <span className="sm:hidden">Approve</span>
                        <span className="hidden sm:inline">Approve &amp; Publish</span>
                      </>
                    )}
                  </button>
                </>
              )}
              {(event.can_edit || event.can_approve) && event.status === "published" && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleStatusAction("complete")}
                  className="btn-glass-secondary flex-1 md:flex-none inline-flex items-center justify-center gap-1.5 min-h-[40px] md:min-h-[36px] px-3.5 py-2 rounded-xl md:rounded font-label text-[13px] md:text-label-sm font-semibold"
                >
                  {pendingAction === "complete" && (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {pendingAction === "complete" ? "Updating..." : "Mark Completed"}
                  </span>
                </button>
              )}
            </div>
            </div>

            {showRejectBox && event.can_approve && event.status === "pending_approval" && (
              <div className="pt-3 border-t border-border-subtle/60 flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  disabled={actionBusy}
                  value={rejectNotes}
                  onChange={(e) => setRejectNotes(e.target.value)}
                  placeholder="Reason for rejection (optional)"
                  aria-label={`Rejection reason for ${event.title}`}
                  className="flex-1 min-w-0 min-h-[38px] px-3 rounded bg-white border border-border-subtle font-body text-body-sm text-on-surface disabled:opacity-60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleStatusAction("reject", rejectNotes.trim())}
                    className="btn-glass-danger-solid inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-semibold whitespace-nowrap"
                  >
                    {pendingAction === "reject" && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    )}
                    <span>{pendingAction === "reject" ? "Rejecting..." : "Confirm Reject"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setShowRejectBox(false);
                      setRejectNotes("");
                    }}
                    className="btn-glass-secondary inline-flex items-center justify-center min-h-[38px] px-3.5 py-1.5 rounded-xl md:rounded font-label text-xs md:text-label-sm font-medium whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: Edit Event */}
      {activeTab === "edit" && (
        event.can_edit || event.can_view_manage ? (
          <EventEditor event={event} onUpdated={setEvent} readOnly={!event.can_edit} />
        ) : (
          <div className="glass-panel rounded-md p-6 text-body-md text-on-surface-muted">
            You do not have edit permissions for this event.
          </div>
        )
      )}

      {/* TAB: Guests */}
      {activeTab === "guests" && (
        <GuestsPanel
          event={event}
          readOnly={!(event.can_verify || event.can_edit || event.can_scan)}
        />
      )}

      {/* TAB: Insights */}
      {activeTab === "insights" && <InsightsPanel event={event} />}

      {/* TAB: Team & Collaborators */}
      {activeTab === "team" && (
        <CollaboratorsPanel
          eventId={event.id}
          canManage={event.can_manage_collaborators}
        />
      )}

      {/* Phase 3 Active Tabs */}
      {activeTab === "payments" && (
        <PaymentsWaitlistPanel eventId={event.id} readOnly={!event.can_verify} />
      )}
      {activeTab === "builder" && (
        <TemplateBuilderPanel
          eventId={event.id}
          eventTitle={event.title}
          eventVenue={event.event_mode === "online" ? "Online" : event.venue}
          eventDateLabel={new Date(event.start_at).toLocaleDateString("en-IN", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
          readOnly={!event.can_customize_templates}
        />
      )}
      {activeTab === "scanner" && (
        event.can_scan || event.can_edit || event.can_view_manage ? (
          <QRScannerPanel
            event={event}
            onEventUpdated={setEvent}
            readOnly={!event.can_scan}
          />
        ) : (
          <div className="glass-panel rounded-md p-6 text-body-md text-on-surface-muted">
            You do not have scanner permissions for this event. Ask an organizer to invite you as a Scanner collaborator.
          </div>
        )
      )}
      {activeTab === "reports" && (
        event.can_generate_od ||
        event.can_create_report ||
        event.can_manage_certificates ||
        event.can_view_manage ||
        event.timeline_bucket === "past" ? (
          <ODAndReportsPanel
            event={event}
            readOnly={
              !(
                event.can_generate_od ||
                event.can_create_report ||
                event.can_manage_certificates
              )
            }
          />
        ) : (
          <div className="glass-panel rounded-md p-6 text-body-md text-on-surface-muted">
            OD Letters, Post-Event Reports, and Certificate Delivery require organizer, coordinator, or HOD access.
          </div>
        )
      )}
      </div>
    </div>
  );
}
