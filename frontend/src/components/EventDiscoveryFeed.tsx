"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Calendar, LayoutDashboard, LogIn, Search } from "lucide-react";

import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { BRAND } from "@/config/brand";
import { authApi, getAccessToken, type Community, type EventSummary, type TimelineBucket } from "@/lib/api";

const TIMELINE_TABS: { id: TimelineBucket; label: string }[] = [
  { id: "ongoing", label: "Ongoing" },
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Past" },
];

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

interface EventDiscoveryFeedProps {
  initialEvents: EventSummary[];
  initialCommunities: Community[];
}

export function EventDiscoveryFeed({
  initialEvents,
  initialCommunities,
}: EventDiscoveryFeedProps) {
  const [activeTab, setActiveTab] = useState<TimelineBucket>(() => {
    if (initialEvents.some((e) => e.timeline_bucket === "upcoming")) return "upcoming";
    if (initialEvents.some((e) => e.timeline_bucket === "ongoing")) return "ongoing";
    if (initialEvents.some((e) => e.timeline_bucket === "past")) return "past";
    return "upcoming";
  });
  const [selectedCommunity, setSelectedCommunity] = useState("all");
  const [freeOnly, setFreeOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [isSignedIn, setIsSignedIn] = useState(false);

  useEffect(() => {
    let active = true;
    if (!getAccessToken()) return;
    authApi
      .me()
      .then(() => {
        if (active) setIsSignedIn(true);
      })
      .catch(() => {
        if (active) setIsSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredEvents = useMemo(() => {
    const term = search.trim().toLowerCase();
    return initialEvents.filter((event) => {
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
  }, [initialEvents, activeTab, selectedCommunity, freeOnly, search]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header Row */}
      <header className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-on-surface">
          {BRAND.copy.eventsTitle}
        </h1>
        <p className="font-body text-body-md text-on-surface-secondary">
          {BRAND.copy.eventsSubtitle}
        </p>
      </header>

      {/* Filter Bar */}
      <section aria-label="Event filters" className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-4">
        <SlidingTabs
          ariaLabel="Event timeline"
          value={activeTab}
          onChange={setActiveTab}
          className="self-start sm:self-auto"
          buttonClassName="px-3.5 py-1.5 min-h-[36px] font-label text-label-md"
          options={TIMELINE_TABS.map((tab) => {
            const count = initialEvents.filter((e) => e.timeline_bucket === tab.id).length;
            return {
              value: tab.id,
              label: (
                <>
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span className="text-[11px] text-on-surface-muted tabular-nums">({count})</span>
                  )}
                </>
              ),
            };
          })}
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
              className="w-full h-9 text-left pl-9 pr-3 rounded glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>

          <label htmlFor="community-filter" className="sr-only">
            Filter by community
          </label>
          <select
            id="community-filter"
            value={selectedCommunity}
            onChange={(e) => setSelectedCommunity(e.target.value)}
            className="h-9 pl-3 pr-8 rounded glass-input font-label text-label-md text-on-surface-secondary focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          >
            <option value="all">All Communities</option>
            {initialCommunities.map((comm) => (
              <option key={comm.id} value={comm.slug}>
                {comm.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-pressed={freeOnly}
            onClick={() => setFreeOnly((prev) => !prev)}
            className={`h-9 px-3 rounded font-label text-label-md border transition-all duration-150 active:scale-[0.98] hover:-translate-y-px ${
              freeOnly
                ? "bg-primary-container border-primary text-primary"
                : "glass-input border-border-subtle text-on-surface-secondary hover:text-on-surface"
            }`}
          >
            Free only
          </button>
        </div>
      </section>

      {/* Event Cards Grid */}
      {filteredEvents.length === 0 ? (
        <section className="glass-panel rounded-md p-8 sm:p-10 flex flex-col items-center text-center gap-4">
          <span className="w-12 h-12 rounded-md bg-primary-container text-primary flex items-center justify-center">
            <Calendar className="w-6 h-6" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1.5 max-w-md">
            <h2 className="font-headline text-headline-md text-on-surface">
              No {activeTab} events right now
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary">
              Try another timeline tab or filter, or check back after campus organizers publish new
              programs.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {isSignedIn ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                <span>Go to Dashboard</span>
              </Link>
            ) : (
              <Link
                href="/register?mode=login"
                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Sign In</span>
              </Link>
            )}
            <Link
              href="/communities"
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded glass-input text-on-surface hover:border-primary hover:text-primary font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              <span>View Communities</span>
            </Link>
          </div>
        </section>
      ) : (
        <section aria-label="Campus events grid">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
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
                  className="glass-panel rounded-md overflow-hidden flex flex-col justify-between h-full transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary/40 animate-fade-in-up"
                >
                  <Link href={`/event/${event.slug}`} className="block relative aspect-[16/10] bg-surface-subtle overflow-hidden">
                    {event.banner_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={event.banner_url}
                        alt={event.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-primary-container via-surface-subtle to-primary/20 flex flex-col items-center justify-center p-4 text-center">
                        <span className="font-headline font-bold text-2xl text-primary tracking-tight">
                          {BRAND.monogram}
                        </span>
                        <span className="font-label text-label-sm text-on-surface-secondary mt-1">
                          {event.community_name}
                        </span>
                      </div>
                    )}
                    {badge && (
                      <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-surface/95 border border-border-subtle font-label text-label-sm text-on-surface tabular-nums">
                        {badge.kind === "live" && (
                          <span className="w-1.5 h-1.5 rounded-full bg-status-live" aria-hidden="true" />
                        )}
                        <span>{badge.text}</span>
                      </span>
                    )}
                  </Link>

                  <div className="p-4 flex flex-col gap-1.5 flex-1">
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

                  <footer className="px-4 py-3 border-t border-border-footer flex items-center justify-between gap-2">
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
