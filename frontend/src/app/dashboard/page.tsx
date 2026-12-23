"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Award,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Compass,
  FileEdit,
  Globe,
  LayoutDashboard,
  Ticket,
  Users,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  authApi,
  certificatesApi,
  eventsApi,
  getAccessToken,
  registrationsApi,
  type EventSummary,
  type MyCertificateItem,
  type Profile,
  type StudentRegistration,
} from "@/lib/api";

export default function DashboardPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [tickets, setTickets] = useState<StudentRegistration[]>([]);
  const [certificates, setCertificates] = useState<MyCertificateItem[]>([]);
  const [managedEvents, setManagedEvents] = useState<EventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setSignedOut(true);
      setLoading(false);
      return;
    }

    Promise.all([
      authApi.me().catch(() => null),
      registrationsApi.myTickets(),
      certificatesApi.myCertificates(),
      eventsApi.listManaged().catch(() => [] as EventSummary[]),
    ])
      .then(([me, myTickets, myCerts, managed]) => {
        if (!active) return;
        if (!me && myTickets.length === 0 && myCerts.length === 0 && !getAccessToken()) {
          setSignedOut(true);
          return;
        }
        setProfile(me);
        setTickets(myTickets);
        setCertificates(myCerts);
        setManagedEvents(managed);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          setSignedOut(true);
          return;
        }
        setError(err instanceof ApiError ? err.message : "Could not load dashboard.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const confirmedCount = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.status === "registered" ||
          t.status === "partial" ||
          t.status === "attended"
      ).length,
    [tickets]
  );

  const certificatesReadyCount = useMemo(
    () => certificates.filter((c) => c.is_eligible).length,
    [certificates]
  );

  const upcomingTickets = useMemo(
    () =>
      tickets
        .filter(
          (t) =>
            t.timeline_bucket !== "past" &&
            (t.status === "registered" || t.status === "partial")
        )
        .slice(0, 3),
    [tickets]
  );

  const attendedCount = useMemo(
    () => tickets.filter((t) => t.status === "attended").length,
    [tickets]
  );

  const pendingOrWaitlistedCount = useMemo(
    () =>
      tickets.filter(
        (t) => t.status === "payment_pending" || t.status === "waitlisted"
      ).length,
    [tickets]
  );

  const draftManagedCount = useMemo(
    () => managedEvents.filter((e) => e.status === "draft").length,
    [managedEvents]
  );

  const publishedManagedCount = useMemo(
    () => managedEvents.filter((e) => e.status === "published").length,
    [managedEvents]
  );

  const totalManagedRegistrations = useMemo(
    () => managedEvents.reduce((sum, e) => sum + (e.registered_count || 0), 0),
    [managedEvents]
  );

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Dashboard</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            {profile
              ? `Welcome back, ${profile.full_name}. Here is your campus activity overview.`
              : "Overview of your registrations, entry passes, certificates, and managed events."}
          </p>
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
            <span className="w-12 h-12 rounded-md bg-primary-container text-primary flex items-center justify-center">
              <LayoutDashboard className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="font-headline text-headline-md text-on-surface">
              Sign in to view your dashboard
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary max-w-md">
              Track your registered events, confirmed QR passes, downloadable certificates, and
              organized campus events in one place.
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/register?mode=login"
                className="inline-flex items-center min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                Sign In
              </Link>
              <Link
                href="/register?mode=signup"
                className="inline-flex items-center min-h-[44px] px-5 py-2.5 rounded glass-input text-on-surface hover:border-primary/40 hover:text-primary font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                Create Account
              </Link>
            </div>
          </section>
        ) : loading ? (
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading dashboard">
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="glass-panel rounded-md p-5 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="w-9 h-9 rounded-md" />
                  </div>
                  <Skeleton className="h-8 w-16" />
                  <Skeleton className="h-3.5 w-24" />
                </div>
              ))}
            </section>
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 glass-panel rounded-md p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-4 w-16" />
                </div>
                <div className="flex flex-col gap-3">
                  {Array.from({ length: 3 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="rounded p-3.5 glass-input flex items-center justify-between gap-3"
                    >
                      <div className="flex flex-col gap-2 flex-1">
                        <Skeleton className="h-4 w-48 max-w-full" />
                        <Skeleton className="h-3.5 w-36" />
                      </div>
                      <Skeleton className="h-6 w-20 rounded-sm" />
                    </div>
                  ))}
                </div>
              </div>
              <div className="glass-panel rounded-md p-5 flex flex-col gap-3">
                <Skeleton className="h-5 w-44 mb-1" />
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 p-3 rounded glass-input"
                  >
                    <div className="flex items-center gap-2.5">
                      <Skeleton className="w-4 h-4 rounded-sm" />
                      <Skeleton className="h-4 w-28" />
                    </div>
                    <Skeleton className="h-5 w-8 rounded-sm" />
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {/* Quick Stat Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Link
                href="/tickets"
                className="glass-panel rounded-md p-5 flex flex-col gap-3 hover:border-primary/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-on-surface-secondary">
                    Registered Events
                  </span>
                  <span className="w-9 h-9 rounded-md bg-primary-container text-primary flex items-center justify-center">
                    <Compass className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-headline text-headline-lg text-on-surface">
                  {tickets.length}
                </div>
                <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  View registrations
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/tickets"
                className="glass-panel rounded-md p-5 flex flex-col gap-3 hover:border-primary/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-on-surface-secondary">
                    Confirmed Passes
                  </span>
                  <span className="w-9 h-9 rounded-md bg-primary-container text-primary flex items-center justify-center">
                    <Ticket className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-headline text-headline-lg text-on-surface">
                  {confirmedCount}
                </div>
                <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Open ticket wallet
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/certificates"
                className="glass-panel rounded-md p-5 flex flex-col gap-3 hover:border-primary/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-on-surface-secondary">
                    Certificates Ready
                  </span>
                  <span className="w-9 h-9 rounded-md bg-primary-container text-primary flex items-center justify-center">
                    <Award className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-headline text-headline-lg text-on-surface">
                  {certificatesReadyCount}
                </div>
                <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Download PDFs
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/manage"
                className="glass-panel rounded-md p-5 flex flex-col gap-3 hover:border-primary/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-on-surface-secondary">
                    Managed Events
                  </span>
                  <span className="w-9 h-9 rounded-md bg-primary-container text-primary flex items-center justify-center">
                    <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-headline text-headline-lg text-on-surface">
                  {managedEvents.length}
                </div>
                <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Manage events
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>
            </section>

            {/* Quick Links & Upcoming Passes */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 glass-panel rounded-md p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    Upcoming Confirmed Passes
                  </h2>
                  <Link
                    href="/tickets"
                    className="font-label text-label-md text-primary hover:underline"
                  >
                    View all
                  </Link>
                </div>

                {upcomingTickets.length === 0 ? (
                  <div className="py-6 text-center flex flex-col items-center gap-2">
                    <p className="font-body text-body-md text-on-surface-secondary">
                      No upcoming confirmed passes yet.
                    </p>
                    <Link
                      href="/"
                      className="inline-flex items-center min-h-[40px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
                    >
                      Explore Events
                    </Link>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {upcomingTickets.map((item) => (
                      <Link
                        key={item.id}
                        href={`/event/${item.event_slug}`}
                        className="rounded p-3.5 glass-input flex flex-wrap items-center justify-between gap-3 hover:border-primary/40 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
                      >
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-headline text-headline-sm text-on-surface truncate">
                            {item.event_title}
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-secondary">
                            <Calendar className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                            <span>
                              {new Date(item.event_start_at).toLocaleDateString("en-IN", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })}
                              {item.event_venue ? ` · ${item.event_venue}` : ""}
                            </span>
                          </span>
                        </div>
                        <span className="px-2.5 py-1 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm shrink-0">
                          {item.ticket_name || "Confirmed"}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div className="glass-panel rounded-md p-5 flex flex-col gap-3">
                <h2 className="font-headline text-headline-sm text-on-surface">
                  Activity &amp; Managed Stats
                </h2>
                <Link
                  href="/tickets"
                  className="flex items-center justify-between gap-3 p-3 rounded glass-input hover:border-primary/40 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-label-md text-on-surface">
                    <CheckCircle2 className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Events Attended</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-semibold tabular-nums">
                    {attendedCount}
                  </span>
                </Link>
                <Link
                  href="/tickets"
                  className="flex items-center justify-between gap-3 p-3 rounded glass-input hover:border-primary/40 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-label-md text-on-surface">
                    <Clock className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Pending / Waitlisted</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-semibold tabular-nums">
                    {pendingOrWaitlistedCount}
                  </span>
                </Link>
                <Link
                  href="/manage"
                  className="flex items-center justify-between gap-3 p-3 rounded glass-input hover:border-primary/40 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-label-md text-on-surface">
                    <FileEdit className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Draft Events</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-semibold tabular-nums">
                    {draftManagedCount}
                  </span>
                </Link>
                <Link
                  href="/manage"
                  className="flex items-center justify-between gap-3 p-3 rounded glass-input hover:border-primary/40 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-label-md text-on-surface">
                    <Globe className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Published Events</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-semibold tabular-nums">
                    {publishedManagedCount}
                  </span>
                </Link>
                <Link
                  href="/manage"
                  className="flex items-center justify-between gap-3 p-3 rounded glass-input hover:border-primary/40 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 font-label text-label-md text-on-surface">
                    <Users className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                    <span>Total Registrations</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-semibold tabular-nums">
                    {totalManagedRegistrations}
                  </span>
                </Link>
              </div>
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
