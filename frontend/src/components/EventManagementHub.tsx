"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Loader2,
  MapPin,
  QrCode,
  Share2,
  User,
  XCircle,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { refreshNotifications } from "@/components/NotificationBell";
import { EventManagementHubSkeleton } from "@/components/PageSkeletons";
import { useToast } from "@/components/ToastProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";

function HubPanelLoading() {
  return (
    <div className="glass-panel rounded-md p-6 flex flex-col gap-3" aria-busy="true">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <Skeleton className="h-40 w-full rounded" />
    </div>
  );
}

const CollaboratorsPanel = dynamic(
  () => import("@/components/CollaboratorsPanel").then((m) => m.CollaboratorsPanel),
  { ssr: false, loading: HubPanelLoading }
);
const EventEditor = dynamic(
  () => import("@/components/EventEditor").then((m) => m.EventEditor),
  { ssr: false, loading: HubPanelLoading }
);
const GuestsPanel = dynamic(
  () => import("@/components/GuestsPanel").then((m) => m.GuestsPanel),
  { ssr: false, loading: HubPanelLoading }
);
const InsightsPanel = dynamic(
  () => import("@/components/InsightsPanel").then((m) => m.InsightsPanel),
  { ssr: false, loading: HubPanelLoading }
);
const ODAndReportsPanel = dynamic(
  () => import("@/components/ODAndReportsPanel").then((m) => m.ODAndReportsPanel),
  { ssr: false, loading: HubPanelLoading }
);
const PaymentsWaitlistPanel = dynamic(
  () => import("@/components/PaymentsWaitlistPanel").then((m) => m.PaymentsWaitlistPanel),
  { ssr: false, loading: HubPanelLoading }
);
const QRScannerPanel = dynamic(
  () => import("@/components/QRScannerPanel").then((m) => m.QRScannerPanel),
  { ssr: false, loading: HubPanelLoading }
);
const TemplateBuilderPanel = dynamic(
  () => import("@/components/TemplateBuilderPanel").then((m) => m.TemplateBuilderPanel),
  { ssr: false, loading: HubPanelLoading }
);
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
  type EventStatusAction,
} from "@/lib/api";
import { emitDataSync } from "@/lib/dataSync";
import {
  canApproveEventGuests,
  canManageOwnEvent,
  isEventCreator,
} from "@/lib/permissions";

const STATUS_BADGE: Record<string, string> = {
  published: "bg-status-live-bg text-status-live border border-status-live/25",
  completed: "bg-primary-container text-primary border border-primary/25",
  pending_approval: "bg-status-warning-bg text-status-warning border border-status-warning/25",
  rejected: "bg-status-danger-bg text-status-danger border border-status-danger/25",
  draft: "bg-surface-subtle text-on-surface-secondary border border-border-subtle",
};

const MOBILE_STATUS_BADGE: Record<string, string> = {
  published: "bg-emerald-500/15 text-emerald-700 border border-emerald-500/25",
  completed: "bg-[#1D4ED8]/10 text-primary border border-primary/25",
  pending_approval: "bg-amber-500/15 text-amber-800 border border-amber-500/25",
  rejected: "bg-rose-500/15 text-rose-700 border border-rose-500/25",
  draft: "bg-slate-200/80 text-on-surface-secondary border border-slate-300/70",
};

const STATUS_DOT: Record<string, string> = {
  published: "bg-status-live",
  completed: "bg-primary",
  pending_approval: "bg-status-warning",
  rejected: "bg-status-danger",
  draft: "bg-on-surface-muted",
};

interface StatusMenuOption {
  action: EventStatusAction;
  label: string;
  description: string;
  dotClass: string;
  confirmIfRegistered?: boolean;
  confirmComplete?: boolean;
}

interface StatusDropdownPillProps {
  status: string;
  statusLabel: string;
  options: StatusMenuOption[];
  busy: boolean;
  onSelect: (option: StatusMenuOption) => void;
  variant?: "desktop" | "mobile";
  align?: "left" | "right";
}

function StatusDropdownPill({
  status,
  statusLabel,
  options,
  busy,
  onSelect,
  variant = "desktop",
  align = "right",
}: StatusDropdownPillProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const badgeClass =
    variant === "mobile"
      ? MOBILE_STATUS_BADGE[status] || MOBILE_STATUS_BADGE.draft
      : STATUS_BADGE[status] || STATUS_BADGE.draft;
  const dotClass = STATUS_DOT[status] || STATUS_DOT.draft;
  const sizeClass =
    variant === "mobile"
      ? "px-2.5 py-1 text-[11.5px] min-h-[30px]"
      : "px-3 py-1.5 text-label-sm min-h-[34px]";

  if (options.length === 0) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full font-label font-semibold whitespace-nowrap shrink-0 ${sizeClass} ${badgeClass}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
        <span>{statusLabel}</span>
      </span>
    );
  }

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Change event status (currently ${statusLabel})`}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-full font-label font-semibold whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-60 disabled:cursor-not-allowed ${sizeClass} ${badgeClass}`}
      >
        {busy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
        )}
        <span>{statusLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && !busy && (
        <div
          role="menu"
          aria-label="Event status transitions"
          className={`absolute top-full mt-1.5 z-40 w-56 rounded-lg bg-white border border-border-subtle shadow-lg p-1 flex flex-col gap-0.5 ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          <div className="px-2.5 py-1.5 text-[11px] font-label font-medium text-on-surface-muted border-b border-border-subtle/60">
            Change status to
          </div>
          {options.map((option) => (
            <button
              key={`${option.action}-${option.label}`}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onSelect(option);
              }}
              className="w-full text-left px-2.5 py-2 rounded-md hover:bg-surface-subtle transition-colors flex items-start gap-2"
            >
              <span
                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${option.dotClass}`}
                aria-hidden="true"
              />
              <span className="flex flex-col min-w-0">
                <span className="font-label text-label-sm font-semibold text-on-surface leading-tight">
                  {option.label}
                </span>
                <span className="font-body text-[11.5px] text-on-surface-muted leading-snug mt-0.5">
                  {option.description}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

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
  const { user } = useAuth();
  const toast = useToast();
  const [event, setEvent] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<EventStatusAction | null>(null);
  const [confirmUnpublishOpen, setConfirmUnpublishOpen] = useState(false);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState(false);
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

  const handleStatusAction = async (action: EventStatusAction, notes = "") => {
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
      } else if (action === "unpublish") {
        toast.success(`"${event.title}" moved to Draft`);
      } else if (action === "withdraw") {
        toast.success(`Submission withdrawn — "${event.title}" is back in Draft`);
      } else if (action === "reopen") {
        toast.success(`"${event.title}" reopened and is now live`);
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
  const isOwner = isEventCreator(event, user);
  const creatorCanManage = canManageOwnEvent(event, user);
  const effectiveCanEdit = Boolean(event.can_edit || creatorCanManage);
  const effectiveCanDelete = Boolean(event.can_delete || creatorCanManage);
  const effectiveCanManageCollaborators = Boolean(
    event.can_manage_collaborators || creatorCanManage
  );
  const effectiveCanScan = Boolean(event.can_scan || creatorCanManage);
  const effectiveCanVerify = Boolean(event.can_verify || creatorCanManage);
  const effectiveCanCustomizeTemplates = Boolean(
    event.can_customize_templates || creatorCanManage
  );
  const effectiveCanManageCertificates = Boolean(
    event.can_manage_certificates || creatorCanManage
  );
  const effectiveCanGenerateOd = Boolean(event.can_generate_od || creatorCanManage);
  const effectiveCanCreateReport = Boolean(event.can_create_report || creatorCanManage);
  const canPublishDirect = Boolean(event.can_publish_direct);

  const statusOptions: StatusMenuOption[] = [];
  if (event.status === "published") {
    if (effectiveCanEdit) {
      statusOptions.push(
        {
          action: "unpublish",
          label: "Draft (Unpublish)",
          description: "Hide from the public events page",
          dotClass: STATUS_DOT.draft,
          confirmIfRegistered: true,
        },
        {
          action: "complete",
          label: "Completed",
          description: "Mark this event as finished",
          dotClass: STATUS_DOT.completed,
          confirmComplete: true,
        }
      );
    }
  } else if (event.status === "completed") {
    if (effectiveCanEdit && (canPublishDirect || event.can_approve)) {
      statusOptions.push({
        action: "reopen",
        label: "Published (Reopen)",
        description: "Make the public page live again",
        dotClass: STATUS_DOT.published,
      });
    }
    if (effectiveCanEdit) {
      statusOptions.push({
        action: "unpublish",
        label: "Draft",
        description: "Move back to draft status",
        dotClass: STATUS_DOT.draft,
      });
    }
  } else if (event.status === "draft" || event.status === "rejected") {
    if (canPublishDirect) {
      statusOptions.push({
        action: "publish",
        label: "Published",
        description: "Publish directly to the public feed",
        dotClass: STATUS_DOT.published,
      });
    } else if (effectiveCanEdit) {
      statusOptions.push({
        action: "submit",
        label: "Submit for Approval",
        description: "Send to an approver for review",
        dotClass: STATUS_DOT.pending_approval,
      });
    }
  } else if (event.status === "pending_approval") {
    if (event.can_approve) {
      statusOptions.push({
        action: "approve",
        label: "Approve & Publish",
        description: "Approve and make the event live",
        dotClass: STATUS_DOT.published,
      });
    }
    if (effectiveCanEdit || event.can_approve || isOwner) {
      statusOptions.push({
        action: "withdraw",
        label: "Move back to Draft",
        description: "Withdraw this approval submission",
        dotClass: STATUS_DOT.draft,
      });
    }
  }

  const handleSelectStatusOption = (option: StatusMenuOption) => {
    if (
      option.confirmIfRegistered &&
      event.status === "published" &&
      event.registered_count > 0
    ) {
      setConfirmUnpublishOpen(true);
      return;
    }
    if (option.confirmComplete) {
      setConfirmCompleteOpen(true);
      return;
    }
    void handleStatusAction(option.action);
  };

  const canManageGuests = Boolean(
    effectiveCanVerify || effectiveCanEdit || canApproveEventGuests(event, user)
  );
  const hasAnyWritePermission = Boolean(
    effectiveCanEdit ||
      effectiveCanDelete ||
      event.can_approve ||
      effectiveCanManageCollaborators ||
      effectiveCanScan ||
      effectiveCanVerify ||
      canManageGuests ||
      effectiveCanCustomizeTemplates ||
      effectiveCanManageCertificates ||
      effectiveCanGenerateOd ||
      effectiveCanCreateReport
  );
  const canAccessHub = Boolean(event.can_view_manage || hasAnyWritePermission);
  const isReadOnly = Boolean(event.can_view_manage && !hasAnyWritePermission);

  if (!canAccessHub) {
    return (
      <div className="flex flex-col gap-4">
        <MobileHeader
          backHref={`/event/${event.slug}`}
          backLabel="Back to Event"
          title="Access Denied"
        />
        <div className="glass-panel rounded-md p-8 flex flex-col items-center gap-3 text-center mt-1 md:mt-0">
          <h1 className="font-headline text-headline-md text-on-surface">
            Access Denied
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            You do not have permission to manage &ldquo;{event.title}&rdquo;.
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={`/event/${event.slug}`}
              className="btn-glass-primary inline-flex items-center min-h-[40px] px-4 py-2 rounded font-label text-label-md"
            >
              Back to Event
            </Link>
            <Link
              href="/"
              className="btn-glass-secondary inline-flex items-center min-h-[40px] px-4 py-2 rounded font-label text-label-md"
            >
              Explore Events
            </Link>
          </div>
        </div>
      </div>
    );
  }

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
      <div className="md:hidden flex flex-wrap items-center justify-between gap-2 px-0.5">
        <Link
          href={`/manage`}
          className="font-mono text-[11.5px] text-on-surface-secondary hover:text-primary truncate max-w-full"
        >
          /manage/{event.slug}
        </Link>
        <div className="flex flex-row flex-wrap items-center gap-2.5">
          <StatusDropdownPill
            status={event.status}
            statusLabel={statusLabel}
            options={statusOptions}
            busy={actionBusy}
            onSelect={handleSelectStatusOption}
            variant="mobile"
            align="left"
          />
          <Link
            href={`/event/${event.slug}`}
            className="btn-glass-secondary inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-label text-[11.5px] font-medium whitespace-nowrap shrink-0 min-h-[30px]"
          >
            <span>View public page</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Desktop Header */}
      <header className="hidden md:flex flex-col gap-2">
        <div className="flex items-center">
          <Link
            href="/manage"
            className="inline-flex items-center gap-1.5 font-mono text-mono-sm text-primary hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>/manage/{event.slug}</span>
          </Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-headline text-headline-lg text-on-surface min-w-0">
            {event.title}
          </h1>
          <div className="flex flex-row flex-wrap items-center gap-2.5 shrink-0">
            <StatusDropdownPill
              status={event.status}
              statusLabel={statusLabel}
              options={statusOptions}
              busy={actionBusy}
              onSelect={handleSelectStatusOption}
              variant="desktop"
              align="right"
            />
            <Link
              href={`/event/${event.slug}`}
              className="btn-glass-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded font-label text-label-sm whitespace-nowrap shrink-0 min-h-[34px]"
            >
              <span>View public page</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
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
              {(effectiveCanScan || effectiveCanEdit || event.can_view_manage) && (
                <button
                  type="button"
                  onClick={() => setActiveTab("scanner")}
                  className="md:hidden btn-glass-primary flex-1 inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl font-label text-[13px] font-semibold whitespace-nowrap"
                >
                  <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Open QR Scanner</span>
                </button>
              )}
              {effectiveCanEdit && (event.status === "draft" || event.status === "rejected") && (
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
        effectiveCanEdit || event.can_view_manage ? (
          <EventEditor
            event={{
              ...event,
              can_edit: effectiveCanEdit,
              can_delete: effectiveCanDelete,
            }}
            onUpdated={setEvent}
            readOnly={!effectiveCanEdit}
            pendingStatusAction={pendingAction}
            onRequestComplete={() => setConfirmCompleteOpen(true)}
          />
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
          readOnly={!canManageGuests}
          canApprove={canManageGuests}
          canScan={effectiveCanScan}
        />
      )}

      {/* TAB: Insights */}
      {activeTab === "insights" && <InsightsPanel event={event} />}

      {/* TAB: Team & Collaborators */}
      {activeTab === "team" && (
        <CollaboratorsPanel
          eventId={event.id}
          canManage={effectiveCanManageCollaborators}
        />
      )}

      {/* Phase 3 Active Tabs */}
      {activeTab === "payments" && (
        <PaymentsWaitlistPanel eventId={event.id} readOnly={!effectiveCanVerify} />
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
          readOnly={!effectiveCanCustomizeTemplates}
        />
      )}
      {activeTab === "scanner" && (
        effectiveCanScan || effectiveCanEdit || event.can_view_manage ? (
          <QRScannerPanel
            event={event}
            readOnly={!effectiveCanScan}
          />
        ) : (
          <div className="glass-panel rounded-md p-6 text-body-md text-on-surface-muted">
            You do not have scanner permissions for this event. Ask an organizer to invite you as a Scanner collaborator.
          </div>
        )
      )}
      {activeTab === "reports" && (
        effectiveCanGenerateOd ||
        effectiveCanCreateReport ||
        effectiveCanManageCertificates ||
        event.can_view_manage ||
        event.timeline_bucket === "past" ? (
          <ODAndReportsPanel
            event={event}
            canGenerateOd={effectiveCanGenerateOd}
            canCreateReport={effectiveCanCreateReport}
            canManageCertificates={effectiveCanManageCertificates}
            readOnly={
              !(
                effectiveCanGenerateOd ||
                effectiveCanCreateReport ||
                effectiveCanManageCertificates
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

      <AdminModal
        open={confirmUnpublishOpen}
        title="Unpublish event?"
        subtitle={event.title}
        closeLabel="Cancel unpublish"
        onClose={() => {
          if (!actionBusy) setConfirmUnpublishOpen(false);
        }}
      >
        <div className="flex items-start gap-3 p-3.5 rounded-md bg-status-warning-bg border border-status-warning/25 text-status-warning">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-body text-body-sm text-on-surface">
            This event currently has{" "}
            <span className="font-semibold tabular-nums">{event.registered_count}</span>{" "}
            registered {event.registered_count === 1 ? "attendee" : "attendees"}. Moving it back
            to <span className="font-semibold">Draft</span> will hide the public event page from
            attendees until it is published again.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => setConfirmUnpublishOpen(false)}
            className="btn-glass-secondary min-h-[38px] px-4 py-1.5 rounded font-label text-label-sm font-medium disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => {
              setConfirmUnpublishOpen(false);
              void handleStatusAction("unpublish");
            }}
            className="btn-glass-danger-solid inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded font-label text-label-sm font-semibold disabled:opacity-60"
          >
            {pendingAction === "unpublish" && (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>Unpublish Event</span>
          </button>
        </div>
      </AdminModal>

      <AdminModal
        open={confirmCompleteOpen}
        title="Mark event as completed?"
        subtitle={event.title}
        closeLabel="Cancel mark completed"
        onClose={() => {
          if (!actionBusy) setConfirmCompleteOpen(false);
        }}
      >
        <div className="flex items-start gap-3 p-3.5 rounded-md bg-primary-container/60 border border-primary/20 text-primary">
          <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-body text-body-sm text-on-surface">
            This will mark{" "}
            <span className="font-semibold">&ldquo;{event.title}&rdquo;</span> as{" "}
            <span className="font-semibold">Completed</span> immediately without affecting any
            unsaved edits. Authorized editors can reopen it or move it back to Draft later.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => setConfirmCompleteOpen(false)}
            className="btn-glass-secondary min-h-[38px] px-4 py-1.5 rounded font-label text-label-sm font-medium disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => {
              setConfirmCompleteOpen(false);
              void handleStatusAction("complete");
            }}
            className="btn-glass-primary inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded font-label text-label-sm font-semibold disabled:opacity-60"
          >
            {pendingAction === "complete" && (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>Mark Completed</span>
          </button>
        </div>
      </AdminModal>
    </div>
  );
}
