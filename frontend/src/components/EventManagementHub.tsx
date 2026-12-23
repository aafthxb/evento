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
  MapPin,
  XCircle,
} from "lucide-react";

import { CollaboratorsPanel } from "@/components/CollaboratorsPanel";
import { EventEditor } from "@/components/EventEditor";
import { GuestsPanel } from "@/components/GuestsPanel";
import { InsightsPanel } from "@/components/InsightsPanel";
import { ODAndReportsPanel } from "@/components/ODAndReportsPanel";
import { PastParticipantsLookup } from "@/components/PastParticipantsLookup";
import { PaymentsWaitlistPanel } from "@/components/PaymentsWaitlistPanel";
import { QRScannerPanel } from "@/components/QRScannerPanel";
import { TemplateBuilderPanel } from "@/components/TemplateBuilderPanel";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { MANAGEMENT_HUB_TABS, type ManagementHubTabId } from "@/config/brand";
import {
  ApiError,
  eventsApi,
  getAccessToken,
  type EventDetail,
} from "@/lib/api";

const STATUS_BADGE: Record<string, string> = {
  published: "bg-status-live-bg text-status-live",
  completed: "bg-primary-container text-primary",
  pending_approval: "bg-status-warning-bg text-status-warning",
  rejected: "bg-status-danger-bg text-status-danger",
  draft: "bg-surface-subtle text-on-surface-secondary",
};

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
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollButtons = useCallback(() => {
    const el = tabScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;

    updateScrollButtons();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateScrollButtons);
      resizeObserver.observe(el);
    }

    window.addEventListener("resize", updateScrollButtons);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateScrollButtons);
    };
  }, [event, updateScrollButtons]);

  const scrollTabsBy = (delta: number) => {
    tabScrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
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
    action: "submit" | "approve" | "reject" | "complete" | "publish"
  ) => {
    if (!event) return;
    const notes =
      action === "reject" ? window.prompt("Reason for rejection (optional):") || "" : "";
    setActionBusy(true);
    setError(null);
    try {
      const updated = await eventsApi.transitionStatus(event.id, action, notes);
      setEvent(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-md p-8 text-center font-body text-body-md text-on-surface-muted">
        Loading Event Management Hub...
      </div>
    );
  }

  if (!event) {
    return (
      <div className="glass-panel rounded-md p-8 flex flex-col items-center gap-3 text-center">
        <p className="font-body text-body-md text-status-danger">{error || "Event not found."}</p>
        <Link href="/manage" className="font-label text-label-md text-primary hover:underline">
          ← Back to Managed Events
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-col gap-2">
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary"
          >
            <span>View public page</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-headline text-headline-lg text-on-surface">{event.title}</h1>
          <span
            className={`px-2.5 py-1 rounded-sm font-label text-label-sm capitalize ${
              STATUS_BADGE[event.status] || STATUS_BADGE.draft
            }`}
          >
            {event.status.replace("_", " ")}
          </span>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {/* Horizontal Management Hub Tab Bar */}
      <div className="flex items-center gap-1.5 w-full">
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

          <section className="glass-panel rounded-md p-5 flex flex-wrap items-center justify-between gap-4">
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
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {event.can_edit && (event.status === "draft" || event.status === "rejected") && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleStatusAction("submit")}
                  className="px-3.5 py-2 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                >
                  Submit for Approval
                </button>
              )}
              {event.can_approve && event.status === "pending_approval" && (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleStatusAction("reject")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-status-danger-bg text-status-danger font-label text-label-sm"
                  >
                    <XCircle className="w-4 h-4" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleStatusAction("approve")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm"
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>Approve &amp; Publish</span>
                  </button>
                </>
              )}
              {(event.can_edit || event.can_approve) && event.status === "published" && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleStatusAction("complete")}
                  className="px-3.5 py-2 rounded glass-input font-label text-label-sm text-on-surface"
                >
                  Mark Completed
                </button>
              )}
            </div>
          </section>

          <PastParticipantsLookup
            eventId={event.id}
            isPast={event.timeline_bucket === "past"}
          />
        </div>
      )}

      {/* TAB: Edit Event */}
      {activeTab === "edit" && (
        event.can_edit ? (
          <EventEditor event={event} onUpdated={setEvent} />
        ) : (
          <div className="glass-panel rounded-md p-6 text-body-md text-on-surface-muted">
            You do not have edit permissions for this event.
          </div>
        )
      )}

      {/* TAB: Guests */}
      {activeTab === "guests" && <GuestsPanel event={event} />}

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
      {activeTab === "payments" && <PaymentsWaitlistPanel eventId={event.id} />}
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
        />
      )}
      {activeTab === "scanner" && (
        event.can_scan || event.can_edit ? (
          <QRScannerPanel event={event} onEventUpdated={setEvent} />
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
        event.timeline_bucket === "past" ? (
          <ODAndReportsPanel event={event} />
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
