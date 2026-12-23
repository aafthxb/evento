"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { Download, Ticket } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  getAccessToken,
  registrationsApi,
  type StudentRegistration,
} from "@/lib/api";
import {
  loadOfflineTickets,
  saveOfflineTickets,
} from "@/lib/offline-qr";

type WalletTab = "confirmed" | "pending" | "past";

export default function TicketsPage() {
  const [tab, setTab] = useState<WalletTab>("confirmed");
  const [tickets, setTickets] = useState<StudentRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    let active = true;

    // Load cached passes immediately from IndexedDB / localStorage for offline resilience
    loadOfflineTickets().then((cached) => {
      if (active && cached.length > 0) {
        setTickets(cached);
        setLoading(false);
      }
    });

    if (!getAccessToken()) {
      setSignedOut(true);
      setLoading(false);
      return;
    }

    registrationsApi
      .myTickets()
      .then((rows) => {
        if (!active) return;
        setTickets(rows);
        saveOfflineTickets(rows).catch(() => undefined);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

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

  const handleDownloadPass = (reg: StudentRegistration) => {
    const svgEl = document.getElementById(`qr-svg-${reg.id}`);
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 560;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#F8FBFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#0F172A";
        ctx.font = "bold 20px sans-serif";
        ctx.fillText(reg.event_title.slice(0, 32), 28, 46);
        ctx.font = "14px sans-serif";
        ctx.fillStyle = "#475569";
        ctx.fillText(reg.ticket_name || "General Entry Pass", 28, 74);
        ctx.fillText(reg.student_name, 28, 98);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(90, 128, 300, 300);
        ctx.drawImage(img, 108, 146, 264, 264);
        ctx.fillStyle = "#1D4ED8";
        ctx.font = "bold 16px monospace";
        ctx.fillText(reg.qr_token || "", 115, 474);
        const link = document.createElement("a");
        link.download = `${reg.event_slug}-pass.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">My Tickets</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Confirmed QR passes, pending UPI verifications, waitlist status, and past attendance.
          </p>
        </header>

        {signedOut ? (
          <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
            <span className="w-12 h-12 rounded-md bg-primary-container text-primary flex items-center justify-center">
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
              className="mt-1 inline-flex items-center min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              Sign In
            </Link>
          </section>
        ) : (
          <>
            {/* Status Tabs */}
            <div
              role="tablist"
              aria-label="Ticket status"
              className="inline-flex self-start items-center p-1 rounded glass-subtle border border-border-subtle gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "confirmed"}
                onClick={() => setTab("confirmed")}
                className={`px-3 py-1.5 rounded-sm font-label text-label-md transition-all duration-150 ease-out ${
                  tab === "confirmed"
                    ? "bg-surface text-on-surface font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-on-surface-secondary hover:text-on-surface"
                }`}
              >
                Confirmed ({confirmed.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "pending"}
                onClick={() => setTab("pending")}
                className={`px-3 py-1.5 rounded-sm font-label text-label-md transition-all duration-150 ease-out ${
                  tab === "pending"
                    ? "bg-surface text-on-surface font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-on-surface-secondary hover:text-on-surface"
                }`}
              >
                Pending / Waitlist ({pending.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "past"}
                onClick={() => setTab("past")}
                className={`px-3 py-1.5 rounded-sm font-label text-label-md transition-all duration-150 ease-out ${
                  tab === "past"
                    ? "bg-surface text-on-surface font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "text-on-surface-secondary hover:text-on-surface"
                }`}
              >
                Past ({past.length})
              </button>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" aria-busy="true" aria-label="Loading tickets">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <article
                    key={idx}
                    className="glass-panel rounded-md overflow-hidden flex flex-col justify-between"
                  >
                    <div className="p-5 flex items-start justify-between gap-4">
                      <div className="flex flex-col gap-2.5 flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-5 w-20 rounded-sm" />
                          <Skeleton className="h-4 w-24" />
                        </div>
                        <Skeleton className="h-6 w-56 max-w-full" />
                        <Skeleton className="h-4 w-64 max-w-full" />
                        <div className="flex items-center gap-3 pt-1">
                          <Skeleton className="h-3.5 w-24" />
                          <Skeleton className="h-3.5 w-20" />
                        </div>
                      </div>
                      <Skeleton className="w-[104px] h-[104px] rounded shrink-0" />
                    </div>
                    <div className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                      <Skeleton className="h-4 w-36" />
                      <Skeleton className="h-4 w-28" />
                    </div>
                  </article>
                ))}
              </div>
            ) : activeList.length === 0 ? (
              <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
                <Ticket className="w-8 h-8 text-primary" aria-hidden="true" />
                <h2 className="font-headline text-headline-md text-on-surface">
                  No {tab} tickets yet
                </h2>
                <Link
                  href="/"
                  className="inline-flex items-center min-h-[42px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
                >
                  Explore Events
                </Link>
              </section>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {activeList.map((reg, idx) => {
                  const isConfirmed = Boolean(reg.qr_token);
                  return (
                    <article
                      key={reg.id}
                      style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
                      className="glass-panel rounded-md overflow-hidden flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary/40 animate-fade-in-up"
                    >
                      <div className="p-5 flex items-start justify-between gap-4">
                        <div className="flex flex-col gap-2 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize ${
                                reg.status === "rejected"
                                  ? "bg-status-danger-bg text-status-danger"
                                  : isConfirmed
                                    ? "bg-status-live-bg text-status-live"
                                    : "bg-status-warning-bg text-status-warning"
                              }`}
                            >
                              {reg.status.replace("_", " ")}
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
                            {reg.student_register_no && (
                              <span className="font-mono text-on-surface">
                                {reg.student_register_no}
                              </span>
                            )}
                          </div>
                        </div>

                        {reg.qr_token && (
                          <div className="p-2 bg-white border border-border-subtle rounded shrink-0">
                            <QRCodeSVG
                              id={`qr-svg-${reg.id}`}
                              value={reg.qr_token}
                              size={88}
                              level="M"
                            />
                          </div>
                        )}
                      </div>

                      <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                        <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                          {reg.community_name} ·{" "}
                          {Number(reg.amount) > 0 ? `₹${Number(reg.amount)}` : "Free entry"}
                        </span>
                        {reg.qr_token ? (
                          <button
                            type="button"
                            onClick={() => handleDownloadPass(reg)}
                            className="inline-flex items-center gap-1.5 font-label text-label-md text-primary hover:underline transition-all duration-150 active:scale-[0.98]"
                          >
                            <Download className="w-4 h-4" aria-hidden="true" />
                            <span>Download Pass</span>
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
