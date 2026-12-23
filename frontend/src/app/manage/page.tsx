"use client";

import {
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CalendarCheck,
  ChevronRight,
  Plus,
  ScrollText,
  Settings2,
  Shield,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { CAMPUS_VENUES, formatEventStatusLabel } from "@/config/brand";
import {
  canCreateAccounts,
  canManageCommunities,
  canManageRoles,
  canViewAuditLogs,
  isAdmin,
} from "@/lib/permissions";
import {
  ApiError,
  CACHE_KEYS,
  communitiesApi,
  eventsApi,
  getAccessToken,
  type Community,
  type EventSummary,
  type Profile,
} from "@/lib/api";
import { invalidateMemoryCache, readMemoryCache } from "@/lib/memoryCache";
import { deferDuringTabGlide } from "@/lib/navTransition";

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

const MANAGE_STATUS_TABS = [
  { value: "", label: "All" },
  { value: "published", label: "Published" },
  { value: "pending_approval", label: "Pending Review" },
  { value: "draft", label: "Draft" },
  { value: "completed", label: "Completed" },
  { value: "rejected", label: "Rejected" },
] as const;

const ALLOWED_MANAGE_STATUSES = new Set<string>(MANAGE_STATUS_TABS.map((t) => t.value));

function parseManageStatusParam(raw: string | null): string {
  const normalized = (raw || "").trim();
  return ALLOWED_MANAGE_STATUSES.has(normalized) ? normalized : "";
}

function canCreateInCommunity(user: Profile | null, community: Community): boolean {
  if (!user || !community.is_active) return false;

  const hasGlobalCreateAccess =
    isAdmin(user) ||
    user.base_role === "principal" ||
    user.permissions.includes("communities.manage") ||
    user.roles.some(
      (r) =>
        r.scope_type === "global" &&
        (r.role_slug === "admin" || r.role_slug === "super_admin" || r.role_slug === "principal")
    );
  if (hasGlobalCreateAccess) return true;

  if (community.coordinator_id === user.id) return true;
  if (community.kind === "club" && community.lead_user_ids.includes(user.id)) return true;
  if (user.roles.some((r) => r.scope_type === "community" && r.scope_id === community.id)) {
    return true;
  }

  if (community.kind === "department") {
    if (user.department_id === community.id) return true;
    const deptName = (user.department_name || "").trim().toLowerCase();
    if (!user.department_id && deptName) {
      const commName = (community.name || "").trim().toLowerCase();
      const commSlug = (community.slug || "").trim().toLowerCase();
      const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (
        deptName === commName ||
        deptName === commSlug ||
        compact(deptName) === compact(commName) ||
        compact(deptName) === compact(commSlug)
      ) {
        return true;
      }
    }
  }

  return false;
}

function getDefaultDates() {
  const start = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 3 * 3600 * 1000);
  return {
    start: start.toISOString().slice(0, 16),
    end: end.toISOString().slice(0, 16),
  };
}

function ManageEventsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const { user: currentUser, authLoading } = useAuth();
  const initialStatusKey = parseManageStatusParam(searchParams.get("status")) || undefined;
  const [events, setEvents] = useState<EventSummary[]>(
    () => readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents(initialStatusKey))?.data ?? []
  );
  const [communities, setCommunities] = useState<Community[]>(
    () => readMemoryCache<Community[]>(CACHE_KEYS.communities("?active_only=true"))?.data ?? []
  );
  const [serverEligibleCommunities, setServerEligibleCommunities] = useState<Community[] | null>(
    () => readMemoryCache<Community[]>(CACHE_KEYS.eligibleCommunities())?.data ?? null
  );
  const [statusFilter, setStatusFilter] = useState(() =>
    parseManageStatusParam(searchParams.get("status"))
  );
  const statusParam = searchParams.get("status");

  useEffect(() => {
    if (statusParam === null) return;
    setStatusFilter(parseManageStatusParam(statusParam));
  }, [statusParam]);
  const [loading, setLoading] = useState(
    () => !readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents(initialStatusKey))
  );
  const [eligibleLoading, setEligibleLoading] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eligibleReqRef = useRef(0);

  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const adminMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!adminMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (adminMenuRef.current && !adminMenuRef.current.contains(e.target as Node)) {
        setAdminMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAdminMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [adminMenuOpen]);

  const isNewParam = searchParams.get("new") === "1";
  const [createOpen, setCreateOpen] = useState(isNewParam);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (createOpen && !mounted) {
      setMounted(true);
    }
  }, [createOpen, mounted]);

  const [title, setTitle] = useState("");
  const [communityId, setCommunityId] = useState("");
  const [venue, setVenue] = useState(CAMPUS_VENUES[0]);
  const [startAt, setStartAt] = useState(() => getDefaultDates().start);
  const [endAt, setEndAt] = useState(() => getDefaultDates().end);
  const [creating, setCreating] = useState(false);

  const showCreateAccountQuickLink = canCreateAccounts(currentUser);
  const showCommunitiesQuickLink = canManageCommunities(currentUser);
  const showRolesQuickLink = canManageRoles(currentUser);
  const showLogsQuickLink = canViewAuditLogs(currentUser);

  const refreshEligibleCommunities = useCallback(async (force = false) => {
    if (!getAccessToken()) return;
    const reqId = ++eligibleReqRef.current;
    setEligibleLoading(true);
    try {
      if (force) {
        invalidateMemoryCache(CACHE_KEYS.eligibleCommunities());
        invalidateMemoryCache(CACHE_KEYS.communities("?active_only=true"));
      }
      const [commList, eligibleFromApi] = await Promise.all([
        communitiesApi.list({ activeOnly: true }, { force }),
        eventsApi.listEligibleCommunities({ force }).catch(() => null),
      ]);
      if (eligibleReqRef.current !== reqId) return;
      startTransition(() => {
        setCommunities(commList);
        setServerEligibleCommunities(eligibleFromApi);
      });
    } catch {
      // Leave existing options intact on transient refresh errors.
    } finally {
      if (eligibleReqRef.current === reqId) {
        setEligibleLoading(false);
      }
    }
  }, []);

  const openModal = () => {
    setAdminMenuOpen(false);
    const { start, end } = getDefaultDates();
    setTitle("");
    setStartAt(start);
    setEndAt(end);
    setError(null);
    setCreateOpen(true);
  };

  useEffect(() => {
    if (isNewParam) {
      const { start, end } = getDefaultDates();
      setStartAt(start);
      setEndAt(end);
      setCreateOpen(true);
    }
  }, [isNewParam]);

  useEffect(() => {
    if (!createOpen || signedOut) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [createOpen, signedOut]);

  const closeModal = () => {
    setCreateOpen(false);
    if (searchParams.has("new")) {
      router.replace("/manage", { scroll: false });
    }
  };

  const eligibleCommunities = useMemo(() => {
    const clientFallback = communities.filter((c) => canCreateInCommunity(currentUser, c));
    if (serverEligibleCommunities && serverEligibleCommunities.length > 0) {
      return serverEligibleCommunities;
    }
    if (clientFallback.length > 0) {
      return clientFallback;
    }
    return serverEligibleCommunities ?? [];
  }, [serverEligibleCommunities, communities, currentUser]);

  const isGlobalCommunityAdmin = Boolean(
    currentUser &&
      (currentUser.is_superuser ||
        currentUser.base_role === "admin" ||
        currentUser.permissions.includes("communities.manage"))
  );

  const isReadOnlyManageUser = Boolean(
    currentUser?.permissions.includes("event.view_manage") &&
      !eligibleLoading &&
      eligibleCommunities.length === 0 &&
      !currentUser.is_superuser
  );

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setEvents([]);
      setCommunities([]);
      setServerEligibleCommunities(null);
      setSignedOut(true);
      setLoading(false);
      return;
    }

    setSignedOut(false);
    setError(null);

    const statusKey = statusFilter || undefined;
    const cachedEvents = readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents(statusKey));
    const cachedCommunities = readMemoryCache<Community[]>(
      CACHE_KEYS.communities("?active_only=true")
    );
    const cachedEligible = readMemoryCache<Community[]>(CACHE_KEYS.eligibleCommunities());

    if (cachedEvents) setEvents(cachedEvents.data);
    if (cachedCommunities) setCommunities(cachedCommunities.data);
    if (cachedEligible) setServerEligibleCommunities(cachedEligible.data);

    setLoading(!cachedEvents);

    const cancelDeferred = deferDuringTabGlide(() => {
      if (!active) return;
      Promise.all([
        eventsApi.listManaged(statusKey),
        communitiesApi.list({ activeOnly: true }),
        eventsApi.listEligibleCommunities().catch(() => null),
      ])
        .then(([evList, commList, eligibleFromApi]) => {
          if (!active) return;
          startTransition(() => {
            setEvents(evList);
            setCommunities(commList);
            setServerEligibleCommunities(eligibleFromApi);
          });
        })
        .catch((err) => {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401) {
            setEvents([]);
            setCommunities([]);
            setServerEligibleCommunities(null);
            setSignedOut(true);
            return;
          }
          setError(err instanceof ApiError ? err.message : "Could not load managed events.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });

    return () => {
      active = false;
      cancelDeferred();
    };
  }, [statusFilter]);

  useEffect(() => {
    if (!authLoading && !currentUser) {
      setEvents([]);
      setCommunities([]);
      setServerEligibleCommunities(null);
      setSignedOut(true);
      setLoading(false);
    }
  }, [authLoading, currentUser]);

  useEffect(() => {
    if (!authLoading && currentUser?.id && !signedOut) {
      void refreshEligibleCommunities(false);
    }
  }, [authLoading, currentUser?.id, signedOut, refreshEligibleCommunities]);

  useEffect(() => {
    if (createOpen && !signedOut) {
      void refreshEligibleCommunities(true);
    }
  }, [createOpen, signedOut, refreshEligibleCommunities]);

  useEffect(() => {
    if (eligibleCommunities.length === 0) {
      setCommunityId("");
      return;
    }
    const preferred =
      eligibleCommunities.find((c) => c.id === currentUser?.department_id) ??
      eligibleCommunities[0];
    setCommunityId((prev) =>
      prev && eligibleCommunities.some((c) => c.id === prev) ? prev : preferred?.id || ""
    );
  }, [eligibleCommunities, currentUser?.department_id]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!communityId || eligibleCommunities.length === 0) return;
    setCreating(true);
    setError(null);
    try {
      const created = await eventsApi.create({
        title: title.trim(),
        community_id: communityId,
        venue,
        start_at: new Date(startAt).toISOString(),
        end_at: new Date(endAt).toISOString(),
        publish: false,
      });
      setTitle("");
      setCreateOpen(false);
      router.push(`/manage/${created.slug}?tab=edit`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create event.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5 md:gap-6">
      <MobileHeader
        title="Managed Events"
        rightAction={
          !signedOut ? (
            <div ref={adminMenuRef} className="relative flex items-center gap-1.5">
              {[showCreateAccountQuickLink, showCommunitiesQuickLink, showRolesQuickLink, showLogsQuickLink].filter(Boolean).length >= 2 ? (
                <>
                  <button
                    type="button"
                    aria-label="Administration shortcuts"
                    aria-haspopup="menu"
                    aria-expanded={adminMenuOpen}
                    onClick={() => setAdminMenuOpen((prev) => !prev)}
                    className="w-8 h-8 rounded-full glass-mobile-pill-btn flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
                  >
                    <Settings2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                  {adminMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Administration shortcuts"
                      className="absolute right-0 top-10 z-50 min-w-[188px] rounded-2xl bg-white/95 backdrop-blur-xl border border-slate-200/80 shadow-lg p-1.5 flex flex-col gap-0.5"
                    >
                      {showCreateAccountQuickLink && (
                        <Link
                          href="/admin/accounts"
                          role="menuitem"
                          onClick={() => setAdminMenuOpen(false)}
                          className="min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-[13px] font-medium text-on-surface hover:bg-primary-container/60 hover:text-primary transition-colors"
                        >
                          <UserPlus className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                          <span>Create Account</span>
                        </Link>
                      )}
                      {showCommunitiesQuickLink && (
                        <Link
                          href="/admin/communities"
                          role="menuitem"
                          onClick={() => setAdminMenuOpen(false)}
                          className="min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-[13px] font-medium text-on-surface hover:bg-primary-container/60 hover:text-primary transition-colors"
                        >
                          <Users className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                          <span>Communities</span>
                        </Link>
                      )}
                      {showRolesQuickLink && (
                        <Link
                          href="/admin/roles"
                          role="menuitem"
                          onClick={() => setAdminMenuOpen(false)}
                          className="min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-[13px] font-medium text-on-surface hover:bg-primary-container/60 hover:text-primary transition-colors"
                        >
                          <Shield className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                          <span>Roles &amp; Access</span>
                        </Link>
                      )}
                      {showLogsQuickLink && (
                        <Link
                          href="/admin/logs"
                          role="menuitem"
                          onClick={() => setAdminMenuOpen(false)}
                          className="min-h-[40px] px-3 rounded-xl flex items-center gap-2.5 text-[13px] font-medium text-on-surface hover:bg-primary-container/60 hover:text-primary transition-colors"
                        >
                          <ScrollText className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                          <span>Logs</span>
                        </Link>
                      )}
                    </div>
                  )}
                </>
              ) : showCreateAccountQuickLink ? (
                <Link
                  href="/admin/accounts"
                  aria-label="Create account"
                  className="w-8 h-8 rounded-full glass-mobile-pill-btn flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : showCommunitiesQuickLink ? (
                <Link
                  href="/admin/communities"
                  aria-label="Manage communities"
                  className="w-8 h-8 rounded-full glass-mobile-pill-btn flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
                >
                  <Settings2 className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : showRolesQuickLink ? (
                <Link
                  href="/admin/roles"
                  aria-label="Manage roles and access"
                  className="w-8 h-8 rounded-full glass-mobile-pill-btn flex items-center justify-center text-primary shrink-0 active:scale-95 transition-transform touch-manipulation"
                >
                  <Shield className="w-4 h-4" aria-hidden="true" />
                </Link>
              ) : null}
              {!isReadOnlyManageUser && (
                <button
                  type="button"
                  onClick={openModal}
                  className="btn-glass-primary h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>New Event</span>
                </button>
              )}
            </div>
          ) : undefined
        }
      />

      <header className="hidden md:flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Managed Events</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            {isReadOnlyManageUser
              ? "Read-only access to browse events and open the Event Hub."
              : "Create events, submit for approval, delegate collaborators, and open the Event Hub."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-10 px-3 rounded glass-input font-label text-label-sm text-on-surface-secondary"
          >
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="pending_approval">Pending Review</option>
            <option value="published">Published</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
          </select>

          {!signedOut && !isReadOnlyManageUser && (
            <button
              type="button"
              onClick={openModal}
              className="btn-glass-primary inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded font-label text-label-md"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>New Event</span>
            </button>
          )}
        </div>
      </header>

      {/* Mobile SlidingTabs Status Filter */}
      {!signedOut && (
        <div className="md:hidden -mx-4 px-4 overflow-x-auto no-scrollbar mt-0.5">
          <SlidingTabs
            ariaLabel="Filter managed events by status"
            value={statusFilter}
            onChange={setStatusFilter}
            className="!rounded-full bg-white/65 border border-white/80 p-1"
            buttonClassName="min-h-[34px] px-3.5 !rounded-full text-[12px] shrink-0 whitespace-nowrap"
            pillClassName="bg-[#1D4ED8] rounded-full shadow-sm"
            activeTextClassName="text-white font-semibold"
            inactiveTextClassName="text-[#334155] font-medium"
            options={MANAGE_STATUS_TABS}
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {signedOut ? (
        <section className="glass-panel rounded-[20px] md:rounded-md p-6 md:p-8 flex flex-col items-center text-center gap-3 mt-1 md:mt-0">
          <CalendarCheck className="w-8 h-8 text-primary" aria-hidden="true" />
          <h2 className="font-headline text-headline-md text-on-surface">
            Sign in to manage events
          </h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            Create event proposals, edit assigned events, or approve community drafts once signed
            in.
          </p>
          <Link
            href="/register?mode=login"
            className="btn-glass-primary mt-1 inline-flex items-center min-h-[44px] px-5 py-2.5 rounded-xl md:rounded font-label text-label-lg"
          >
            Sign In
          </Link>
        </section>
      ) : loading ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading managed events">
          {Array.from({ length: 5 }).map((_, idx) => (
            <article
              key={idx}
              className="glass-panel rounded-[20px] md:rounded-md p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                <Skeleton className="h-5 w-60 max-w-full" />
                <Skeleton className="h-4 w-48 max-w-full" />
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Skeleton className="h-6 w-24 rounded-full md:rounded-sm" />
                <Skeleton className="h-9 w-24 rounded" />
              </div>
            </article>
          ))}
        </div>
      ) : events.length === 0 ? (
        <section className="glass-panel rounded-[20px] md:rounded-md p-8 flex flex-col items-center text-center gap-3">
          <CalendarCheck className="w-8 h-8 text-primary" aria-hidden="true" />
          <h2 className="font-headline text-headline-md text-on-surface">No events yet</h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            {isReadOnlyManageUser
              ? "There are no events available to inspect with your current view access."
              : "Click New Event to draft your first campus event and configure it inside the hub."}
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 md:gap-6">
          {events.map((ev, idx) => {
            const statusLabel = formatEventStatusLabel(ev.status);
            return (
              <Link
                key={ev.id}
                href={`/manage/${ev.slug}`}
                style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
                className="group glass-panel rounded-[20px] md:rounded-md p-4 md:p-5 flex flex-col justify-between gap-3 md:gap-4 cursor-pointer transition-all duration-200 active:scale-[0.99] md:active:scale-100 md:hover:-translate-y-0.5 md:hover:shadow-md md:hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 md:animate-fade-in-up"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#1D4ED8]/10 text-primary text-[11px] font-semibold whitespace-nowrap truncate md:px-0 md:py-0 md:rounded-none md:bg-transparent md:font-label md:text-label-sm">
                      {ev.community_name}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 md:hidden ${
                        MOBILE_STATUS_BADGE[ev.status] || MOBILE_STATUS_BADGE.draft
                      }`}
                    >
                      {statusLabel}
                    </span>
                    <span
                      className={`hidden md:inline-flex px-2 py-0.5 rounded-sm font-label text-label-sm shrink-0 ${
                        STATUS_BADGE[ev.status] || STATUS_BADGE.draft
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <h2 className="font-headline text-[16px] font-bold md:text-headline-sm md:font-semibold text-on-surface leading-snug">
                    {ev.title}
                  </h2>
                  <p className="text-[12.5px] md:font-body md:text-body-sm text-on-surface-muted tabular-nums">
                    {new Date(ev.start_at).toLocaleDateString("en-IN", {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}{" "}
                    · {ev.event_mode === "online" ? "Online" : ev.venue || "Campus venue"}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-2.5 md:pt-3 border-t border-white/75 md:border-border-footer">
                  <span className="text-[12px] text-on-surface-muted tabular-nums flex items-center gap-1.5">
                    <span className="font-mono text-[13px] font-semibold text-on-surface md:font-body md:text-body-sm md:font-normal md:text-on-surface-muted">
                      {ev.registered_count}
                      {ev.max_seats ? ` / ${ev.max_seats}` : ""}
                    </span>
                    <span>registered</span>
                  </span>
                  <span className="md:hidden btn-glass-tint inline-flex items-center gap-1 min-h-[32px] px-3 rounded-xl text-[12px] font-semibold">
                    Manage
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1 font-label text-label-md text-primary group-hover:underline">
                    <span>Open Hub</span>
                    <ArrowRight
                      className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* New Event Modal (bottom sheet on mobile, centered modal on desktop) */}
      {mounted &&
        createOpen &&
        !signedOut &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
            className="fixed inset-0 z-[100] flex items-end md:items-center justify-center overflow-y-auto bg-[#0F172A]/35 md:bg-blue-950/20 p-0 md:p-6 backdrop-blur-sm animate-backdrop-fade"
          >
            <div
              role="dialog"
              aria-modal="true"
              className="relative w-full md:max-w-lg max-h-[90dvh] md:max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white/95 md:glass-modal backdrop-blur-2xl rounded-t-[28px] md:rounded-xl border-t border-white md:border p-5 pb-8 md:p-7 flex flex-col gap-4 md:gap-5 shadow-2xl animate-fade-in-up md:animate-modal-pop"
            >
              <div className="md:hidden w-10 h-1 rounded-full bg-slate-300 mx-auto -mt-1 mb-0.5" aria-hidden="true" />
              <div className="flex shrink-0 items-start justify-between gap-4 md:border-b md:border-border-subtle md:pb-4">
                <div className="flex flex-col gap-0.5 md:gap-1">
                  <h2 className="font-headline text-[18px] md:text-headline-md font-bold md:font-semibold text-on-surface">
                    New Event Draft
                  </h2>
                  <p className="text-[12px] md:font-body md:text-body-sm text-on-surface-muted">
                    Only your authorized communities are shown
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={closeModal}
                  className="w-10 h-10 md:w-auto md:h-auto md:p-1.5 rounded-full md:rounded bg-slate-100 md:bg-transparent hover:bg-surface-subtle text-on-surface md:text-on-surface-muted hover:text-on-surface flex items-center justify-center shrink-0 transition-colors"
                >
                  <X className="w-5 h-5 md:w-4 md:h-4" />
                </button>
              </div>
              <form onSubmit={handleCreate} className="flex flex-col gap-3.5 md:gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface-secondary md:text-on-surface">
                    Event Title
                  </label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. TechFest 2026"
                    className="min-h-[44px] md:h-10 px-3.5 md:px-3 rounded-[12px] md:rounded bg-white md:glass-input border border-slate-200 md:border-border-subtle font-body text-[13.5px] md:text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface-secondary md:text-on-surface">
                      Community
                    </label>
                    <select
                      required
                      disabled={eligibleCommunities.length === 0}
                      value={communityId}
                      onChange={(e) => setCommunityId(e.target.value)}
                      className="min-h-[44px] md:h-10 px-3.5 md:px-3 rounded-[12px] md:rounded bg-white md:glass-input border border-slate-200 md:border-border-subtle font-body text-[13.5px] md:text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
                    >
                      {eligibleCommunities.length === 0 ? (
                        <option value="">
                          {loading || eligibleLoading
                            ? "Loading communities..."
                            : "No eligible communities"}
                        </option>
                      ) : (
                        eligibleCommunities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface-secondary md:text-on-surface">
                      Venue
                    </label>
                    <select
                      value={venue}
                      onChange={(e) => setVenue(e.target.value)}
                      className="min-h-[44px] md:h-10 px-3.5 md:px-3 rounded-[12px] md:rounded bg-white md:glass-input border border-slate-200 md:border-border-subtle font-body text-[13.5px] md:text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      {CAMPUS_VENUES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface-secondary md:text-on-surface">
                      Start
                    </label>
                    <input
                      type="datetime-local"
                      required
                      value={startAt}
                      onChange={(e) => {
                        const newStart = e.target.value;
                        setStartAt(newStart);
                        if (!newStart) return;
                        const newStartDate = newStart.split("T")[0];
                        const endTime = endAt.split("T")[1] || "17:30";
                        const syncedEnd = `${newStartDate}T${endTime}`;
                        setEndAt(syncedEnd <= newStart ? newStart : syncedEnd);
                      }}
                      className="min-h-[44px] md:h-10 px-3 md:px-2.5 rounded-[12px] md:rounded bg-white md:glass-input border border-slate-200 md:border-border-subtle font-body text-[13px] md:text-body-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface-secondary md:text-on-surface">
                      End
                    </label>
                    <input
                      type="datetime-local"
                      required
                      min={startAt}
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      className="min-h-[44px] md:h-10 px-3 md:px-2.5 rounded-[12px] md:rounded bg-white md:glass-input border border-slate-200 md:border-border-subtle font-body text-[13px] md:text-body-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                </div>
                {!loading && !eligibleLoading && eligibleCommunities.length === 0 && (
                  <div
                    role="status"
                    className="px-3.5 py-2.5 rounded-[12px] md:rounded bg-status-warning-bg border border-status-warning/20 text-status-warning font-body text-body-sm"
                  >
                    {communities.length === 0 && isGlobalCommunityAdmin
                      ? "No communities exist yet. Create a department or club in Communities first."
                      : "You don't have an eligible department or club yet. You can draft events for your own department (once that department community exists) or any club you lead."}
                  </div>
                )}
                <div className="flex shrink-0 flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="btn-glass-secondary min-h-[44px] md:h-10 px-4 rounded-xl md:rounded font-label text-label-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creating || eligibleCommunities.length === 0 || !communityId}
                    className="btn-glass-primary min-h-[46px] md:h-10 px-5 rounded-xl md:rounded font-semibold md:font-label text-[14px] md:text-label-md"
                  >
                    {creating ? "Creating..." : "Create Draft →"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default function ManagePage() {
  return (
    <AppShell hideMobileTopBar>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading managed events">
            <MobileHeader title="Managed Events" />
            <header className="hidden md:flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-4 w-80 max-w-full" />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Skeleton className="h-10 w-36 rounded" />
                <Skeleton className="h-10 w-32 rounded" />
              </div>
            </header>
            <div className="flex flex-col gap-3">
              {Array.from({ length: 5 }).map((_, idx) => (
                <article
                  key={idx}
                  className="glass-panel rounded-[20px] md:rounded-md p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                    <Skeleton className="h-5 w-60 max-w-full" />
                    <Skeleton className="h-4 w-48 max-w-full" />
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <Skeleton className="h-6 w-24 rounded-full md:rounded-sm" />
                    <Skeleton className="h-9 w-24 rounded" />
                  </div>
                </article>
              ))}
            </div>
          </div>
        }
      >
        <ManageEventsContent />
      </Suspense>
    </AppShell>
  );
}
