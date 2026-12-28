"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import {
  ACCESS_TOKEN_KEY,
  ApiError,
  AUTH_CLEARED_EVENT,
  CACHE_KEYS,
  getAccessToken,
  notificationsApi,
  type EventSummary,
  type NotificationItem,
  type NotificationKind,
  type NotificationListResponse,
} from "@/lib/api";
import { emitDataSync, useDataSync } from "@/lib/dataSync";
import { isSafeInternalPath } from "@/lib/htmlSanitize";
import { readMemoryCache, writeMemoryCache } from "@/lib/memoryCache";
import {
  formatExactDateTime,
  formatRelativeTime,
  getSubmissionTimestamp,
} from "@/lib/timeFormat";

interface NotificationStoreState {
  items: NotificationItem[];
  unreadCount: number;
  loading: boolean;
  refreshing: boolean;
  hasLoaded: boolean;
  error: string | null;
}

const INITIAL_STATE: NotificationStoreState = {
  items: [],
  unreadCount: 0,
  loading: false,
  refreshing: false,
  hasLoaded: false,
  error: null,
};

let storeState: NotificationStoreState = { ...INITIAL_STATE };
let storeRevision = 0;
let inFlightFetch: Promise<void> | null = null;
let authListenerAttached = false;
const listeners = new Set<() => void>();

function emitStore() {
  for (const listener of listeners) {
    listener();
  }
}

function syncNotificationCache(items: NotificationItem[], unreadCount: number) {
  writeMemoryCache<NotificationListResponse>(CACHE_KEYS.notifications(), {
    items,
    unread_count: unreadCount,
  });
}

function hydrateFromMemoryCache(): boolean {
  if (storeState.hasLoaded) return true;
  const cached = readMemoryCache<NotificationListResponse>(
    CACHE_KEYS.notifications()
  );
  if (!cached) return false;
  storeState = {
    items: cached.data.items,
    unreadCount: cached.data.unread_count,
    loading: false,
    refreshing: false,
    hasLoaded: true,
    error: null,
  };
  emitStore();
  return true;
}

function resetStore() {
  storeRevision++;
  storeState = { ...INITIAL_STATE };
  inFlightFetch = null;
  emitStore();
}

function ensureAuthListener() {
  if (authListenerAttached || typeof window === "undefined") return;
  authListenerAttached = true;
  window.addEventListener(AUTH_CLEARED_EVENT, resetStore);
  window.addEventListener("storage", (event) => {
    if (event.key === ACCESS_TOKEN_KEY && event.newValue !== event.oldValue) {
      resetStore();
    }
  });
}

export function refreshNotifications(options?: { force?: boolean }): Promise<void> {
  if (!getAccessToken()) {
    resetStore();
    return Promise.resolve();
  }
  if (inFlightFetch && !options?.force) {
    return inFlightFetch;
  }

  hydrateFromMemoryCache();
  const fetchRevision = storeRevision;

  storeState = {
    ...storeState,
    loading: !storeState.hasLoaded,
    refreshing: storeState.hasLoaded,
    error: storeState.hasLoaded ? storeState.error : null,
  };
  emitStore();

  const request = notificationsApi
    .list(20)
    .then((res) => {
      if (inFlightFetch !== request || storeRevision !== fetchRevision) return;
      if (!getAccessToken()) {
        resetStore();
        return;
      }
      storeState = {
        items: res.items,
        unreadCount: res.unread_count,
        loading: false,
        refreshing: false,
        hasLoaded: true,
        error: null,
      };
      syncNotificationCache(res.items, res.unread_count);
      emitStore();
    })
    .catch((err) => {
      if (inFlightFetch !== request || storeRevision !== fetchRevision) return;
      if (err instanceof ApiError && err.status === 401) {
        resetStore();
        return;
      }
      const message =
        err instanceof ApiError && err.message.trim()
          ? err.message.trim()
          : "Could not load notifications.";
      storeState = {
        ...storeState,
        loading: false,
        refreshing: false,
        hasLoaded: true,
        error: message,
      };
      emitStore();
    })
    .finally(() => {
      if (inFlightFetch === request) {
        inFlightFetch = null;
      }
    });

  inFlightFetch = request;
  return request;
}

function KindIcon({ kind }: { kind: NotificationKind }) {
  switch (kind) {
    case "event_approved":
      return (
        <span className="w-8 h-8 rounded-full bg-emerald-500/12 text-emerald-700 flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
        </span>
      );
    case "event_rejected":
      return (
        <span className="w-8 h-8 rounded-full bg-rose-500/12 text-rose-700 flex items-center justify-center shrink-0">
          <XCircle className="w-4 h-4" aria-hidden="true" />
        </span>
      );
    case "event_pending_approval":
      return (
        <span className="w-8 h-8 rounded-full bg-amber-500/12 text-amber-700 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4" aria-hidden="true" />
        </span>
      );
    default:
      return (
        <span className="w-8 h-8 rounded-full bg-[#1D4ED8]/10 text-primary flex items-center justify-center shrink-0">
          <Bell className="w-4 h-4" aria-hidden="true" />
        </span>
      );
  }
}

export interface NotificationBellProps {
  pendingApprovals?: EventSummary[];
  className?: string;
}

export function NotificationBell({
  pendingApprovals = [],
  className = "",
}: NotificationBellProps) {
  const router = useRouter();
  const { user, authLoading } = useAuth();
  const toast = useToast();
  const [snapshot, setSnapshot] = useState<NotificationStoreState>(storeState);
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const triggerWrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useDataSync(
    "notifications",
    (event) => {
      if (event.fromBroadcast && getAccessToken()) {
        void refreshNotifications({ force: true });
      }
    },
    { enabled: Boolean(user) }
  );

  useEffect(() => {
    ensureAuthListener();
    const listener = () => setSnapshot(storeState);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const prevUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    const currentUserId = user?.id ?? null;
    if (prevUserIdRef.current !== currentUserId) {
      prevUserIdRef.current = currentUserId;
      resetStore();
    }
    if (!user || !getAccessToken()) {
      resetStore();
      setOpen(false);
      return;
    }
    if (!storeState.hasLoaded && !inFlightFetch) {
      hydrateFromMemoryCache();
      void refreshNotifications();
    }
  }, [authLoading, user]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerWrapRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [open]);

  const extraPendingCount = useMemo(() => {
    if (pendingApprovals.length === 0) return 0;
    const unreadPendingLinks = new Set(
      snapshot.items
        .filter((item) => !item.is_read && item.kind === "event_pending_approval")
        .map((item) => item.link)
    );
    return pendingApprovals.filter(
      (ev) => !unreadPendingLinks.has(`/manage/${ev.slug}`)
    ).length;
  }, [pendingApprovals, snapshot.items]);

  const badgeCount = snapshot.unreadCount + extraPendingCount;

  const toggleOpen = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      if (next && getAccessToken()) {
        void refreshNotifications();
      }
      return next;
    });
  }, []);

  const handleMarkAllRead = useCallback(() => {
    if (storeState.unreadCount === 0) return;
    const prevState = storeState;
    const mutationRevision = ++storeRevision;
    inFlightFetch = null;

    const nextItems = storeState.items.map((item) => ({
      ...item,
      is_read: true,
    }));
    storeState = {
      ...storeState,
      items: nextItems,
      unreadCount: 0,
      error: null,
    };
    syncNotificationCache(nextItems, 0);
    emitStore();

    void notificationsApi
      .markAllRead()
      .then(() => {
        emitDataSync("notifications", {
          source: "NotificationBell",
          action: "update",
        });
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) {
          resetStore();
          return;
        }
        const message =
          err instanceof ApiError && err.message.trim()
            ? err.message.trim()
            : "Could not mark notifications as read.";
        if (storeRevision === mutationRevision) {
          storeState = {
            ...prevState,
            error: message,
          };
          syncNotificationCache(prevState.items, prevState.unreadCount);
          emitStore();
        }
        toast.error(message);
      });
  }, [toast]);

  const handleNotificationClick = useCallback(
    (item: NotificationItem) => {
      if (!item.is_read) {
        const prevState = storeState;
        const mutationRevision = ++storeRevision;
        inFlightFetch = null;

        const nextItems = storeState.items.map((n) =>
          n.id === item.id ? { ...n, is_read: true } : n
        );
        const nextUnread = Math.max(0, storeState.unreadCount - 1);
        storeState = {
          ...storeState,
          items: nextItems,
          unreadCount: nextUnread,
        };
        syncNotificationCache(nextItems, nextUnread);
        emitStore();

        void notificationsApi
          .markRead(item.id)
          .then(() => {
            emitDataSync("notifications", {
              source: "NotificationBell",
              action: "update",
            });
          })
          .catch((err) => {
            if (err instanceof ApiError && err.status === 401) {
              resetStore();
              return;
            }
            if (storeRevision === mutationRevision) {
              storeState = prevState;
              syncNotificationCache(prevState.items, prevState.unreadCount);
            } else {
              const revertedItems = storeState.items.map((n) =>
                n.id === item.id ? { ...n, is_read: false } : n
              );
              const revertedUnread = storeState.unreadCount + 1;
              storeState = {
                ...storeState,
                items: revertedItems,
                unreadCount: revertedUnread,
              };
              syncNotificationCache(revertedItems, revertedUnread);
            }
            emitStore();
            toast.error("Could not mark notification as read.");
          });
      }
      setOpen(false);
      if (isSafeInternalPath(item.link)) {
        router.push(item.link);
      }
    },
    [router, toast]
  );

  const hasContent = snapshot.items.length > 0 || pendingApprovals.length > 0;

  const panelBody = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Notifications"
      className={
        isMobile
          ? "fixed left-3 right-3 top-[calc(env(safe-area-inset-top)+4rem)] z-[101] max-h-[75vh] glass-modal rounded-[22px] overflow-hidden flex flex-col whitespace-normal animate-modal-pop"
          : "absolute right-0 top-full mt-2 z-50 w-[380px] max-w-[calc(100vw-2rem)] max-h-[min(75vh,520px)] glass-modal rounded-2xl overflow-hidden flex flex-col whitespace-normal animate-modal-pop origin-top-right"
      }
    >
      <div className="px-4 py-3 border-b border-white/60 bg-white/40 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="font-headline text-[15px] font-bold text-on-surface truncate">
            Notifications
          </h2>
          {snapshot.unreadCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-primary-container text-primary font-label text-[11px] font-semibold tabular-nums shrink-0">
              {snapshot.unreadCount} new
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {user && (
            <button
              type="button"
              disabled={snapshot.unreadCount === 0}
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[12px] font-semibold text-primary hover:bg-primary-container/70 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Mark all read</span>
            </button>
          )}
          {isMobile && (
            <button
              type="button"
              aria-label="Close notifications"
              onClick={() => setOpen(false)}
              className="w-7 h-7 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-slate-900/5 transition-colors shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="overflow-y-auto overscroll-contain flex-1">
        {snapshot.error && hasContent && (
          <div
            role="alert"
            className="mx-3 my-2.5 px-3 py-2 rounded-xl bg-amber-50/80 border border-amber-200/80 text-amber-900 text-[12px] flex items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle
                className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="min-w-0 leading-snug">
                <p className="font-medium text-amber-900">Couldn&apos;t load notifications</p>
                {snapshot.error !== "Could not load notifications." && (
                  <p className="text-[11.5px] text-amber-800/90 break-words">
                    {snapshot.error}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={snapshot.refreshing}
              onClick={() => void refreshNotifications({ force: true })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/80 border border-amber-200/90 text-[11.5px] font-semibold text-amber-900 hover:bg-white disabled:opacity-60 transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-3 h-3 shrink-0 ${snapshot.refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{snapshot.refreshing ? "Retrying" : "Retry"}</span>
            </button>
          </div>
        )}

        {snapshot.loading && !hasContent ? (
          <div className="p-4 flex flex-col gap-3" aria-busy="true">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-full skeleton-shimmer shrink-0" />
                <div className="flex-1 flex flex-col gap-2 pt-0.5">
                  <div className="h-3.5 w-32 rounded skeleton-shimmer" />
                  <div className="h-3 w-full rounded skeleton-shimmer" />
                </div>
              </div>
            ))}
          </div>
        ) : snapshot.error && !hasContent ? (
          <div
            role="alert"
            className="py-8 px-6 flex flex-col items-center text-center gap-2.5"
          >
            <span className="w-10 h-10 rounded-full bg-amber-500/12 text-amber-700 flex items-center justify-center">
              <AlertCircle className="w-5 h-5" aria-hidden="true" />
            </span>
            <p className="font-headline text-[14px] font-semibold text-on-surface">
              Couldn&apos;t load notifications
            </p>
            {snapshot.error !== "Could not load notifications." && (
              <p className="font-body text-[12px] text-on-surface-muted max-w-[240px] leading-snug break-words">
                {snapshot.error}
              </p>
            )}
            <button
              type="button"
              disabled={snapshot.refreshing}
              onClick={() => void refreshNotifications({ force: true })}
              className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/80 border border-border-subtle text-[12px] font-semibold text-on-surface hover:border-primary/40 hover:text-primary disabled:opacity-60 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${snapshot.refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{snapshot.refreshing ? "Retrying..." : "Retry"}</span>
            </button>
          </div>
        ) : !hasContent ? (
          <div className="py-10 px-6 flex flex-col items-center text-center gap-2">
            <span className="w-11 h-11 rounded-full bg-primary-container/80 text-primary flex items-center justify-center">
              <Bell className="w-5 h-5" aria-hidden="true" />
            </span>
            <p className="font-headline text-[14.5px] font-semibold text-on-surface">
              You&apos;re all caught up
            </p>
            <p className="font-body text-[12.5px] text-on-surface-muted max-w-[230px] leading-snug">
              Event approval decisions and campus updates will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/60">
            {pendingApprovals.length > 0 && (
              <div className="bg-amber-50/55">
                <div className="px-4 pt-2.5 pb-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                    Pending Approvals
                  </span>
                  <span className="text-[11px] font-semibold text-amber-800 tabular-nums">
                    {pendingApprovals.length}
                  </span>
                </div>
                {pendingApprovals.slice(0, 4).map((ev) => {
                  const submittedTs = getSubmissionTimestamp(ev);
                  const relTime = formatRelativeTime(submittedTs);
                  const exactTooltip = formatExactDateTime(submittedTs, {
                    alwaysIncludeYear: true,
                  });
                  return (
                    <Link
                      key={ev.id}
                      href={`/manage/${ev.slug}`}
                      onClick={() => setOpen(false)}
                      className="flex items-start gap-3 px-4 py-2.5 hover:bg-amber-100/50 transition-colors"
                    >
                      <span className="w-8 h-8 rounded-full bg-amber-500/15 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
                        <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-headline text-[13px] font-semibold text-on-surface truncate">
                          {ev.title}
                        </p>
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <p className="font-body text-[12px] text-on-surface-secondary truncate">
                            {ev.community_name} · Awaiting review
                          </p>
                          {relTime && (
                            <time
                              dateTime={submittedTs ?? undefined}
                              title={exactTooltip || undefined}
                              className="text-[11px] font-medium text-on-surface-muted tabular-nums whitespace-nowrap shrink-0"
                            >
                              {relTime}
                            </time>
                          )}
                        </div>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}

            {snapshot.items.map((item) => {
              const relTime = formatRelativeTime(item.created_at);
              const exactTooltip = formatExactDateTime(item.created_at, {
                alwaysIncludeYear: true,
              });
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNotificationClick(item)}
                  className={`w-full text-left flex items-start gap-3 px-4 py-3 transition-colors ${
                    item.is_read
                      ? "hover:bg-white/55"
                      : "bg-blue-50/70 hover:bg-blue-50/95"
                  }`}
                >
                  <KindIcon kind={item.kind} />
                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-headline text-[13px] font-semibold text-on-surface truncate">
                        {item.title}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {relTime && (
                          <span
                            title={exactTooltip || undefined}
                            className="text-[11px] font-medium text-on-surface-muted tabular-nums"
                          >
                            {relTime}
                          </span>
                        )}
                        {!item.is_read && (
                          <span
                            aria-label="Unread"
                            className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0"
                          />
                        )}
                      </span>
                    </div>
                    <p className="font-body text-[12.5px] text-on-surface-secondary leading-snug line-clamp-3 break-words">
                      {item.message}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div ref={triggerWrapRef} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-label={
          badgeCount > 0 ? `Notifications (${badgeCount} unread)` : "Notifications"
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        className="glass-mobile-pill-btn md:glass-panel hover:border-primary/40 relative w-9 h-9 md:w-10 md:h-10 rounded-full flex items-center justify-center text-on-surface shrink-0 active:scale-95 transition-all touch-manipulation"
      >
        <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
        {badgeCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold leading-none flex items-center justify-center ring-2 ring-white tabular-nums"
          >
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        )}
      </button>

      {open &&
        (isMobile && typeof document !== "undefined"
          ? createPortal(
              <>
                <div
                  aria-hidden="true"
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 z-[100] bg-[#0F172A]/25 backdrop-blur-[2px] animate-backdrop-fade"
                />
                {panelBody}
              </>,
              document.body
            )
          : panelBody)}
    </div>
  );
}
