"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Award, Calendar, Download, Lock, MailCheck } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  CACHE_KEYS,
  certificatesApi,
  getAccessToken,
  type MyCertificateItem,
} from "@/lib/api";
import { readMemoryCache } from "@/lib/memoryCache";

export default function CertificatesPage() {
  const { user, authLoading } = useAuth();
  const [items, setItems] = useState<MyCertificateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (!getAccessToken()) {
      setItems([]);
      setSignedOut(true);
      setLoading(false);
      return;
    }

    setSignedOut(false);
    const cached = readMemoryCache<MyCertificateItem[]>(CACHE_KEYS.myCertificates());
    if (cached) {
      setItems(cached.data);
      setLoading(false);
    }

    certificatesApi
      .myCertificates()
      .then((rows) => {
        if (active) setItems(rows);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) {
          setItems([]);
          setSignedOut(true);
          return;
        }
        setError(err instanceof ApiError ? err.message : "Could not load certificates.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      setItems([]);
      setSignedOut(true);
      setLoading(false);
    }
  }, [authLoading, user]);

  const handleDownload = async (item: MyCertificateItem) => {
    setDownloadingId(item.registration_id);
    setError(null);
    try {
      await certificatesApi.downloadPdf(
        item.registration_id,
        `certificate-${item.event_slug}-${item.cert_id}.pdf`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not download certificate PDF.");
    } finally {
      setDownloadingId(null);
    }
  };

  const earned = items.filter((item) => item.is_eligible);
  const locked = items.filter((item) => !item.is_eligible);

  return (
    <AppShell>
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">Certificates</h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Self-service PDF downloads for verified event attendance.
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
              <Award className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="font-headline text-headline-md text-on-surface">
              Sign in to access your certificates
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary max-w-md">
              Verified participation certificates appear automatically once your attendance is scanned.
            </p>
            <Link
              href="/register?mode=login"
              className="mt-1 inline-flex items-center min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              Sign In
            </Link>
          </section>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy="true" aria-label="Loading certificates">
            {Array.from({ length: 6 }).map((_, idx) => (
              <article
                key={idx}
                className="glass-panel rounded-md overflow-hidden flex flex-col justify-between"
              >
                <Skeleton className="w-full aspect-[16/10] rounded-none" />
                <div className="p-4 flex flex-col gap-2">
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-3.5 w-3/5" />
                </div>
                <footer className="px-4 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-9 w-32 rounded" />
                </footer>
              </article>
            ))}
          </div>
        ) : items.length === 0 ? (
          <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
            <span className="w-12 h-12 rounded-md bg-primary-container text-primary flex items-center justify-center">
              <Award className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="font-headline text-headline-md text-on-surface">
              No certificates yet
            </h2>
            <p className="font-body text-body-md text-on-surface-secondary max-w-md">
              Automated PDF certificates unlock here once attendance is verified at an event.
            </p>
            <Link
              href="/"
              className="inline-flex items-center min-h-[42px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              Explore Events
            </Link>
          </section>
        ) : (
          <div className="flex flex-col gap-6">
            {earned.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="font-headline text-headline-sm text-on-surface">
                  Ready to Download ({earned.length})
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {earned.map((item, idx) => (
                    <article
                      key={item.registration_id}
                      style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
                      className="glass-panel rounded-md overflow-hidden flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary/40 animate-fade-in-up"
                    >
                      <div className="p-5 flex flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="px-2 py-0.5 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm">
                            Verified Attended
                          </span>
                          <span className="font-mono text-mono-sm text-on-surface-muted">
                            {item.cert_id}
                          </span>
                        </div>
                        <Link href={`/event/${item.event_slug}`}>
                          <h3 className="font-headline text-headline-md text-on-surface hover:text-primary transition-colors">
                            {item.event_title}
                          </h3>
                        </Link>
                        <div className="flex flex-wrap items-center gap-3 text-body-sm text-on-surface-secondary">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                            <span>
                              {new Date(item.event_start_at).toLocaleDateString("en-IN", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })}
                            </span>
                          </span>
                          <span>{item.community_name}</span>
                          {item.ticket_name && <span>· {item.ticket_name}</span>}
                        </div>
                        {item.certificate_sent_at && (
                          <p className="font-body text-[12px] text-status-live inline-flex items-center gap-1.5 mt-1">
                            <MailCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              Emailed on{" "}
                              {new Date(item.certificate_sent_at).toLocaleDateString("en-IN")}
                            </span>
                          </p>
                        )}
                      </div>
                      <footer className="px-5 py-3 border-t border-border-footer bg-surface/50 flex items-center justify-between">
                        <span className="font-label text-label-sm text-on-surface-muted capitalize">
                          {item.attendance_mode} session
                        </span>
                        <button
                          type="button"
                          disabled={downloadingId === item.registration_id}
                          onClick={() => handleDownload(item)}
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-sm transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
                        >
                          <Download className="w-4 h-4" aria-hidden="true" />
                          <span>
                            {downloadingId === item.registration_id
                              ? "Preparing PDF..."
                              : "Download PDF"}
                          </span>
                        </button>
                      </footer>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {locked.length > 0 && (
              <section className="flex flex-col gap-3">
                <h2 className="font-headline text-headline-sm text-status-warning flex items-center gap-1.5">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>Incomplete Attendance ({locked.length})</span>
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {locked.map((item) => (
                    <article
                      key={item.registration_id}
                      className="glass-panel rounded-md p-5 border border-status-warning/25 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-sm bg-status-warning-bg text-status-warning font-label text-label-sm capitalize">
                          {item.status}
                        </span>
                        <span className="font-mono text-[11px] text-on-surface-muted">
                          {item.morning_scanned_at ? "AM ✓" : "AM —"} ·{" "}
                          {item.afternoon_scanned_at ? "PM ✓" : "PM —"}
                        </span>
                      </div>
                      <h3 className="font-headline text-headline-sm text-on-surface">
                        {item.event_title}
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-secondary">
                        {item.ineligible_reason}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
