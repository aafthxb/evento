"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, FileCheck2, Search, X, XCircle } from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  registrationsApi,
  ticketsApi,
  type EventTicket,
  type PaymentQueueResponse,
  type StudentRegistration,
} from "@/lib/api";
import { safeExternalUrl } from "@/lib/htmlSanitize";

const STATUS_BADGE: Record<string, string> = {
  registered: "bg-status-live-bg text-status-live",
  attended: "bg-status-live-bg text-status-live",
  partial: "bg-primary-container text-primary",
  payment_pending: "bg-status-warning-bg text-status-warning",
  waitlisted: "bg-status-warning-bg text-status-warning",
  rejected: "bg-status-danger-bg text-status-danger",
};

interface PaymentsWaitlistPanelProps {
  eventId: string;
  readOnly?: boolean;
}

export function PaymentsWaitlistPanel({
  eventId,
  readOnly = false,
}: PaymentsWaitlistPanelProps) {
  const toast = useToast();
  const [queue, setQueue] = useState<PaymentQueueResponse | null>(null);
  const [tiers, setTiers] = useState<EventTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedReg, setSelectedReg] = useState<StudentRegistration | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    ticketsApi
      .list(eventId, true)
      .then((tierRes) => {
        if (active) setTiers(tierRes);
      })
      .catch(() => {
        if (active) setTiers([]);
      });
    return () => {
      active = false;
    };
  }, [eventId]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const queueRes = await registrationsApi.verificationQueue(eventId, {
        ticketId: selectedTicketId || undefined,
        status: statusFilter || undefined,
        search: debouncedSearch || undefined,
      });
      setQueue(queueRes);
      setSelectedReg((prev) => {
        if (prev) {
          const updated = queueRes.registrations.find((r) => r.id === prev.id);
          if (updated) return updated;
        }
        return queueRes.registrations[0] || null;
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load Payments & Waitlist queue."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, selectedTicketId, statusFilter, debouncedSearch]);

  const handleReview = async (
    reg: StudentRegistration,
    action: "approve_waitlist" | "reject_waitlist" | "verify_payment" | "reject_payment"
  ) => {
    setActing(true);
    setError(null);
    try {
      const note =
        action.startsWith("reject")
          ? window.prompt("Optional rejection reason:") || ""
          : "";
      await registrationsApi.review(eventId, reg.id, action, note);
      toast.success(`Updated ${reg.student_name} (${action.replace("_", " ")}).`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update registration.");
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Per-UPI Subtotals + Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-md p-4 flex flex-col gap-1">
          <span className="font-label text-label-sm text-status-live">Verified Revenue</span>
          <span className="font-headline text-headline-md text-on-surface tabular-nums">
            ₹{Number(queue?.verified_total || 0)}
          </span>
          <span className="font-body text-label-sm text-on-surface-muted tabular-nums">
            {queue?.verified_count || 0} confirmed pass(es)
          </span>
        </div>
        <div className="glass-panel rounded-md p-4 flex flex-col gap-1">
          <span className="font-label text-label-sm text-status-warning">Pending Review</span>
          <span className="font-headline text-headline-md text-on-surface tabular-nums">
            ₹{Number(queue?.pending_total || 0)}
          </span>
          <span className="font-body text-label-sm text-on-surface-muted tabular-nums">
            {queue?.payment_pending_count || 0} payment(s) · {queue?.waitlisted_count || 0} waitlisted
          </span>
        </div>
        {queue?.upi_subtotals.map((upi) => (
          <div key={upi.upi_account_id} className="glass-panel rounded-md p-4 flex flex-col gap-1">
            <span className="font-mono text-[11px] text-on-surface-muted truncate">
              {upi.upi_id}
            </span>
            <span className="font-headline text-headline-md text-on-surface tabular-nums">
              ₹{Number(upi.verified_amount || 0)}
            </span>
            <span className="font-body text-label-sm text-on-surface-secondary tabular-nums">
              {upi.verified_count} verified · {upi.today_count}/{upi.daily_limit} cap today
            </span>
          </div>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
        >
          <span className="min-w-0">{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Table + Right-Side Review Drawer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 glass-panel rounded-md overflow-hidden">
          <div className="p-3 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="w-3.5 h-3.5 text-on-surface-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Name, Roll Number, or UTR..."
                className="w-full h-9 pl-8 pr-3 rounded glass-input font-body text-body-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {tiers.length > 0 && (
                <select
                  value={selectedTicketId}
                  onChange={(e) => setSelectedTicketId(e.target.value)}
                  aria-label="Filter by competition tier"
                  className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary"
                >
                  <option value="">All tiers</option>
                  {tiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary"
              >
                <option value="">All statuses</option>
                <option value="waitlisted">Waitlisted</option>
                <option value="payment_pending">Payment Pending</option>
                <option value="registered">Verified</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div className="overflow-x-auto" aria-busy="true" aria-label="Loading payment queue">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-3">Tier</th>
                    <th className="py-2.5 px-3">UTR</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer">
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <tr key={idx}>
                      <td className="py-3 px-4">
                        <div className="flex flex-col gap-1.5">
                          <Skeleton className="h-4 w-32" />
                          <Skeleton className="h-3 w-40" />
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <Skeleton className="h-4 w-20" />
                      </td>
                      <td className="py-3 px-3">
                        <Skeleton className="h-4 w-24" />
                      </td>
                      <td className="py-3 px-3">
                        <Skeleton className="h-5 w-20 rounded-sm" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : !queue || queue.registrations.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No registrations match these filters yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-3">Tier</th>
                    <th className="py-2.5 px-3">UTR</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {queue.registrations.map((reg) => {
                    const active = selectedReg?.id === reg.id;
                    return (
                      <tr
                        key={reg.id}
                        onClick={() => setSelectedReg(reg)}
                        className={`cursor-pointer transition-colors ${
                          active ? "bg-primary-container/50" : "hover:bg-surface-subtle/30"
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-on-surface">{reg.student_name}</div>
                          <div className="font-mono text-[11px] text-on-surface-muted">
                            {reg.student_roll_number || reg.student_email}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-on-surface-secondary">
                          {reg.ticket_name || "General Pass"}
                        </td>
                        <td className="py-3 px-3 font-mono text-mono-sm text-on-surface-secondary">
                          {reg.utr_number || "—"}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize whitespace-nowrap ${
                              STATUS_BADGE[reg.status] || "bg-surface-subtle text-on-surface-secondary"
                            }`}
                          >
                            {reg.status.replace("_", " ")}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right-Side Screenshot & UTR Review Drawer */}
        <aside className="lg:col-span-4 glass-panel rounded-md p-4 flex flex-col gap-3.5">
          {selectedReg ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-border-footer pb-2.5">
                <div className="min-w-0">
                  <h2 className="font-headline text-headline-sm text-on-surface truncate">
                    {selectedReg.student_name}
                  </h2>
                  <span className="font-body text-label-sm text-on-surface-muted block truncate">
                    {selectedReg.student_academic_label || selectedReg.student_email}
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize shrink-0 ${
                    STATUS_BADGE[selectedReg.status] || "bg-surface-subtle text-on-surface-secondary"
                  }`}
                >
                  {selectedReg.status.replace("_", " ")}
                </span>
              </div>

              <div className="rounded bg-surface/60 border border-border-footer p-3 flex flex-col gap-1.5 font-body text-body-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-muted">Tier</span>
                  <span className="text-on-surface font-medium">
                    {selectedReg.ticket_name || "General"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-muted">Amount</span>
                  <span className="font-semibold tabular-nums">
                    ₹{Number(selectedReg.amount || 0)}
                  </span>
                </div>
                {selectedReg.assigned_upi_vpa && (
                  <div className="flex justify-between gap-2">
                    <span className="text-on-surface-muted">UPI Pool</span>
                    <span className="font-mono text-mono-sm truncate">
                      {selectedReg.assigned_upi_vpa}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-on-surface-muted">UTR Ref</span>
                  <span className="font-mono text-mono-sm">{selectedReg.utr_number || "—"}</span>
                </div>
                {selectedReg.qr_token && (
                  <div className="flex justify-between gap-2">
                    <span className="text-on-surface-muted">Pass ID</span>
                    <span className="font-mono text-mono-sm text-primary">
                      {selectedReg.qr_token}
                    </span>
                  </div>
                )}
              </div>

              {(() => {
                const safeScreenshotUrl = safeExternalUrl(selectedReg.payment_screenshot_url, {
                  allowRelative: true,
                });
                return safeScreenshotUrl ? (
                  <div className="border border-border-subtle rounded bg-surface/60 p-2 flex flex-col gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={safeScreenshotUrl}
                      alt={`Payment receipt for ${selectedReg.student_name}`}
                      className="w-full max-h-60 object-contain rounded"
                    />
                    <a
                      href={safeScreenshotUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-center font-label text-label-sm text-primary hover:underline"
                    >
                      Open full screenshot ↗
                    </a>
                  </div>
                ) : (
                  <div className="border border-dashed border-border-subtle rounded bg-surface/50 p-4 flex flex-col items-center gap-1 text-center text-on-surface-muted">
                    <FileCheck2 className="w-5 h-5 text-primary" aria-hidden="true" />
                    <span className="font-label text-label-sm">No screenshot attached</span>
                  </div>
                );
              })()}

              {!readOnly && selectedReg.status === "waitlisted" && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => handleReview(selectedReg, "reject_waitlist")}
                    className="btn-glass-danger min-h-[40px] md:min-h-[36px] inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => handleReview(selectedReg, "approve_waitlist")}
                    className="btn-glass-primary min-h-[40px] md:min-h-[36px] inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Approve</span>
                  </button>
                </div>
              )}

              {!readOnly && selectedReg.status === "payment_pending" && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => handleReview(selectedReg, "reject_payment")}
                    className="btn-glass-danger min-h-[40px] md:min-h-[36px] inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reject UTR</span>
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => handleReview(selectedReg, "verify_payment")}
                    className="btn-glass-primary min-h-[40px] md:min-h-[36px] inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl md:rounded font-label text-[12.5px] md:text-label-sm font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Verify &amp; Issue</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="font-body text-body-sm text-on-surface-muted text-center py-6">
              Select a registration row to preview payment proof and approve or verify.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
