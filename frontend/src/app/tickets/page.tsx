"use client";

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { Clock, Download, Ticket } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { TicketsGridSkeleton } from "@/components/PageSkeletons";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  CACHE_KEYS,
  eventsApi,
  getAccessToken,
  registrationsApi,
  type StudentRegistration,
} from "@/lib/api";
import { readMemoryCache } from "@/lib/memoryCache";
import { deferDuringTabGlide } from "@/lib/navTransition";
import {
  loadOfflineTickets,
  saveOfflineTickets,
} from "@/lib/offline-qr";
import { downloadTicketPassPng } from "@/lib/ticketPassRenderer";

type WalletTab = "confirmed" | "pending" | "past";

function formatTicketStatusLabel(status: StudentRegistration["status"]): string {
  switch (status) {
    case "payment_pending":
      return "Pending Review";
    case "registered":
      return "Confirmed";
    case "attended":
      return "Attended";
    case "partial":
      return "Partial";
    case "waitlisted":
      return "Waitlisted";
    case "rejected":
      return "Rejected";
    default:
      return String(status).replace(/_/g, " ");
  }
}

export default function TicketsPage() {
  const { user, authLoading } = useAuth();
  const [tab, setTab] = useState<WalletTab>("confirmed");
  const [tickets, setTickets] = useState<StudentRegistration[]>(
    () => readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets())?.data ?? []
  );
  const [loading, setLoading] = useState(
    () => !readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets())
  );
  const [signedOut, setSignedOut] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(true);
  const tabScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateTabScrollCues = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = tabScrollRef.current;
      if (!el) return;
      setCanScrollLeft(el.scrollLeft > 2);
      setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setTickets([]);
      setSignedOut(true);
      setLoading(false);
      return;
    }

    setSignedOut(false);
    const cachedMem = readMemoryCache<StudentRegistration[]>(CACHE_KEYS.myTickets());
    if (cachedMem) {
      setTickets(cachedMem.data);
      setLoading(false);
    }

    const cancelDeferred = deferDuringTabGlide(() => {
      if (!active) return;

      if (!cachedMem) {
        // Load cached passes immediately from IndexedDB / localStorage for offline resilience
        loadOfflineTickets().then((cachedOffline) => {
          if (active && cachedOffline.length > 0) {
            startTransition(() => {
              setTickets((prev) => (prev.length > 0 ? prev : cachedOffline));
              setLoading(false);
            });
          }
        });
      }

      registrationsApi
        .myTickets()
        .then((rows) => {
          if (!active) return;
          startTransition(() => {
            setTickets(rows);
          });
          saveOfflineTickets(rows).catch(() => undefined);
        })
        .catch(() => undefined)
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
    if (!authLoading && !user) {
      setTickets([]);
      setSignedOut(true);
      setLoading(false);
    }
  }, [authLoading, user]);

  const confirmed = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.timeline_bucket !== "past" &&
          (t.status === "registered" || t.status === "partial" || t.status === "attended")
      ),
    [tickets]
  );

  const pending = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.status === "waitlisted" ||
          t.status === "payment_pending" ||
          t.status === "rejected"
      ),
    [tickets]
  );

  const past = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.timeline_bucket === "past" &&
          (t.status === "registered" || t.status === "partial" || t.status === "attended")
      ),
    [tickets]
  );

  const activeList = tab === "confirmed" ? confirmed : tab === "pending" ? pending : past;

  const ticketTabOptions = useMemo(
    () =>
      [
        { value: "confirmed" as const, label: "Confirmed", count: confirmed.length },
        { value: "pending" as const, label: "Pending / Waitlist", count: pending.length },
        { value: "past" as const, label: "Past", count: past.length },
      ].map((item) => ({
        value: item.value,
        label: (
          <>
            <span>{item.label}</span>
            <span className="text-[11px] text-on-surface-muted tabular-nums">
              ({item.count})
            </span>
          </>
        ),
      })),
    [confirmed.length, pending.length, past.length]
  );

  useEffect(() => {
    const el = tabScrollRef.current;
    if (!el) return;

    updateTabScrollCues();

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(updateTabScrollCues);
      resizeObserver.observe(el);
    }

    window.addEventListener("resize", updateTabScrollCues);
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateTabScrollCues);
    };
  }, [ticketTabOptions, signedOut, updateTabScrollCues]);

  const handleDownloadPass = async (reg: StudentRegistration, svgId: string) => {
    const svgEl = document.getElementById(svgId) as SVGElement | null;
    if (!svgEl || downloadingId === reg.id) return;
    setDownloadingId(reg.id);
    try {
      let templateUrl = reg.ticket_template_url ?? null;
      let templateConfig = reg.ticket_config_json ?? null;

      // For older cached/offline tickets lacking embedded template config, fetch event template once.
      if (!templateConfig || !Array.isArray(templateConfig.fields) || templateConfig.fields.length === 0) {
        const eventDetail = await eventsApi.getBySlug(reg.event_slug).catch(() => null);
        if (eventDetail) {
          templateUrl = eventDetail.ticket_template_url ?? templateUrl;
          templateConfig =
            eventDetail.ticket_config_json &&
            Array.isArray(eventDetail.ticket_config_json.fields) &&
            eventDetail.ticket_config_json.fields.length > 0
              ? eventDetail.ticket_config_json
              : templateConfig;
        }
      }

      await downloadTicketPassPng(reg, svgEl, {
        templateUrl,
        templateConfig,
        fallbackAcademicLabel: user?.academic_label || "",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <AppShell hideMobileTopBar>
      <div className="flex flex-col gap-3.5 md:gap-6">
        <MobileHeader title="My Tickets" />

        <header className="hidden md:flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">My Tickets</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Confirmed QR passes, pending UPI verifications, waitlist status, and past attendance.
          </p>
        </header>

        {signedOut ? (
          <section className="glass-panel rounded-[24px] md:rounded-md p-6 md:p-8 flex flex-col items-center text-center gap-3 mt-1 md:mt-0">
            <span className="w-12 h-12 rounded-full md:rounded-md bg-primary-container text-primary flex items-center justify-center">
              <Ticket className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="font-headline text-headline-md text-on-surface">
              Sign in to view your passes
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary max-w-md">
              Sign in to access your event passes and QR codes.
            </p>
            <Link
              href="/register?mode=login"
              className="btn-glass-primary mt-1 inline-flex items-center min-h-[44px] px-5 py-2.5 rounded-xl md:rounded font-label text-label-lg"
            >
              Sign In
            </Link>
          </section>
        ) : (
          <>
            {/* Status Tabs */}
            <div className="relative -mx-4 md:mx-0 min-w-0">
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute left-0 top-0 bottom-0 w-7 z-20 bg-gradient-to-r from-[#EAF2FF]/90 via-[#EAF2FF]/50 to-transparent transition-opacity duration-200 ${
                  canScrollLeft ? "opacity-100" : "opacity-0"
                }`}
              />
              <div
                ref={tabScrollRef}
                onScroll={updateTabScrollCues}
                className="w-full overflow-x-auto no-scrollbar px-4 scroll-px-4 md:px-0 md:scroll-px-0 py-0.5 flex items-center"
              >
                <SlidingTabs
                  ariaLabel="Ticket status"
                  value={tab}
                  onChange={setTab}
                  className="shrink-0"
                  buttonClassName="px-3.5 py-1.5 min-h-[36px] font-label text-label-md shrink-0 whitespace-nowrap"
                  options={ticketTabOptions}
                />
                <div className="w-4 shrink-0 md:hidden" aria-hidden="true" />
              </div>
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute right-0 top-0 bottom-0 w-7 z-20 bg-gradient-to-l from-[#EAF2FF]/90 via-[#EAF2FF]/50 to-transparent transition-opacity duration-200 ${
                  canScrollRight ? "opacity-100" : "opacity-0"
                }`}
              />
            </div>

            {loading ? (
              <TicketsGridSkeleton />
            ) : activeList.length === 0 ? (
              <section className="glass-panel rounded-[24px] md:rounded-md p-8 flex flex-col items-center text-center gap-3">
                <Ticket className="w-8 h-8 text-primary" aria-hidden="true" />
                <h2 className="font-headline text-headline-md text-on-surface">
                  No {tab} tickets yet
                </h2>
                <Link
                  href="/"
                  className="btn-glass-primary inline-flex items-center min-h-[42px] px-4 py-2 rounded-xl md:rounded font-label text-label-md"
                >
                  Explore Events
                </Link>
              </section>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6">
                {activeList.map((reg, idx) => {
                  const isConfirmed = Boolean(reg.qr_token);
                  const amountNum = Number(reg.amount || 0);
                  const statusLabel = formatTicketStatusLabel(reg.status);
                  const attendeeAcademic =
                    reg.student_academic_label || user?.academic_label || "";

                  return (
                    <article
                      key={reg.id}
                      style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
                      className="glass-panel rounded-[24px] md:rounded-md overflow-hidden flex flex-col justify-between transition-all duration-200 md:hover:-translate-y-0.5 md:hover:shadow-md md:hover:border-primary/40 md:animate-fade-in-up"
                    >
                      {/* Mobile Wallet Pass Layout */}
                      <div className="md:hidden flex flex-col">
                        <div
                          className={`${
                            isConfirmed
                              ? "bg-gradient-to-r from-[#1D4ED8] to-[#2563EB]"
                              : "bg-slate-800"
                          } px-4 py-3 text-white flex items-center justify-between gap-2`}
                        >
                          <span className="text-[12px] font-semibold tracking-wide uppercase truncate">
                            {reg.community_name} · {amountNum > 0 ? `Paid ₹${amountNum}` : "Free"}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 border ${
                              reg.status === "rejected"
                                ? "bg-rose-400/25 border-rose-200/40 text-rose-100"
                                : isConfirmed
                                  ? "bg-emerald-400/25 border-emerald-200/40 text-white"
                                  : "bg-amber-400/25 border-amber-200/40 text-amber-100"
                            }`}
                          >
                            {statusLabel}
                          </span>
                        </div>

                        <div className="p-4 flex flex-col gap-3.5">
                          <div>
                            <Link href={`/event/${reg.event_slug}`}>
                              <h2 className="font-headline text-[18px] font-bold text-on-surface leading-snug">
                                {reg.event_title}
                              </h2>
                            </Link>
                            <p className="text-[12.5px] text-on-surface-muted mt-1 tabular-nums">
                              {new Date(reg.event_start_at).toLocaleString("en-IN", {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                                hour: "numeric",
                                minute: "2-digit",
                              })}{" "}
                              · {reg.event_venue || "Campus"}
                            </p>
                          </div>

                          {reg.qr_token ? (
                            <>
                              <div className="bg-white/95 rounded-[18px] border border-slate-200/80 p-3.5 flex items-center gap-3.5 shadow-sm">
                                <div className="p-1 bg-white rounded-lg shrink-0">
                                  {isMobile && (
                                    <QRCodeSVG
                                      id={`qr-svg-mobile-${reg.id}`}
                                      value={reg.qr_token}
                                      size={92}
                                      level="M"
                                    />
                                  )}
                                </div>
                                <div className="min-w-0 flex flex-col gap-1">
                                  <span className="text-[10.5px] font-medium text-on-surface-muted uppercase tracking-wider">
                                    Attendee
                                  </span>
                                  <p className="text-[13.5px] font-bold text-on-surface truncate">
                                    {reg.student_name}
                                  </p>
                                  {attendeeAcademic && (
                                    <p className="text-[12px] text-on-surface-muted truncate">
                                      {attendeeAcademic}
                                    </p>
                                  )}
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-on-surface font-mono text-[11px] font-semibold">
                                      {reg.attendance_mode === "dual"
                                        ? "Dual-Session"
                                        : "Single Session"}
                                    </span>
                                    {reg.ticket_name && (
                                      <span className="text-[11px] text-on-surface-muted truncate">
                                        {reg.ticket_name}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-2 pt-0.5">
                                <span className="font-mono text-[12px] text-on-surface-muted truncate">
                                  {reg.qr_token}
                                </span>
                                <button
                                  type="button"
                                  disabled={downloadingId === reg.id}
                                  onClick={() =>
                                    void handleDownloadPass(reg, `qr-svg-mobile-${reg.id}`)
                                  }
                                  className="btn-glass-tint min-h-[40px] px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>{downloadingId === reg.id ? "Saving..." : "Save Pass"}</span>
                                </button>
                              </div>
                            </>
                          ) : (
                            <div
                              className={`${
                                reg.status === "rejected"
                                  ? "bg-rose-50/80 border-rose-200/70"
                                  : "bg-amber-50/80 border-amber-200/70"
                              } border rounded-[16px] p-3.5 flex items-center justify-between gap-3`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                                    reg.status === "rejected"
                                      ? "bg-rose-500/15 text-rose-700"
                                      : "bg-amber-500/15 text-amber-700"
                                  }`}
                                >
                                  <Clock className="w-4 h-4" aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                  <p className="text-[13px] font-semibold text-on-surface truncate">
                                    {reg.status === "payment_pending"
                                      ? reg.utr_number
                                        ? "UPI Proof Submitted"
                                        : "Payment Required"
                                      : statusLabel}
                                  </p>
                                  <p className="text-[11.5px] text-on-surface-muted truncate">
                                    {attendeeAcademic || reg.student_name}
                                    {reg.ticket_name ? ` · ${reg.ticket_name}` : ""}
                                  </p>
                                </div>
                              </div>
                              {reg.utr_number ? (
                                <span className="font-mono text-[11px] text-amber-800 font-semibold whitespace-nowrap shrink-0">
                                  UTR #{reg.utr_number.slice(-4)}
                                </span>
                              ) : (
                                <Link
                                  href={`/event/${reg.event_slug}`}
                                  className="btn-glass-tint min-h-[36px] px-3 rounded-xl text-[12px] font-semibold inline-flex items-center whitespace-nowrap shrink-0"
                                >
                                  {reg.status === "payment_pending" ? "Pay →" : "View →"}
                                </Link>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Desktop Ticket Card Layout (preserved) */}
                      <div className="hidden md:flex flex-col justify-between h-full">
                        <div className="p-5 flex items-start justify-between gap-4">
                          <div className="flex flex-col gap-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-sm font-label text-label-sm ${
                                  reg.status === "rejected"
                                    ? "bg-status-danger-bg text-status-danger"
                                    : isConfirmed
                                      ? "bg-status-live-bg text-status-live"
                                      : "bg-status-warning-bg text-status-warning"
                                }`}
                              >
                                {statusLabel}
                              </span>
                              {reg.qr_token && (
                                <span className="font-mono text-mono-sm text-on-surface-muted">
                                  {reg.qr_token}
                                </span>
                              )}
                              {reg.utr_number && !reg.qr_token && (
                                <span className="font-mono text-mono-sm text-on-surface-muted">
                                  UTR {reg.utr_number}
                                </span>
                              )}
                            </div>
                            <Link href={`/event/${reg.event_slug}`}>
                              <h2 className="font-headline text-headline-md text-on-surface hover:text-primary transition-colors">
                                {reg.event_title}
                              </h2>
                            </Link>
                            <p className="font-body text-body-sm text-on-surface-secondary tabular-nums">
                              {new Date(reg.event_start_at).toLocaleString("en-IN", {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                                hour: "numeric",
                                minute: "2-digit",
                              })}{" "}
                              — {reg.event_venue || "Campus"}
                            </p>
                            <div className="pt-1 flex flex-wrap gap-3 font-body text-label-sm text-on-surface-muted">
                              <span>{reg.ticket_name || "General Entry"}</span>
                              <span className="capitalize">{reg.attendance_mode} session</span>
                              {reg.student_roll_number && (
                                <span className="font-mono text-on-surface">
                                  {reg.student_roll_number}
                                </span>
                              )}
                            </div>
                          </div>

                          {reg.qr_token && (
                            <div className="p-2 bg-white border border-border-subtle rounded shrink-0">
                              {!isMobile && (
                                <QRCodeSVG
                                  id={`qr-svg-desktop-${reg.id}`}
                                  value={reg.qr_token}
                                  size={88}
                                  level="M"
                                />
                              )}
                            </div>
                          )}
                        </div>

                        <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                          <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                            {reg.community_name} ·{" "}
                            {amountNum > 0 ? `₹${amountNum}` : "Free entry"}
                          </span>
                          {reg.qr_token ? (
                            <button
                              type="button"
                              disabled={downloadingId === reg.id}
                              onClick={() =>
                                void handleDownloadPass(reg, `qr-svg-desktop-${reg.id}`)
                              }
                              className="inline-flex items-center gap-1.5 font-label text-label-md text-primary hover:underline transition-all duration-150 active:scale-[0.98] disabled:opacity-60"
                            >
                              <Download className="w-4 h-4" aria-hidden="true" />
                              <span>{downloadingId === reg.id ? "Downloading..." : "Download Pass"}</span>
                            </button>
                          ) : reg.status === "payment_pending" ? (
                            <Link
                              href={`/event/${reg.event_slug}`}
                              className="font-label text-label-md text-primary hover:underline"
                            >
                              {reg.utr_number ? "Awaiting verification" : "Pay via UPI →"}
                            </Link>
                          ) : (
                            <Link
                              href={`/event/${reg.event_slug}`}
                              className="font-label text-label-md text-on-surface-secondary hover:text-primary"
                            >
                              View Event
                            </Link>
                          )}
                        </footer>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
