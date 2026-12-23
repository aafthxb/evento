"use client";

import { startTransition, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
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
  MapPin,
  QrCode,
  Ticket,
  Users,
  X,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { BrandMark } from "@/components/BrandMark";
import { DashboardPendingApprovals } from "@/components/DashboardPendingApprovals";
import { MobileHeader } from "@/components/MobileHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  CACHE_KEYS,
  certificatesApi,
  eventsApi,
  getAccessToken,
  registrationsApi,
  type EventSummary,
  type MyCertificateItem,
  type StudentRegistration,
} from "@/lib/api";
import { invalidateMemoryCache, readMemoryCache } from "@/lib/memoryCache";
import { deferDuringTabGlide } from "@/lib/navTransition";

export default function DashboardPage() {
  const { user: profile, authLoading } = useAuth();
  const [tickets, setTickets] = useState<StudentRegistration[]>(
    () => readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets())?.data ?? []
  );
  const [certificates, setCertificates] = useState<MyCertificateItem[]>(
    () => readMemoryCache<MyCertificateItem[]>(CACHE_KEYS.myCertificates())?.data ?? []
  );
  const [managedEvents, setManagedEvents] = useState<EventSummary[]>(
    () => readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents())?.data ?? []
  );
  const [loading, setLoading] = useState(
    () =>
      !(
        readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets()) ||
        readMemoryCache<MyCertificateItem[]>(CACHE_KEYS.myCertificates()) ||
        readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents())
      )
  );
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvalBusyId, setApprovalBusyId] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);
  const [qrPass, setQrPass] = useState<StudentRegistration | null>(null);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setTickets([]);
      setCertificates([]);
      setManagedEvents([]);
      setSignedOut(true);
      setLoading(false);
      return;
    }

    setSignedOut(false);
    setError(null);

    const cachedTickets = readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets());
    const cachedCerts = readMemoryCache<MyCertificateItem[]>(CACHE_KEYS.myCertificates());
    const cachedManaged = readMemoryCache<EventSummary[]>(CACHE_KEYS.managedEvents());

    if (cachedTickets) setTickets(cachedTickets.data);
    if (cachedCerts) setCertificates(cachedCerts.data);
    if (cachedManaged) setManagedEvents(cachedManaged.data);

    const hasAnyCache = Boolean(cachedTickets || cachedCerts || cachedManaged);
    setLoading(!hasAnyCache);

    const cancelDeferred = deferDuringTabGlide(() => {
      if (!active) return;
      Promise.all([
        registrationsApi.myTickets(),
        certificatesApi.myCertificates(),
        eventsApi.listManaged().catch(() => [] as EventSummary[]),
      ])
        .then(([myTickets, myCerts, managed]) => {
          if (!active) return;
          startTransition(() => {
            setTickets(myTickets);
            setCertificates(myCerts);
            setManagedEvents(managed);
          });
        })
        .catch((err) => {
          if (!active) return;
          if (err instanceof ApiError && err.status === 401) {
            setSignedOut(true);
            setTickets([]);
            setCertificates([]);
            setManagedEvents([]);
            return;
          }
          if (!hasAnyCache) {
            setError(err instanceof ApiError ? err.message : "Could not load dashboard.");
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
  }, []);

  useEffect(() => {
    if (!authLoading && !profile) {
      setTickets([]);
      setCertificates([]);
      setManagedEvents([]);
      setSignedOut(true);
      setLoading(false);
    }
  }, [authLoading, profile]);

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

  const featuredPass = upcomingTickets[0] || null;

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

  useEffect(() => {
    if (!approvalNotice) return;
    const t = setTimeout(() => setApprovalNotice(null), 4000);
    return () => clearTimeout(t);
  }, [approvalNotice]);

  const pendingApprovals = useMemo(
    () =>
      !authLoading && profile?.id
        ? managedEvents.filter(
            (e) => e.status === "pending_approval" && e.can_approve === true
          )
        : [],
    [authLoading, profile?.id, managedEvents]
  );

  const handleApprovalDecision = async (
    event: EventSummary,
    action: "approve" | "reject",
    notes = ""
  ) => {
    setApprovalBusyId(event.id);
    setApprovalError(null);
    setApprovalNotice(null);
    try {
      const updated = await eventsApi.transitionStatus(event.id, action, notes);
      invalidateMemoryCache("/events");
      setManagedEvents((prev) =>
        prev.map((item) =>
          item.id === event.id
            ? {
                ...item,
                status: updated.status,
                can_approve: updated.can_approve,
              }
            : item
        )
      );
      setApprovalNotice(
        action === "approve"
          ? `Approved and published "${event.title}".`
          : `Rejected "${event.title}".`
      );
      const refreshed = await eventsApi
        .listManaged(undefined, { force: true })
        .catch(() => null);
      if (refreshed) {
        startTransition(() => {
          setManagedEvents(refreshed);
        });
      }
    } catch (err) {
      setApprovalError(
        err instanceof ApiError
          ? err.message
          : `Could not ${action} "${event.title}".`
      );
    } finally {
      setApprovalBusyId(null);
    }
  };

  const firstName = profile?.full_name?.trim().split(/\s+/)[0];

  return (
    <AppShell hideMobileTopBar>
      <div className="flex flex-col md:gap-6">
        <MobileHeader
          leading={<BrandMark showLocation={false} href="/dashboard" />}
          rightAction={
            !signedOut ? (
              <Link
                href="/certificates"
                aria-label="Certificates"
                className="glass-mobile-pill-btn relative w-9 h-9 rounded-full flex items-center justify-center text-on-surface shrink-0 active:scale-95 transition-transform touch-manipulation"
              >
                <Award className="w-[18px] h-[18px]" aria-hidden="true" />
                {certificatesReadyCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-[#2563EB] ring-2 ring-white"
                  />
                )}
              </Link>
            ) : undefined
          }
        />

        <div className="flex flex-col gap-5 pt-5 pb-6 px-0.5 md:pt-0 md:pb-0 md:px-0 md:gap-6">
          <header className="md:hidden flex flex-col gap-1 px-0.5">
            <h1 className="font-headline text-[24px] font-bold tracking-[-0.02em] text-on-surface leading-tight">
              {firstName ? `Hi, ${firstName}` : "Home"}
            </h1>
            <p className="font-body text-[13.5px] text-on-surface-secondary leading-snug">
              {profile
                ? "Here is your campus activity overview."
                : "Track your passes, certificates, and events."}
            </p>
          </header>

          <header className="hidden md:flex flex-col gap-1">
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
          <section className="glass-panel rounded-[22px] md:rounded-md p-6 md:p-8 flex flex-col items-center text-center gap-3 mt-1 md:mt-0">
            <span className="w-12 h-12 rounded-full md:rounded-md bg-primary-container text-primary flex items-center justify-center">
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
                className="btn-glass-primary inline-flex items-center min-h-[44px] px-5 py-2.5 rounded-xl md:rounded font-label text-label-lg"
              >
                Sign In
              </Link>
            </div>
          </section>
        ) : loading ? (
          <div className="flex flex-col gap-5 md:gap-6" aria-busy="true" aria-label="Loading dashboard">
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 md:gap-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between gap-2.5 md:gap-3"
                >
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-3.5 w-20 md:h-4 md:w-28" />
                    <Skeleton className="w-7 h-7 rounded-full md:w-9 md:h-9 md:rounded-md" />
                  </div>
                  <Skeleton className="h-7 w-12 md:h-8 md:w-16" />
                  <Skeleton className="hidden md:block h-3.5 w-24" />
                </div>
              ))}
            </section>
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-5 md:gap-4">
              <div className="lg:col-span-2 glass-panel rounded-[22px] md:rounded-md p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-5 w-44 md:w-48" />
                  <Skeleton className="h-4 w-16" />
                </div>
                <div className="flex flex-col gap-3">
                  {Array.from({ length: 3 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="rounded p-4 md:p-3.5 glass-input flex items-center justify-between gap-3"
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
              <div className="glass-panel rounded-[20px] md:rounded-md p-5 flex flex-col gap-3.5 md:gap-3">
                <Skeleton className="h-5 w-44 mb-1" />
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 p-3.5 md:p-3 rounded glass-input"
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
          <div className="flex flex-col gap-5 md:gap-6">
            {/* Quick Stat Cards (2x2 compact grid on mobile, 4-col on desktop) */}
            <section
              aria-label="Student metrics"
              className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 md:gap-4"
            >
              <Link
                href="/tickets"
                className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between md:gap-3 hover:border-primary/40 transition-all duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-on-surface-muted md:font-label md:text-label-md md:text-on-surface-secondary">
                    <span className="md:hidden">Registered</span>
                    <span className="hidden md:inline">Registered Events</span>
                  </span>
                  <span className="w-7 h-7 rounded-full bg-[#1D4ED8]/10 text-primary md:w-9 md:h-9 md:rounded-md md:bg-primary-container flex items-center justify-center shrink-0">
                    <Compass className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-3 md:mt-0">
                  <span className="font-headline text-[24px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                    {tickets.length}
                  </span>
                  <span className="md:hidden text-[11px] font-medium text-primary whitespace-nowrap tabular-nums">
                    {upcomingTickets.length} upcoming
                  </span>
                </div>
                <span className="hidden md:inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  View registrations
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/tickets"
                className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between md:gap-3 hover:border-primary/40 transition-all duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-on-surface-muted md:font-label md:text-label-md md:text-on-surface-secondary">
                    <span className="md:hidden">Passes</span>
                    <span className="hidden md:inline">Confirmed Passes</span>
                  </span>
                  <span className="w-7 h-7 rounded-full bg-emerald-500/12 text-emerald-700 md:w-9 md:h-9 md:rounded-md md:bg-primary-container md:text-primary flex items-center justify-center shrink-0">
                    <Ticket className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-3 md:mt-0">
                  <span className="font-headline text-[24px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                    {confirmedCount}
                  </span>
                  <span className="md:hidden text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                    Active QR
                  </span>
                </div>
                <span className="hidden md:inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Open ticket wallet
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/certificates"
                className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between md:gap-3 hover:border-primary/40 transition-all duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-on-surface-muted md:font-label md:text-label-md md:text-on-surface-secondary">
                    <span className="md:hidden">Certificates</span>
                    <span className="hidden md:inline">Certificates Ready</span>
                  </span>
                  <span className="w-7 h-7 rounded-full bg-sky-500/12 text-sky-700 md:w-9 md:h-9 md:rounded-md md:bg-primary-container md:text-primary flex items-center justify-center shrink-0">
                    <Award className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-3 md:mt-0">
                  <span className="font-headline text-[24px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                    {certificatesReadyCount}
                  </span>
                  <span className="md:hidden text-[11px] font-medium text-on-surface-muted whitespace-nowrap">
                    Verified PDF
                  </span>
                </div>
                <span className="hidden md:inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Download PDFs
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>

              <Link
                href="/manage"
                className="glass-panel rounded-[18px] p-4 min-h-[100px] md:rounded-md md:p-5 md:min-h-0 flex flex-col justify-between md:gap-3 hover:border-primary/40 transition-all duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-on-surface-muted md:font-label md:text-label-md md:text-on-surface-secondary">
                    <span className="md:hidden">Managed</span>
                    <span className="hidden md:inline">Managed Events</span>
                  </span>
                  <span className="w-7 h-7 rounded-full bg-amber-500/12 text-amber-700 md:w-9 md:h-9 md:rounded-md md:bg-primary-container md:text-primary flex items-center justify-center shrink-0">
                    <CalendarCheck className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-3 md:mt-0">
                  <span className="font-headline text-[24px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                    {managedEvents.length}
                  </span>
                  <span className="md:hidden text-[11px] font-medium text-amber-700 whitespace-nowrap tabular-nums">
                    {draftManagedCount} drafts
                  </span>
                </div>
                <span className="hidden md:inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Manage events
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>
            </section>

            {approvalNotice && (
              <div
                role="status"
                className="px-4 py-2.5 rounded-[14px] md:rounded bg-status-live-bg border border-status-live/20 text-status-live font-label text-label-sm flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{approvalNotice}</span>
              </div>
            )}

            {!authLoading && Boolean(profile?.id) && pendingApprovals.length > 0 && (
              <DashboardPendingApprovals
                events={pendingApprovals}
                onDecision={handleApprovalDecision}
                busyEventId={approvalBusyId}
                error={approvalError}
              />
            )}

            {/* Mobile Wallet-Style Upcoming Pass Hero Card */}
            {featuredPass && (
              <section aria-label="Upcoming Pass" className="md:hidden flex flex-col gap-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <h2 className="font-headline text-[15px] font-bold text-on-surface">
                    Upcoming Pass
                  </h2>
                  <Link href="/tickets" className="text-[12px] font-medium text-primary">
                    Wallet Ready
                  </Link>
                </div>

                <div className="glass-panel rounded-[22px] overflow-hidden relative">
                  <div className="wallet-notch-left" aria-hidden="true" />
                  <div className="wallet-notch-right" aria-hidden="true" />

                  <div className="bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] px-4 py-3 text-white flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                        <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <span className="text-[12px] font-semibold tracking-wide uppercase truncate">
                        {featuredPass.community_name}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/25 text-[11px] font-semibold whitespace-nowrap shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
                      Confirmed
                    </span>
                  </div>

                  <div className="p-5 flex flex-col gap-4">
                    <div>
                      <Link href={`/event/${featuredPass.event_slug}`}>
                        <h3 className="font-headline text-[17px] font-bold text-on-surface leading-snug">
                          {featuredPass.event_title}
                        </h3>
                      </Link>
                      <p className="text-[12.5px] text-on-surface-muted mt-1.5 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span className="tabular-nums">
                          {new Date(featuredPass.event_start_at).toLocaleString("en-IN", {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      </p>
                      <p className="text-[12.5px] text-on-surface-muted mt-1 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {featuredPass.event_venue || "Campus venue"} ·{" "}
                          {featuredPass.attendance_mode === "dual" ? "Dual-Session" : "Single Session"}
                        </span>
                      </p>
                    </div>

                    <div className="border-t border-dashed border-[#CBD5E1] pt-3.5 flex items-center justify-between gap-3">
                      <div className="flex flex-col min-w-0">
                        <span className="text-[10.5px] uppercase tracking-wider text-on-surface-muted font-medium">
                          Pass ID
                        </span>
                        <span className="font-mono text-[13px] font-semibold text-on-surface tabular-nums truncate">
                          {featuredPass.qr_token || "Pending QR"}
                        </span>
                      </div>
                      {featuredPass.qr_token ? (
                        <button
                          type="button"
                          onClick={() => setQrPass(featuredPass)}
                          className="btn-glass-primary min-h-[44px] px-4 rounded-xl font-semibold text-[13px] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <QrCode className="w-4 h-4" aria-hidden="true" />
                          <span>View QR</span>
                        </button>
                      ) : (
                        <Link
                          href="/tickets"
                          className="btn-glass-tint min-h-[44px] px-4 rounded-xl font-semibold text-[13px] inline-flex items-center whitespace-nowrap shrink-0"
                        >
                          Open Wallet
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Quick Links & Upcoming Passes */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-5 md:gap-4">
              {/* Desktop Upcoming Confirmed Passes */}
              <div className="hidden md:flex lg:col-span-2 glass-panel rounded-md p-5 flex-col gap-4">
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
                      className="btn-glass-primary inline-flex items-center min-h-[40px] px-4 py-2 rounded-xl md:rounded font-label text-label-md"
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

              {/* Activity & Managed Stats */}
              <div className="flex flex-col gap-2.5 md:gap-3 md:glass-panel md:rounded-md md:p-5">
                <div className="flex items-center justify-between px-0.5 md:px-0">
                  <h2 className="font-headline text-[15px] font-bold md:text-headline-sm md:font-semibold text-on-surface">
                    Activity &amp; Quick Stats
                  </h2>
                  <span className="md:hidden text-[12px] font-medium text-on-surface-muted">
                    Overview
                  </span>
                </div>

                <div className="glass-panel rounded-[20px] divide-y divide-white/70 md:bg-none md:bg-transparent md:border-0 md:shadow-none md:backdrop-blur-none md:rounded-none md:divide-y-0 flex flex-col md:gap-3">
                  <Link
                    href="/tickets"
                    className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input md:hover:border-primary/40 flex items-center justify-between gap-3.5 md:gap-3 transition-colors"
                  >
                    <span className="flex items-center gap-3 md:gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-emerald-500/12 text-emerald-700 md:w-auto md:h-auto md:bg-transparent md:text-primary flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="font-label text-[13.5px] font-semibold md:text-label-md md:font-medium text-on-surface truncate">
                        Events Attended
                      </span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full md:rounded-sm bg-emerald-500/15 text-emerald-700 md:bg-primary-container md:text-primary font-label text-[11px] md:text-label-sm font-semibold tabular-nums shrink-0">
                      {attendedCount}
                    </span>
                  </Link>

                  <Link
                    href="/tickets"
                    className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input md:hover:border-primary/40 flex items-center justify-between gap-3.5 md:gap-3 transition-colors"
                  >
                    <span className="flex items-center gap-3 md:gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-amber-500/12 text-amber-700 md:w-auto md:h-auto md:bg-transparent md:text-primary flex items-center justify-center shrink-0">
                        <Clock className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="font-label text-[13.5px] font-semibold md:text-label-md md:font-medium text-on-surface truncate">
                        Pending / Waitlisted
                      </span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full md:rounded-sm bg-amber-500/15 text-amber-800 md:bg-primary-container md:text-primary font-label text-[11px] md:text-label-sm font-semibold tabular-nums shrink-0">
                      {pendingOrWaitlistedCount}
                    </span>
                  </Link>

                  <Link
                    href="/manage"
                    className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input md:hover:border-primary/40 flex items-center justify-between gap-3.5 md:gap-3 transition-colors"
                  >
                    <span className="flex items-center gap-3 md:gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-[#1D4ED8]/10 text-primary md:w-auto md:h-auto md:bg-transparent flex items-center justify-center shrink-0">
                        <FileEdit className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="font-label text-[13.5px] font-semibold md:text-label-md md:font-medium text-on-surface truncate">
                        Draft Events
                      </span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full md:rounded-sm bg-[#1D4ED8]/10 md:bg-primary-container text-primary font-label text-[11px] md:text-label-sm font-semibold tabular-nums shrink-0">
                      {draftManagedCount}
                    </span>
                  </Link>

                  <Link
                    href="/manage"
                    className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input md:hover:border-primary/40 flex items-center justify-between gap-3.5 md:gap-3 transition-colors"
                  >
                    <span className="flex items-center gap-3 md:gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-sky-500/12 text-sky-700 md:w-auto md:h-auto md:bg-transparent md:text-primary flex items-center justify-center shrink-0">
                        <Globe className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="font-label text-[13.5px] font-semibold md:text-label-md md:font-medium text-on-surface truncate">
                        Published Events
                      </span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full md:rounded-sm bg-sky-500/12 text-sky-700 md:bg-primary-container md:text-primary font-label text-[11px] md:text-label-sm font-semibold tabular-nums shrink-0">
                      {publishedManagedCount}
                    </span>
                  </Link>

                  <Link
                    href="/manage"
                    className="px-4 py-4 min-h-[60px] md:min-h-0 md:p-3 md:rounded md:glass-input md:hover:border-primary/40 flex items-center justify-between gap-3.5 md:gap-3 transition-colors"
                  >
                    <span className="flex items-center gap-3 md:gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-[#1D4ED8]/10 text-primary md:w-auto md:h-auto md:bg-transparent flex items-center justify-center shrink-0">
                        <Users className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="font-label text-[13.5px] font-semibold md:text-label-md md:font-medium text-on-surface truncate">
                        Total Registrations
                      </span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full md:rounded-sm bg-[#1D4ED8]/10 md:bg-primary-container text-primary font-label text-[11px] md:text-label-sm font-semibold tabular-nums shrink-0">
                      {totalManagedRegistrations}
                    </span>
                  </Link>
                </div>
              </div>
            </section>
          </div>
        )}
        </div>
      </div>

      {/* Mobile QR Pass Bottom Sheet */}
      {typeof document !== "undefined" &&
        qrPass &&
        qrPass.qr_token &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setQrPass(null);
            }}
            className="fixed inset-0 z-[100] bg-[#0F172A]/35 backdrop-blur-sm flex items-end justify-center animate-backdrop-fade"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`QR pass for ${qrPass.event_title}`}
              className="w-full max-w-[420px] bg-white/95 backdrop-blur-2xl rounded-t-[28px] border-t border-white p-5 pb-8 shadow-2xl animate-fade-in-up"
            >
              <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-4" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 text-[11px] font-semibold">
                    Confirmed · {qrPass.attendance_mode === "dual" ? "Dual-Session" : "Single Session"}
                  </span>
                  <h3 className="font-headline text-[18px] font-bold text-on-surface mt-1.5">
                    {qrPass.event_title}
                  </h3>
                  <p className="text-[12.5px] text-on-surface-muted truncate">
                    {qrPass.student_name}
                    {qrPass.student_academic_label ? ` · ${qrPass.student_academic_label}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQrPass(null)}
                  aria-label="Close"
                  className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-on-surface shrink-0"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
              <div className="my-5 p-5 rounded-[20px] bg-white border border-slate-200 flex flex-col items-center gap-3 shadow-sm">
                <QRCodeSVG value={qrPass.qr_token} size={160} level="M" />
                <span className="font-mono text-[13px] font-semibold text-on-surface tracking-wider">
                  {qrPass.qr_token}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQrPass(null)}
                className="w-full min-h-[46px] rounded-full bg-primary hover:bg-primary-hover text-on-primary font-semibold text-[14px]"
              >
                Done
              </button>
            </div>
          </div>,
          document.body
        )}
    </AppShell>
  );
}
