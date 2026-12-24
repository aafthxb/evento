"use client";

import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Calendar,
  LayoutDashboard,
  LogIn,
  MapPin,
  Search,
  SlidersHorizontal,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { BRAND } from "@/config/brand";
import {
  CACHE_KEYS,
  communitiesApi,
  eventsApi,
  type Community,
  type EventSummary,
  type TimelineBucket,
} from "@/lib/api";
import { readMemoryCache, writeMemoryCache } from "@/lib/memoryCache";
import { deferDuringTabGlide } from "@/lib/navTransition";

const TIMELINE_TABS: { id: TimelineBucket; label: string }[] = [
  { id: "ongoing", label: "Ongoing" },
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Completed" },
];

function pickDefaultTimelineTab(list: EventSummary[]): TimelineBucket {
  if (list.some((e) => e.timeline_bucket === "upcoming")) return "upcoming";
  if (list.some((e) => e.timeline_bucket === "ongoing")) return "ongoing";
  if (list.some((e) => e.timeline_bucket === "past")) return "past";
  return "upcoming";
}

function formatEventDate(iso: string, tz = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatCompactEventDate(iso: string, tz = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

interface EventDiscoveryFeedProps {
  initialEvents?: EventSummary[];
  initialCommunities?: Community[];
}

export function EventDiscoveryFeed({
  initialEvents,
  initialCommunities,
}: EventDiscoveryFeedProps = {}) {
  const [events, setEvents] = useState<EventSummary[]>(
    () =>
      initialEvents ??
      readMemoryCache<EventSummary[]>(CACHE_KEYS.publicEvents(""))?.data ??
      []
  );
  const [communities, setCommunities] = useState<Community[]>(
    () =>
      initialCommunities ??
      readMemoryCache<Community[]>(CACHE_KEYS.communities(""))?.data ??
      readMemoryCache<Community[]>(CACHE_KEYS.communities("?active_only=true"))?.data ??
      []
  );
  const [loading, setLoading] = useState<boolean>(
    () =>
      initialEvents === undefined &&
      !readMemoryCache<EventSummary[]>(CACHE_KEYS.publicEvents(""))
  );
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TimelineBucket>(() =>
    pickDefaultTimelineTab(
      initialEvents ??
        readMemoryCache<EventSummary[]>(CACHE_KEYS.publicEvents(""))?.data ??
        []
    )
  );
  const hasUserSelectedTabRef = useRef(false);
  const handleTimelineChange = (tab: TimelineBucket) => {
    hasUserSelectedTabRef.current = true;
    setActiveTab(tab);
  };
  const [selectedCommunity, setSelectedCommunity] = useState("all");
  const [freeOnly, setFreeOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const { user, authLoading } = useAuth();
  const isSignedIn = Boolean(user);

  useEffect(() => {
    if (initialEvents !== undefined) {
      return deferDuringTabGlide(() => {
        if (initialEvents.length > 0) {
          writeMemoryCache(CACHE_KEYS.publicEvents(""), initialEvents);
        }
        if (initialCommunities && initialCommunities.length > 0) {
          writeMemoryCache(CACHE_KEYS.communities("?active_only=true"), initialCommunities);
          writeMemoryCache(CACHE_KEYS.communities(""), initialCommunities);
        }
      });
    }

    let active = true;
    const cachedEvents = readMemoryCache<EventSummary[]>(CACHE_KEYS.publicEvents(""));
    const cachedComms =
      readMemoryCache<Community[]>(CACHE_KEYS.communities("")) ??
      readMemoryCache<Community[]>(CACHE_KEYS.communities("?active_only=true"));

    if (cachedEvents) {
      setEvents(cachedEvents.data);
      setLoading(false);
    }
    if (cachedComms) {
      setCommunities(cachedComms.data);
    }

    const cancelDeferred = deferDuringTabGlide(() => {
      if (!active) return;
      Promise.all([
        eventsApi.listPublic(),
        communitiesApi.list().catch(() => null),
      ])
        .then(([evList, commList]) => {
          if (!active) return;
          startTransition(() => {
            setEvents(evList);
            if (!hasUserSelectedTabRef.current && !cachedEvents) {
              setActiveTab(pickDefaultTimelineTab(evList));
            }
            if (commList !== null) {
              setCommunities(commList);
              writeMemoryCache(
                CACHE_KEYS.communities("?active_only=true"),
                commList.filter((c) => c.is_active)
              );
            }
            setError(null);
          });
        })
        .catch(() => {
          if (!active) return;
          if (!cachedEvents) {
            setError("Could not load events. Please try again.");
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });

    return () => {
      active = false;
      cancelDeferred();
    };
  }, [initialEvents, initialCommunities]);

  const timelineCounts = useMemo(() => {
    const counts: Record<TimelineBucket, number> = {
      ongoing: 0,
      upcoming: 0,
      past: 0,
    };
    for (const ev of events) {
      if (ev.timeline_bucket in counts) {
        counts[ev.timeline_bucket] += 1;
      }
    }
    return counts;
  }, [events]);

  const timelineOptions = useMemo(
    () =>
      TIMELINE_TABS.map((tab) => {
        const count = timelineCounts[tab.id];
        return {
          value: tab.id,
          label: (
            <>
              <span>{tab.label}</span>
              {count > 0 && (
                <span className="text-[11px] opacity-80 tabular-nums">
                  ({count})
                </span>
              )}
            </>
          ),
        };
      }),
    [timelineCounts]
  );

  const communityTabOptions = useMemo(
    () => [
      { value: "all", label: "All" },
      ...communities.map((comm) => ({
        value: comm.slug,
        label: comm.name,
      })),
    ],
    [communities]
  );

  const hasActiveMobileFilters = freeOnly || selectedCommunity !== "all";

  const filteredEvents = useMemo(() => {
    const term = search.trim().toLowerCase();
    return events.filter((event) => {
      if (event.timeline_bucket !== activeTab) return false;
      if (selectedCommunity !== "all" && event.community_slug !== selectedCommunity) {
        return false;
      }
      if (freeOnly && event.is_paid) return false;
      if (term) {
        const haystack = `${event.title} ${event.venue} ${event.community_name} ${event.slug}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });
  }, [events, activeTab, selectedCommunity, freeOnly, search]);

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <MobileHeader
        title="Explore Events"
        rightAction={
          <button
            type="button"
            aria-label="Filter options"
            aria-expanded={mobileFiltersOpen}
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className="glass-mobile-pill-btn relative w-9 h-9 rounded-full flex items-center justify-center text-on-surface shrink-0 active:scale-95 transition-transform"
          >
            <SlidersHorizontal className="w-[18px] h-[18px]" aria-hidden="true" />
            {hasActiveMobileFilters && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#2563EB] ring-2 ring-white"
              />
            )}
          </button>
        }
        subContent={
          <div className="pb-3 flex flex-col gap-2.5">
            <div className="px-4">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-on-surface-secondary"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search events"
                  placeholder="Search workshops, fests, clubs..."
                  className="w-full min-h-[42px] pl-10 pr-4 rounded-full bg-white/90 border border-white text-[13.5px] text-on-surface placeholder:text-on-surface-muted shadow-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                />
              </div>
            </div>

            <div className="px-4 overflow-x-auto no-scrollbar">
              <SlidingTabs
                ariaLabel="Event timeline"
                value={activeTab}
                onChange={handleTimelineChange}
                className="h-10 items-center !rounded-full bg-white/65 border border-white/80 p-1"
                buttonClassName="h-full px-3.5 !rounded-full text-[12.5px] shrink-0 whitespace-nowrap"
                pillClassName="bg-[#1D4ED8] rounded-full shadow-sm"
                activeTextClassName="text-white font-semibold"
                inactiveTextClassName="text-[#334155] font-medium"
                options={timelineOptions}
              />
            </div>

            {communities.length > 0 && (
              <div className="px-4 overflow-x-auto no-scrollbar">
                <SlidingTabs
                  ariaLabel="Event communities"
                  value={selectedCommunity}
                  onChange={setSelectedCommunity}
                  className="h-10 items-center !rounded-full bg-white/55 border border-white/75 p-1"
                  buttonClassName="h-full px-3.5 !rounded-full text-[12px] shrink-0 whitespace-nowrap"
                  pillClassName="bg-white rounded-full shadow-sm border border-[#1D4ED8]/15"
                  activeTextClassName="text-[#1D4ED8] font-semibold"
                  inactiveTextClassName="text-[#334155] font-medium"
                  options={communityTabOptions}
                />
              </div>
            )}

            {mobileFiltersOpen && (
              <div className="px-4 pt-0.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={freeOnly}
                    onClick={() => setFreeOnly((prev) => !prev)}
                    className={`min-h-[34px] px-3.5 rounded-full text-[12px] font-semibold border transition-all whitespace-nowrap ${
                      freeOnly
                        ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
                        : "bg-white/85 text-on-surface-secondary border-white"
                    }`}
                  >
                    Free events only
                  </button>
                  <Link
                    href="/communities"
                    className="min-h-[34px] px-3.5 rounded-full bg-white/85 border border-white text-[12px] font-medium text-on-surface-secondary inline-flex items-center whitespace-nowrap"
                  >
                    Communities
                  </Link>
                </div>
                {hasActiveMobileFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setFreeOnly(false);
                      setSelectedCommunity("all");
                    }}
                    className="text-[12px] font-semibold text-primary whitespace-nowrap shrink-0"
                  >
                    Reset
                  </button>
                )}
              </div>
            )}
          </div>
        }
      />

      {/* Desktop Header Row */}
      <header className="hidden md:flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-on-surface">
          {BRAND.copy.eventsTitle}
        </h1>
        <p className="font-body text-body-md text-on-surface-secondary">
          {BRAND.copy.eventsSubtitle}
        </p>
      </header>

      {/* Desktop Filter Bar */}
      <section
        aria-label="Event filters"
        className="hidden md:flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-4"
      >
        <SlidingTabs
          ariaLabel="Event timeline"
          value={activeTab}
          onChange={handleTimelineChange}
          className="self-start sm:self-auto"
          buttonClassName="px-3.5 py-1.5 min-h-[36px] font-label text-label-md shrink-0 whitespace-nowrap"
          options={timelineOptions}
        />

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <div className="relative w-full sm:w-60">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-on-surface-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search events"
              placeholder="Search events..."
              style={{ paddingLeft: "2.25rem" }}
              className="w-full h-10 text-left pl-9 pr-3 rounded glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <label htmlFor="community-filter" className="sr-only">
            Filter by community
          </label>
          <select
            id="community-filter"
            value={selectedCommunity}
            onChange={(e) => setSelectedCommunity(e.target.value)}
            className="h-10 pl-3 pr-8 rounded glass-input font-label text-label-md text-on-surface-secondary focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          >
            <option value="all">All Communities</option>
            {communities.map((comm) => (
              <option key={comm.id} value={comm.slug}>
                {comm.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={freeOnly}
            onClick={() => setFreeOnly((prev) => !prev)}
            className={`inline-flex items-center h-10 px-3 rounded font-label text-label-md border transition-all duration-150 active:scale-[0.98] hover:-translate-y-px ${
              freeOnly
                ? "bg-primary-container border-primary text-primary"
                : "glass-input border-border-subtle text-on-surface-secondary hover:text-on-surface"
            }`}
          >
            Free only
          </button>
        </div>
      </section>

      {error && events.length === 0 && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {/* Event Cards Grid */}
      {loading ? (
        <section
          aria-busy="true"
          aria-label="Loading campus events"
          className="mt-1 md:mt-0"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 items-stretch">
            {Array.from({ length: 6 }).map((_, idx) => (
              <article
                key={idx}
                className="glass-panel rounded-[22px] md:rounded-md overflow-hidden flex flex-col justify-between h-full"
              >
                <Skeleton className="w-full aspect-video rounded-none" />
                <div className="p-4 flex flex-col gap-2 flex-1">
                  <Skeleton className="h-3.5 w-36" />
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-4 w-3/5" />
                </div>
                <footer className="hidden md:flex px-4 py-3 border-t border-border-footer items-center justify-between gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-4 w-16" />
                </footer>
              </article>
            ))}
          </div>
        </section>
      ) : filteredEvents.length === 0 ? (
        <section className="glass-panel rounded-[22px] md:rounded-md p-8 sm:p-10 flex flex-col items-center text-center gap-4 mt-1 md:mt-0">
          <span className="w-12 h-12 rounded-full md:rounded-md bg-primary-container text-primary flex items-center justify-center">
            <Calendar className="w-6 h-6" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1.5 max-w-md">
            <h2 className="font-headline text-headline-md text-on-surface">
              No{" "}
              {(
                TIMELINE_TABS.find((tab) => tab.id === activeTab)?.label ?? activeTab
              ).toLowerCase()}{" "}
              events right now
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary">
              Try another timeline tab or filter, or check back after campus organizers publish new
              programs.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {authLoading && !isSignedIn ? (
              <Skeleton className="min-h-[44px] w-[164px] rounded-full md:rounded" />
            ) : isSignedIn ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full md:rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                <span>Go to Dashboard</span>
              </Link>
            ) : (
              <Link
                href="/register?mode=login"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full md:rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            )}
            <Link
              href="/communities"
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-full md:rounded glass-input text-on-surface hover:border-primary hover:text-primary font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              <span>View Communities</span>
            </Link>
          </div>
        </section>
      ) : (
        <section aria-label="Campus events grid" className="mt-1 md:mt-0">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6 items-stretch">
            {filteredEvents.map((event, idx) => {
              const feeNum = Number(event.registration_fee || 0);
              const badge =
                event.timeline_bucket === "ongoing"
                  ? { kind: "live" as const, text: "Live" }
                  : event.is_paid
                    ? { kind: "fee" as const, text: event.has_multiple_tickets ? "Multi-tier" : `₹${feeNum}` }
                    : event.enable_waitlist
                      ? { kind: "fee" as const, text: "Waitlist" }
                      : null;

              const mobilePill =
                event.timeline_bucket === "ongoing"
                  ? { text: "Live", className: "bg-emerald-600 text-white" }
                  : event.is_paid
                    ? {
                        text: event.has_multiple_tickets ? "Multi-tier" : `₹${feeNum}`,
                        className: "bg-[#1D4ED8] text-white",
                      }
                    : { text: "Free", className: "bg-emerald-600 text-white" };

              const seatsText = event.max_seats
                ? `${event.registered_count} / ${event.max_seats} going`
                : event.is_paid
                  ? `${event.registered_count} registered`
                  : "Free entry";

              const venueLabel =
                event.event_mode === "online" ? "Online" : event.venue || "Campus venue";

              return (
                <article
                  key={event.id}
                  style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
                  className="glass-panel rounded-[22px] md:rounded-md overflow-hidden flex flex-col justify-between h-full md:transition-all md:duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md md:hover:border-primary/40 md:animate-fade-in-up"
                >
                  <Link
                    href={`/event/${event.slug}`}
                    className="block relative w-full aspect-video bg-surface-subtle overflow-hidden"
                  >
                    {event.banner_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={event.banner_url}
                        alt={event.title}
                        loading={idx < 3 ? "eager" : "lazy"}
                        decoding="async"
                        className="w-full h-full object-cover object-center"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-primary-container via-surface-subtle to-[#1D4ED8]/20 flex flex-col items-center justify-center p-4 text-center">
                        <span className="font-headline font-bold text-2xl text-primary tracking-tight">
                          {BRAND.monogram}
                        </span>
                        <span className="font-label text-label-sm text-on-surface-secondary mt-1">
                          {event.community_name}
                        </span>
                      </div>
                    )}

                    {/* Mobile Image Overlays */}
                    <div
                      aria-hidden="true"
                      className="md:hidden absolute inset-0 bg-gradient-to-t from-slate-950/55 via-transparent to-transparent"
                    />
                    <span className="md:hidden absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/95 text-[11px] font-semibold text-on-surface tabular-nums shadow-sm">
                      {formatCompactEventDate(event.start_at, event.timezone)}
                    </span>
                    <span
                      className={`md:hidden absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-semibold tabular-nums shadow-sm whitespace-nowrap ${mobilePill.className}`}
                    >
                      {mobilePill.text}
                    </span>
                    <span className="md:hidden absolute bottom-2.5 left-3 px-2.5 py-0.5 rounded-full bg-slate-900/60 border border-white/25 text-white text-[11px] font-medium max-w-[75%] truncate">
                      {event.community_name}
                    </span>

                    {/* Desktop Badge */}
                    {badge && (
                      <span className="hidden md:inline-flex absolute top-2.5 right-2.5 items-center gap-1.5 px-2 py-0.5 rounded-sm bg-surface/95 border border-border-subtle font-label text-label-sm text-on-surface tabular-nums">
                        {badge.kind === "live" && (
                          <span className="w-1.5 h-1.5 rounded-full bg-status-live" aria-hidden="true" />
                        )}
                        <span>{badge.text}</span>
                      </span>
                    )}
                  </Link>

                  {/* Mobile Compact Card Body */}
                  <div className="md:hidden p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/event/${event.slug}`}>
                        <h2 className="font-headline text-[16px] font-bold text-on-surface leading-snug truncate">
                          {event.title}
                        </h2>
                      </Link>
                      <p className="text-[12.5px] text-on-surface-muted mt-0.5 flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {venueLabel} · {seatsText}
                        </span>
                      </p>
                    </div>
                    <Link
                      href={`/event/${event.slug}`}
                      className="min-h-[40px] px-4 rounded-full bg-[#1D4ED8]/10 text-primary font-semibold text-[12.5px] inline-flex items-center justify-center whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                    >
                      {activeTab === "past" ? "Recap" : "Register"}
                    </Link>
                  </div>

                  {/* Desktop Card Body */}
                  <div className="hidden md:flex p-4 flex-col gap-1.5 flex-1">
                    <span className="font-label text-label-sm text-primary tabular-nums">
                      {formatEventDate(event.start_at, event.timezone)}
                    </span>
                    <Link href={`/event/${event.slug}`}>
                      <h2 className="font-headline text-headline-sm text-on-surface hover:text-primary transition-colors">
                        {event.title}
                      </h2>
                    </Link>
                    <p className="font-body text-body-sm text-on-surface-muted">
                      {venueLabel} · {event.community_name}
                    </p>
                  </div>

                  {/* Desktop Card Footer */}
                  <footer className="hidden md:flex px-4 py-3 border-t border-border-footer items-center justify-between gap-2">
                    <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                      {seatsText}
                    </span>
                    <Link
                      href={`/event/${event.slug}`}
                      className="inline-flex items-center gap-1 font-label text-label-md text-primary hover:text-primary-hover transition-colors"
                    >
                      <span>{activeTab === "past" ? "View recap" : "Details"}</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                  </footer>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
