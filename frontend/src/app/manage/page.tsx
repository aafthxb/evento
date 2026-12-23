"use client";

import { Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CalendarCheck,
  Plus,
  X,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import { CAMPUS_VENUES } from "@/config/brand";
import {
  ApiError,
  communitiesApi,
  eventsApi,
  getAccessToken,
  type Community,
  type EventSummary,
  type Profile,
} from "@/lib/api";

const STATUS_BADGE: Record<string, string> = {
  published: "bg-status-live-bg text-status-live",
  completed: "bg-primary-container text-primary",
  pending_approval: "bg-status-warning-bg text-status-warning",
  rejected: "bg-status-danger-bg text-status-danger",
  draft: "bg-surface-subtle text-on-surface-secondary",
};

function canCreateInCommunity(user: Profile | null, community: Community): boolean {
  if (!user) return false;

  const isSuperOrPrincipal =
    user.base_role === "admin" ||
    user.base_role === "principal" ||
    user.permissions.includes("communities.manage") ||
    user.permissions.includes("roles.manage") ||
    user.roles.some(
      (r) =>
        r.scope_type === "global" &&
        (r.role_slug === "admin" || r.role_slug === "principal")
    );
  if (isSuperOrPrincipal) return true;

  if (community.coordinator_id === user.id) return true;
  if (community.lead_user_ids.includes(user.id)) return true;
  if (user.roles.some((r) => r.scope_type === "community" && r.scope_id === community.id)) {
    return true;
  }

  if (community.kind === "department") {
    if (user.department_id === community.id) return true;
    const deptName = (user.department_name || "").trim().toLowerCase();
    if (!user.department_id && deptName && deptName === community.name.trim().toLowerCase()) {
      return true;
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
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isNewParam = searchParams.get("new") === "1";
  const [createOpen, setCreateOpen] = useState(isNewParam);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const [title, setTitle] = useState("");
  const [communityId, setCommunityId] = useState("");
  const [venue, setVenue] = useState(CAMPUS_VENUES[0]);
  const [startAt, setStartAt] = useState(() => getDefaultDates().start);
  const [endAt, setEndAt] = useState(() => getDefaultDates().end);
  const [creating, setCreating] = useState(false);

  const openModal = () => {
    const { start, end } = getDefaultDates();
    setStartAt(start);
    setEndAt(end);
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

  const eligibleCommunities = useMemo(
    () => communities.filter((c) => canCreateInCommunity(currentUser, c)),
    [communities, currentUser]
  );

  const load = async () => {
    if (authLoading) return;
    if (!currentUser || !getAccessToken()) {
      setSignedOut(true);
      setLoading(false);
      return;
    }
    setSignedOut(false);
    setLoading(true);
    setError(null);
    try {
      const [evList, commList] = await Promise.all([
        eventsApi.listManaged(statusFilter || undefined),
        communitiesApi.list(),
      ]);
      setEvents(evList);
      setCommunities(commList);
      const eligible = commList.filter((c) => canCreateInCommunity(currentUser, c));
      const preferred =
        eligible.find((c) => c.id === currentUser.department_id) ?? eligible[0];
      setCommunityId((prev) =>
        prev && eligible.some((c) => c.id === prev) ? prev : preferred?.id || ""
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load managed events.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, authLoading, currentUser]);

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
      setCreateOpen(false);
      router.push(`/manage/${created.slug}?tab=edit`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create event.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Managed Events</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Create events, submit for approval, delegate collaborators, and open the Event Hub.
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
            <option value="pending_approval">Pending Approval</option>
            <option value="published">Published</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
          </select>

          {!signedOut && (
            <button
              type="button"
              onClick={openModal}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>New Event</span>
            </button>
          )}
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

      {signedOut ? (
        <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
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
            className="mt-1 inline-flex items-center min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
          >
            Sign In
          </Link>
        </section>
      ) : loading ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading managed events">
          {Array.from({ length: 5 }).map((_, idx) => (
            <article
              key={idx}
              className="glass-panel rounded-md p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                <Skeleton className="h-5 w-60 max-w-full" />
                <Skeleton className="h-4 w-48 max-w-full" />
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <Skeleton className="h-6 w-24 rounded-sm" />
                <Skeleton className="h-9 w-24 rounded" />
              </div>
            </article>
          ))}
        </div>
      ) : events.length === 0 ? (
        <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
          <CalendarCheck className="w-8 h-8 text-primary" aria-hidden="true" />
          <h2 className="font-headline text-headline-md text-on-surface">No events yet</h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            Click New Event to draft your first campus event and configure it inside the hub.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {events.map((ev, idx) => (
            <Link
              key={ev.id}
              href={`/manage/${ev.slug}`}
              style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
              className="group glass-panel rounded-md p-5 flex flex-col justify-between gap-4 cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 animate-fade-in-up"
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-primary">{ev.community_name}</span>
                  <span
                    className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize ${
                      STATUS_BADGE[ev.status] || STATUS_BADGE.draft
                    }`}
                  >
                    {ev.status.replace("_", " ")}
                  </span>
                </div>
                <h2 className="font-headline text-headline-sm text-on-surface">{ev.title}</h2>
                <p className="font-body text-body-sm text-on-surface-muted">
                  {ev.event_mode === "online" ? "Online" : ev.venue || "Campus venue"} ·{" "}
                  {new Date(ev.start_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-border-footer">
                <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                  {ev.registered_count} registered
                </span>
                <span className="inline-flex items-center gap-1 font-label text-label-md text-primary group-hover:underline">
                  <span>Open Hub</span>
                  <ArrowRight
                    className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* New Event Modal */}
      {mounted &&
        createOpen &&
        !signedOut &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) closeModal();
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-blue-950/20 p-4 backdrop-blur-sm sm:p-6 animate-backdrop-fade"
          >
            <div
              role="dialog"
              aria-modal="true"
              className="relative my-auto w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto glass-modal rounded-xl p-6 sm:p-7 flex flex-col gap-5 animate-modal-pop"
            >
              <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle pb-4">
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-md text-on-surface">New Event Draft</h2>
                  <p className="font-body text-body-sm text-on-surface-muted">
                    Set up the basics—you can configure tickets and details next.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={closeModal}
                  className="p-1.5 rounded hover:bg-surface-subtle text-on-surface-muted hover:text-on-surface transition-colors duration-state-change ease-state-change"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleCreate} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="font-label text-label-md text-on-surface">Title</label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. TechFest 2026"
                    className="h-10 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="font-label text-label-md text-on-surface">Community</label>
                    <select
                      required
                      disabled={eligibleCommunities.length === 0}
                      value={communityId}
                      onChange={(e) => setCommunityId(e.target.value)}
                      className="h-10 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60"
                    >
                      {eligibleCommunities.length === 0 ? (
                        <option value="">No eligible communities</option>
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
                    <label className="font-label text-label-md text-on-surface">Venue</label>
                    <select
                      value={venue}
                      onChange={(e) => setVenue(e.target.value)}
                      className="h-10 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    >
                      {CAMPUS_VENUES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="font-label text-label-md text-on-surface">Start</label>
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
                      className="h-10 px-2.5 rounded glass-input font-body text-body-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="font-label text-label-md text-on-surface">End</label>
                    <input
                      type="datetime-local"
                      required
                      min={startAt}
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      className="h-10 px-2.5 rounded glass-input font-body text-body-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                </div>
                {!loading && eligibleCommunities.length === 0 && (
                  <div
                    role="status"
                    className="px-3.5 py-2.5 rounded bg-status-warning-bg border border-status-warning/20 text-status-warning font-body text-body-sm"
                  >
                    You don&apos;t have permission to draft events for any community yet. You need a
                    club or department lead role, department assignment, or admin grant to create
                    event drafts.
                  </div>
                )}
                <div className="flex shrink-0 justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    className="h-10 px-4 rounded border border-border-subtle bg-white/50 hover:bg-surface-subtle font-label text-label-md text-on-surface-secondary hover:text-on-surface transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creating || eligibleCommunities.length === 0 || !communityId}
                    className="h-10 px-5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md shadow-sm transition-all duration-150 active:scale-[0.98] hover:-translate-y-px disabled:opacity-60"
                  >
                    {creating ? "Creating..." : "Create & Edit →"}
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
    <AppShell>
      <Suspense
        fallback={
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading managed events">
            <header className="flex flex-wrap items-center justify-between gap-4">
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
                  className="glass-panel rounded-md p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-2 flex-1 min-w-[220px]">
                    <Skeleton className="h-5 w-60 max-w-full" />
                    <Skeleton className="h-4 w-48 max-w-full" />
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <Skeleton className="h-6 w-24 rounded-sm" />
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
