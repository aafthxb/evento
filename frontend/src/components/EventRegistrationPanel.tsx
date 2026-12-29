"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  Award,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Ticket,
  UploadCloud,
  X,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { useBottomSheet } from "@/hooks/useBottomSheet";
import {
  ApiError,
  certificatesApi,
  getAccessToken,
  registrationsApi,
  type EventDetail,
  type EventTicket,
  type StudentRegistration,
} from "@/lib/api";
import { fileToDataUrl, prepareImageForUpload } from "@/lib/imageCompression";
import { saveOfflineTickets } from "@/lib/offline-qr";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  GENERAL_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";

interface EventRegistrationPanelProps {
  event: EventDetail;
  isClosed: boolean;
}

const CONFIRM_TOAST_DISMISS_MS = 3500;
const CONFIRM_TOAST_EXIT_MS = 220;

export function EventRegistrationPanel({ event, isClosed }: EventRegistrationPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const confirmToastSeqRef = useRef(0);
  const confirmHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { user, authLoading } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [myRegs, setMyRegs] = useState<StudentRegistration[]>([]);
  const [selectedTierIds, setSelectedTierIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmToast, setConfirmToast] = useState<{ id: number; message: string } | null>(null);
  const [confirmToastVisible, setConfirmToastVisible] = useState(false);

  const clearConfirmToastTimers = useCallback(() => {
    if (confirmHideTimerRef.current) {
      clearTimeout(confirmHideTimerRef.current);
      confirmHideTimerRef.current = null;
    }
    if (confirmClearTimerRef.current) {
      clearTimeout(confirmClearTimerRef.current);
      confirmClearTimerRef.current = null;
    }
  }, []);

  const dismissConfirmToast = useCallback(() => {
    clearConfirmToastTimers();
    setConfirmToastVisible(false);
    confirmClearTimerRef.current = setTimeout(() => {
      setConfirmToast(null);
      confirmClearTimerRef.current = null;
    }, CONFIRM_TOAST_EXIT_MS);
  }, [clearConfirmToastTimers]);

  const showConfirmToast = useCallback(
    (message: string) => {
      clearConfirmToastTimers();
      confirmToastSeqRef.current += 1;
      setConfirmToast({ id: confirmToastSeqRef.current, message });
      setConfirmToastVisible(true);

      confirmHideTimerRef.current = setTimeout(() => {
        setConfirmToastVisible(false);
        confirmHideTimerRef.current = null;
      }, CONFIRM_TOAST_DISMISS_MS);

      confirmClearTimerRef.current = setTimeout(() => {
        setConfirmToast(null);
        confirmClearTimerRef.current = null;
      }, CONFIRM_TOAST_DISMISS_MS + CONFIRM_TOAST_EXIT_MS);
    },
    [clearConfirmToastTimers]
  );

  useEffect(() => {
    setMounted(true);
    return () => {
      clearConfirmToastTimers();
    };
  }, [clearConfirmToastTimers]);

  // Slide-over Multi-UPI payment drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [renderedPending, setRenderedPending] = useState<StudentRegistration | null>(null);
  const [utrNumber, setUtrNumber] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);

  const tickets: EventTicket[] = useMemo(() => event.tickets || [], [event.tickets]);

  const loadState = async (force = false) => {
    if (authLoading) return;
    if (!user || !getAccessToken()) {
      setMyRegs([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const all = await registrationsApi.myTickets(undefined, force ? { force: true } : undefined);
      setMyRegs(all.filter((r) => r.event_id === event.id));
      void saveOfflineTickets(all).catch(() => undefined);
    } catch {
      setMyRegs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadState();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, authLoading, user]);

  const pendingPaymentRegs = myRegs.filter((r) => r.status === "payment_pending");
  const primaryPending = pendingPaymentRegs[0] || null;
  const totalPendingAmount = pendingPaymentRegs.reduce((sum, r) => sum + Number(r.amount || 0), 0);

  const isPaymentSheetOpen = Boolean(drawerOpen && primaryPending && event.is_paid);
  const paymentSheet = useBottomSheet<HTMLElement>({
    open: isPaymentSheetOpen,
    onClose: () => setDrawerOpen(false),
    suspendClose: submitting,
    onAfterClose: () => setRenderedPending(null),
  });

  useEffect(() => {
    if (drawerOpen && primaryPending && event.is_paid) {
      setRenderedPending(primaryPending);
    }
  }, [drawerOpen, primaryPending, event.is_paid]);

  const displayPending = primaryPending ?? renderedPending;

  const registeredTierIds = new Set(myRegs.map((r) => r.ticket_id).filter(Boolean) as string[]);
  const hasFlatRegistration = !event.has_multiple_tickets && myRegs.length > 0;

  const selectedTotal = useMemo(() => {
    if (!event.is_paid) return 0;
    if (!event.has_multiple_tickets) return Number(event.registration_fee || 0);
    return tickets
      .filter((t) => selectedTierIds.includes(t.id))
      .reduce((sum, t) => sum + Number(t.price || 0), 0);
  }, [event.is_paid, event.has_multiple_tickets, event.registration_fee, tickets, selectedTierIds]);

  const toggleTier = (id: string) => {
    setSelectedTierIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleRegister = async () => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const created = await registrationsApi.register(event.id, {
        ticket_ids: event.has_multiple_tickets ? selectedTierIds : [],
      });
      setSelectedTierIds([]);
      await loadState(true);
      if (created.some((r) => r.status === "payment_pending")) {
        setDrawerOpen(true);
        setNotice("Slot reserved! Complete your UPI payment in the drawer to unlock QR passes.");
      } else if (created.some((r) => r.status === "waitlisted")) {
        setNotice("Added to waitlist. Payment / QR pass unlocks once approved by the organizer.");
      } else {
        showConfirmToast("Confirmed! Your QR pass is ready in My Tickets.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not complete registration.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleScreenshotChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const prepared = await prepareImageForUpload(file, {
      kind: "general",
      maxDimension: 1280,
      alwaysCompress: true,
      preferredMimeTypes: ["image/jpeg"],
    });
    if ("error" in prepared) {
      setReceiptFile(null);
      setReceiptPreview(null);
      setError(prepared.error);
      return;
    }
    setReceiptFile(prepared.file);
    try {
      const preview = await fileToDataUrl(prepared.file);
      setReceiptPreview(preview);
    } catch {
      setReceiptPreview(null);
    }
  };

  const handleSubmitPayment = async () => {
    const cleanUtr = utrNumber.trim();
    if (!/^\d{12}$/.test(cleanUtr)) {
      setError("UTR / Reference Number must be exactly 12 digits.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      let screenshotUrl: string | null = primaryPending?.payment_screenshot_url || null;
      if (receiptFile) {
        const uploaded = await registrationsApi.uploadScreenshot(event.id, receiptFile);
        screenshotUrl = uploaded.url;
      }
      await registrationsApi.submitPayment(event.id, {
        registration_ids: pendingPaymentRegs.map((r) => r.id),
        utr_number: cleanUtr,
        payment_screenshot_url: screenshotUrl,
      });
      setDrawerOpen(false);
      setUtrNumber("");
      setReceiptFile(null);
      await loadState(true);
      setNotice("Payment proof submitted! Organizer verification will issue your QR pass.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to submit payment proof.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyUpi = (upiId: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(upiId).catch(() => undefined);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 1800);
    }
  };

  const upiDeepLink = useMemo(() => {
    if (!displayPending?.assigned_upi_vpa || totalPendingAmount <= 0) return null;
    const pa = encodeURIComponent(displayPending.assigned_upi_vpa);
    const pn = encodeURIComponent(displayPending.assigned_upi_label || "Organizer");
    const tn = encodeURIComponent(`${event.slug} registration`);
    return `upi://pay?pa=${pa}&pn=${pn}&am=${totalPendingAmount.toFixed(2)}&cu=INR&tn=${tn}`;
  }, [displayPending, totalPendingAmount, event.slug]);

  return (
    <>
      <div className="border-t border-border-footer pt-4 flex flex-col gap-3">
        {/* Progressive disclosure: fee & tiers ONLY shown when is_paid is ON */}
        {event.is_paid && (
          <div className="flex items-center justify-between text-body-sm">
            <span className="text-on-surface-muted">Entry fee</span>
            <span className="font-semibold text-on-surface tabular-nums">
              {event.has_multiple_tickets
                ? selectedTotal > 0
                  ? `₹${selectedTotal} selected`
                  : "Select competition"
                : `₹${Number(event.registration_fee || 0)}`}
            </span>
          </div>
        )}

        {event.is_paid && event.has_multiple_tickets && tickets.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-on-surface">
              Competitions / Ticket Tiers
            </span>
            {tickets.map((ticket) => {
              const already = registeredTierIds.has(ticket.id);
              const soldOut = ticket.seats_remaining !== null && ticket.seats_remaining <= 0;
              const checked = selectedTierIds.includes(ticket.id);
              const priceNum = Number(ticket.price || 0);
              return (
                <label
                  key={ticket.id}
                  className={`p-2.5 rounded border flex items-start gap-2.5 cursor-pointer transition-colors ${
                    checked
                      ? "bg-primary-container/60 border-primary"
                      : "bg-surface/70 border-border-subtle hover:border-border-strong"
                  } ${already || soldOut ? "opacity-60 cursor-not-allowed" : ""}`}
                >
                  <input
                    type="checkbox"
                    disabled={already || soldOut || isClosed || event.timeline_bucket === "past"}
                    checked={checked}
                    onChange={() => toggleTier(ticket.id)}
                    className="mt-0.5 rounded border-border-strong text-primary focus:ring-primary"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label text-label-sm text-on-surface truncate">
                        {ticket.name}
                      </span>
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${
                          priceNum === 0 ? "text-status-live" : "text-on-surface"
                        }`}
                      >
                        {priceNum === 0 ? "Free" : `₹${priceNum}`}
                      </span>
                    </div>
                    <div className="font-body text-[11px] text-on-surface-muted flex flex-wrap gap-2 mt-0.5">
                      <span>{ticket.team_size > 1 ? `Team of ${ticket.team_size}` : "Solo"}</span>
                      {ticket.seats_remaining !== null && (
                        <span>
                          {soldOut ? "Sold out" : `${ticket.seats_remaining} left`}
                        </span>
                      )}
                      {already && <span className="text-primary font-medium">Registered</span>}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        )}

        {event.enable_waitlist && (
          <p className="font-body text-label-sm text-status-warning flex items-start gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Waitlist approval required before{" "}
              {event.is_paid ? "UPI payment or " : ""}QR pass issuance.
            </span>
          </p>
        )}

        {error && (
          <div
            role="alert"
            className="px-3 py-2 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-label-sm"
          >
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="px-3 py-2 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-label-sm flex items-start gap-1.5"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {/* Current User Profile Snapshot */}
        {user && (
          <div className="rounded bg-surface/60 border border-border-footer px-3 py-2 text-[12px] flex flex-col gap-0.5">
            <div className="flex justify-between gap-2">
              <span className="text-on-surface-muted">Student</span>
              <span className="font-medium text-on-surface truncate">{user.full_name}</span>
            </div>
            {user.academic_label && (
              <div className="flex justify-between gap-2">
                <span className="text-on-surface-muted">Cohort</span>
                <span className="text-on-surface-secondary truncate">{user.academic_label}</span>
              </div>
            )}
          </div>
        )}

        {/* Existing pending payment trigger */}
        {primaryPending && (
          <button
            type="button"
            onClick={() => {
              setUtrNumber(primaryPending.utr_number || "");
              setDrawerOpen(true);
            }}
            className="w-full min-h-[44px] px-4 py-2 rounded bg-status-warning-bg border border-status-warning/30 text-status-warning font-label text-label-md hover:opacity-90 transition-opacity"
          >
            {primaryPending.utr_number
              ? `Payment Submitted (UTR ${primaryPending.utr_number})`
              : `Complete UPI Payment · ₹${totalPendingAmount} →`}
          </button>
        )}

        {/* Primary Action */}
        {loading ? (
          <div className="h-11 rounded bg-surface-subtle animate-pulse" />
        ) : !user ? (
          <Link
            href="/register?mode=login"
            className={`w-full min-h-[44px] inline-flex items-center justify-center rounded font-label text-label-lg transition-colors ${
              isClosed || event.timeline_bucket === "past"
                ? "bg-surface-subtle text-on-surface-muted pointer-events-none"
                : "bg-primary text-on-primary hover:bg-primary-hover"
            }`}
          >
            {event.timeline_bucket === "past"
              ? "Event Ended"
              : isClosed
                ? "Registration Closed"
                : "Sign In to Register →"}
          </Link>
        ) : hasFlatRegistration ? (
          <Link
            href="/tickets"
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded glass-input text-primary hover:border-primary font-label text-label-md"
          >
            <Ticket className="w-4 h-4" aria-hidden="true" />
            <span className="capitalize">
              {myRegs[0].status.replace("_", " ")} · View in My Tickets
            </span>
          </Link>
        ) : (
          <button
            type="button"
            disabled={
              submitting ||
              isClosed ||
              event.timeline_bucket === "past" ||
              (event.has_multiple_tickets && selectedTierIds.length === 0)
            }
            onClick={handleRegister}
            className="w-full min-h-[44px] px-4 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors"
          >
            {event.timeline_bucket === "past"
              ? "Event Ended"
              : isClosed
                ? "Registration Closed"
                : submitting
                  ? "Processing..."
                  : event.enable_waitlist
                    ? "Join Waitlist →"
                    : event.is_paid && selectedTotal > 0
                      ? `Proceed to UPI Payment · ₹${selectedTotal} →`
                      : "Register Free →"}
          </button>
        )}

        {myRegs.length > 0 && !hasFlatRegistration && (
          <Link
            href="/tickets"
            className="text-center font-label text-label-sm text-primary hover:underline"
          >
            View {myRegs.length} registration(s) in My Tickets →
          </Link>
        )}

        {/* Phase 5: Certificate Download / Partial Lock Notice */}
        {myRegs.some(
          (r) =>
            r.status === "attended" &&
            (event.attendance_mode !== "dual" ||
              (r.morning_scanned_at && r.afternoon_scanned_at))
        ) && (
          <button
            type="button"
            onClick={() => {
              const eligible = myRegs.find((r) => r.status === "attended");
              if (eligible) {
                certificatesApi
                  .downloadPdf(eligible.id, `certificate-${event.slug}.pdf`)
                  .catch((err) =>
                    setError(err instanceof ApiError ? err.message : "Download failed.")
                  );
              }
            }}
            className="w-full min-h-[42px] px-4 py-2 rounded bg-status-live-bg border border-status-live/30 text-status-live font-label text-label-md inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
          >
            <Award className="w-4 h-4" aria-hidden="true" />
            <span>Download Certificate PDF</span>
          </button>
        )}

        {event.attendance_mode === "dual" &&
          myRegs.some((r) => r.status === "partial") && (
            <p className="px-3 py-2 rounded bg-status-warning-bg border border-status-warning/20 text-status-warning font-body text-label-sm">
              Partial attendance recorded (1 of 2 scans). Both Morning and Afternoon scans are required to unlock your certificate.
            </p>
          )}
      </div>

      {/* Floating Registration Confirmation Toast */}
      {mounted && confirmToast
        ? createPortal(
            <div
              aria-live="polite"
              aria-atomic="true"
              className="fixed bottom-[88px] md:bottom-6 left-1/2 -translate-x-1/2 z-[100] w-[min(92vw,440px)] pointer-events-none"
            >
              <div
                key={confirmToast.id}
                role="status"
                className={`pointer-events-auto rounded-lg px-4 py-3 border backdrop-blur-md shadow-lg bg-emerald-50/95 border-emerald-400/80 text-emerald-900 shadow-emerald-500/15 flex items-start gap-3 transition-all duration-200 ease-out ${
                  confirmToastVisible
                    ? "opacity-100 translate-y-0 scale-100"
                    : "opacity-0 translate-y-2 scale-[0.98]"
                }`}
              >
                <CheckCircle2
                  className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <p className="font-body text-body-sm font-medium text-emerald-900">
                    {confirmToast.message}
                  </p>
                  <div className="flex items-center gap-3">
                    <Link
                      href="/tickets"
                      onClick={dismissConfirmToast}
                      className="inline-flex items-center gap-1.5 font-label text-label-sm font-semibold text-emerald-700 hover:text-emerald-900 underline underline-offset-2 transition-colors"
                    >
                      <Ticket className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>My Tickets</span>
                    </Link>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={dismissConfirmToast}
                  aria-label="Dismiss confirmation"
                  className="p-1 -m-1 rounded text-emerald-700/80 hover:text-emerald-900 hover:bg-emerald-100/80 transition-colors shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>,
            document.body
          )
        : null}

      {/* Slide-Over Multi-UPI Round-Robin Payment Drawer (bottom sheet on mobile) */}
      {paymentSheet.shouldRender &&
        displayPending &&
        createPortal(
          <div
            className={`fixed inset-0 z-[100] flex items-end md:items-stretch md:justify-end overflow-hidden overscroll-contain ${
              paymentSheet.isClosing || !isPaymentSheetOpen ? "pointer-events-none" : ""
            }`}
          >
            <div
              ref={paymentSheet.backdropRef}
              aria-hidden="true"
              onClick={paymentSheet.handleBackdropClick}
              className={`absolute inset-0 bg-[#0F172A]/40 md:bg-on-surface/30 md:backdrop-blur-sm overscroll-contain touch-none will-change-[opacity] transition-opacity duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                paymentSheet.isShown ? "opacity-100" : "opacity-0"
              }`}
            />
            <aside
              ref={paymentSheet.panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="UPI Payment Drawer"
              tabIndex={-1}
              onTransitionEnd={paymentSheet.handlePanelTransitionEnd}
              className={`relative w-full max-h-[min(85dvh,calc(100dvh-env(safe-area-inset-top)-4rem))] rounded-t-2xl border-t border-white/60 pb-[env(safe-area-inset-bottom)] md:pb-0 md:max-w-[390px] md:h-full md:max-h-none md:rounded-none md:border-t-0 md:border-l md:border-border-subtle bg-white/[0.98] md:glass-sidebar md:backdrop-blur-2xl flex flex-col overflow-hidden outline-none focus:outline-none shadow-2xl transform-gpu [backface-visibility:hidden] [contain:layout_style] will-change-transform transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                paymentSheet.isShown
                  ? "translate-y-0 md:translate-x-0"
                  : "translate-y-full md:translate-y-0 md:translate-x-full"
              }`}
            >
              {/* Mobile sheet handle */}
              <div
                ref={paymentSheet.dragHandleRef}
                className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 touch-none"
              >
                <span className="h-1 w-10 rounded-full bg-on-surface-muted/30" aria-hidden="true" />
              </div>

              {/* Sticky Header */}
              <div
                ref={paymentSheet.dragHeaderRef}
                className="shrink-0 px-5 pt-3 pb-3.5 md:pt-5 md:pb-4 border-b border-border-footer flex items-start justify-between gap-2 touch-none md:touch-auto"
              >
                <div className="min-w-0">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    Complete Payment · ₹{totalPendingAmount}
                  </h2>
                  <p className="font-body text-body-sm text-on-surface-muted">
                    {pendingPaymentRegs.map((r) => r.ticket_name || event.title).join(", ")}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close payment drawer"
                  onClick={() => setDrawerOpen(false)}
                  className="w-8 h-8 rounded glass-input inline-flex items-center justify-center text-on-surface-secondary shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div
                ref={paymentSheet.scrollBodyRef}
                className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y p-5 flex flex-col gap-4"
              >
                {/* Assigned UPI Pool QR */}
                <div className="rounded-md bg-surface/70 border border-border-subtle p-4 flex flex-col items-center gap-3">
                  <span className="font-label text-label-sm text-primary text-center">
                    {displayPending.assigned_upi_label || "Assigned UPI"}
                    {displayPending.assigned_upi_daily_limit
                      ? ` (${displayPending.assigned_upi_today_count ?? 0}/${displayPending.assigned_upi_daily_limit} cap today)`
                      : ""}
                  </span>

                  {upiDeepLink && (
                    <div className="p-2.5 bg-white border border-border-subtle rounded">
                      <QRCodeSVG value={upiDeepLink} size={148} level="M" />
                    </div>
                  )}

                  {displayPending.assigned_upi_vpa && (
                    <div className="w-full flex items-center justify-between gap-2 glass-input rounded px-3 py-2">
                      <span className="font-mono text-mono-sm text-on-surface truncate">
                        {displayPending.assigned_upi_vpa}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyUpi(displayPending.assigned_upi_vpa || "")}
                        className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{copiedUpi ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  )}

                  {upiDeepLink && (
                    <a
                      href={upiDeepLink}
                      className="w-full min-h-[40px] px-3 py-2 rounded border border-primary bg-primary-container text-primary hover:bg-primary hover:text-on-primary text-center font-label text-label-md inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <span>Open in UPI App</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>

                {/* 12-Digit UTR Input */}
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="drawer-utr-input" className="font-label text-label-md text-on-surface">
                    12-Digit UTR / Reference No.
                  </label>
                  <input
                    id="drawer-utr-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={12}
                    value={utrNumber}
                    onChange={(e) => setUtrNumber(e.target.value.replace(/\D/g, "").slice(0, 12))}
                    placeholder="Enter 12-digit UTR number"
                    className="w-full h-10 px-3 rounded glass-input font-mono text-mono-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>

                {/* Compressed Payment Screenshot Upload */}
                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-on-surface">
                    Payment Screenshot
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={IMAGE_UPLOAD_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      handleScreenshotChange(file);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="border border-dashed border-border-strong rounded-md p-4 bg-surface/60 hover:border-primary transition-colors flex flex-col items-center text-center gap-1.5"
                  >
                    {receiptPreview || displayPending.payment_screenshot_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={receiptPreview || displayPending.payment_screenshot_url || ""}
                        alt="Payment screenshot preview"
                        className="max-h-36 rounded border border-border-subtle object-contain"
                      />
                    ) : (
                      <UploadCloud className="w-5 h-5 text-primary" aria-hidden="true" />
                    )}
                    <span className="font-label text-label-sm text-on-surface">
                      {receiptFile
                        ? `${receiptFile.name} (${Math.round(receiptFile.size / 1024)} KB compressed)`
                        : "Upload receipt screenshot"}
                    </span>
                    <span className="font-body text-[11px] text-on-surface-muted">
                      {ALLOWED_IMAGE_FORMAT_LABEL} · max {GENERAL_IMAGE_MAX_LABEL} (auto-compressed)
                    </span>
                  </button>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="shrink-0 p-5 border-t border-border-subtle bg-surface/70">
                <button
                  type="button"
                  disabled={submitting || utrNumber.length !== 12}
                  onClick={handleSubmitPayment}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors"
                >
                  {submitting ? "Submitting..." : "Submit Payment Proof"}
                </button>
              </div>
            </aside>
          </div>,
          document.body
        )}
    </>
  );
}
