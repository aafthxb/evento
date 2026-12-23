"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Filter,
  QrCode,
  RefreshCw,
  Search,
  UserCheck,
  XCircle,
} from "lucide-react";

import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  ApiError,
  attendanceApi,
  eventsApi,
  type AttendanceMode,
  type AttendanceRosterResponse,
  type AttendanceScanResponse,
  type EventDetail,
  type ScanSessionMode,
} from "@/lib/api";

interface QRScannerPanelProps {
  event: EventDetail;
  onEventUpdated: (updated: EventDetail) => void;
  readOnly?: boolean;
}

interface FeedbackState {
  tone: "success" | "warning" | "error";
  title: string;
  detail: string;
  meta?: string;
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function QRScannerPanel({
  event,
  onEventUpdated,
  readOnly = false,
}: QRScannerPanelProps) {
  const scannerRegionId = `evento-qr-reader-${event.id}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scannerRef = useRef<any>(null);
  const lastScanRef = useRef<{ token: string; at: number }>({ token: "", at: 0 });
  const busyScanRef = useRef(false);

  const [roster, setRoster] = useState<AttendanceRosterResponse | null>(null);
  const [loadingRoster, setLoadingRoster] = useState(true);
  const [rosterError, setRosterError] = useState<string | null>(null);

  const [ticketFilter, setTicketFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sessionMode, setSessionMode] = useState<ScanSessionMode>(
    event.attendance_mode === "dual" ? "morning" : "auto"
  );
  const [manualToken, setManualToken] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [togglingMode, setTogglingMode] = useState(false);

  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [recentScans, setRecentScans] = useState<AttendanceScanResponse[]>([]);

  const ticketFilterRef = useRef(ticketFilter);
  const sessionModeRef = useRef(sessionMode);
  useEffect(() => {
    ticketFilterRef.current = ticketFilter;
  }, [ticketFilter]);
  useEffect(() => {
    sessionModeRef.current = sessionMode;
  }, [sessionMode]);

  useEffect(() => {
    setSessionMode(event.attendance_mode === "dual" ? "morning" : "auto");
  }, [event.attendance_mode]);

  const loadRoster = useCallback(async () => {
    setLoadingRoster(true);
    setRosterError(null);
    try {
      const data = await attendanceApi.roster(event.id, {
        search: searchQuery.trim() || undefined,
        ticketId: ticketFilter || undefined,
        status: statusFilter || undefined,
      });
      setRoster(data);
    } catch (err) {
      setRosterError(
        err instanceof ApiError ? err.message : "Could not load attendance roster."
      );
    } finally {
      setLoadingRoster(false);
    }
  }, [event.id, searchQuery, ticketFilter, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadRoster();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadRoster]);

  const handleScanResult = useCallback(
    async (
      params: { qr_token?: string; registration_id?: string; session?: ScanSessionMode },
      source: "qr" | "manual"
    ) => {
      if (busyScanRef.current) return;
      busyScanRef.current = true;
      try {
        const res = await attendanceApi.scan(event.id, {
          qr_token: params.qr_token,
          registration_id: params.registration_id,
          session:
            params.session ??
            (event.attendance_mode === "dual" ? sessionModeRef.current : "auto"),
          ticket_id: ticketFilterRef.current || null,
          source,
        });

        const tone: FeedbackState["tone"] = res.already_scanned
          ? "warning"
          : res.outcome === "partial"
            ? "warning"
            : "success";

        setFeedback({
          tone,
          title:
            res.outcome === "attended"
              ? "Attendance Verified"
              : res.outcome === "partial"
                ? "Partial Attendance Recorded"
                : "Already Scanned",
          detail: res.message,
          meta: [res.student_academic_label, res.ticket_name || "General Entry", res.qr_token]
            .filter(Boolean)
            .join(" · "),
        });

        setRecentScans((prev) => [res, ...prev.slice(0, 7)]);
        await loadRoster();
      } catch (err) {
        setFeedback({
          tone: "error",
          title: "Scan Rejected",
          detail: err instanceof ApiError ? err.message : "Could not process check-in.",
        });
      } finally {
        busyScanRef.current = false;
      }
    },
    [event.id, event.attendance_mode, loadRoster]
  );

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    setCameraActive(false);
    if (!instance) return;
    try {
      if (typeof instance.isScanning === "boolean" && instance.isScanning) {
        await instance.stop();
      } else {
        await instance.stop().catch(() => undefined);
      }
    } catch {
      // ignore stop errors
    } finally {
      try {
        await instance.clear();
      } catch {
        // ignore clear errors
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = async () => {
    setCameraBusy(true);
    setCameraError(null);
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      await stopCamera();
      const instance = new Html5Qrcode(scannerRegionId);
      scannerRef.current = instance;
      await instance.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 230, height: 230 } },
        (decodedText: string) => {
          const clean = decodedText.trim();
          if (!clean) return;
          const now = Date.now();
          if (
            lastScanRef.current.token === clean &&
            now - lastScanRef.current.at < 2500
          ) {
            return;
          }
          lastScanRef.current = { token: clean, at: now };
          handleScanResult({ qr_token: clean }, "qr");
        },
        () => {
          // ignore per-frame decode misses
        }
      );
      setCameraActive(true);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : "Camera access denied or unavailable. Use manual token or search override below."
      );
      setCameraActive(false);
      scannerRef.current = null;
    } finally {
      setCameraBusy(false);
    }
  };

  const handleToggleAttendanceMode = async (next: AttendanceMode) => {
    if (next === event.attendance_mode) return;
    setTogglingMode(true);
    try {
      const updated = await eventsApi.update(event.id, { attendance_mode: next });
      onEventUpdated(updated);
      setFeedback({
        tone: "success",
        title: "Attendance Mode Updated",
        detail:
          next === "dual"
            ? "Dual-Session active: both Morning and Afternoon scans are now required for certificates."
            : "Single-Scan active: one valid scan marks students as Attended.",
      });
    } catch (err) {
      setFeedback({
        tone: "error",
        title: "Mode Update Failed",
        detail: err instanceof ApiError ? err.message : "Could not update attendance mode.",
      });
    } finally {
      setTogglingMode(false);
    }
  };

  const handleTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualToken.trim();
    if (!cleaned) return;
    handleScanResult({ qr_token: cleaned }, "manual");
    setManualToken("");
  };

  const tickets = roster?.tickets || event.tickets || [];
  const isDual = event.attendance_mode === "dual";

  return (
    <div className="flex flex-col gap-5">
      {/* KPI Bar */}
      <div className={`grid grid-cols-2 ${isDual ? "lg:grid-cols-4" : "lg:grid-cols-3"} gap-3`}>
        <div className="glass-panel rounded-md p-4">
          <span className="font-label text-label-sm text-on-surface-muted">Confirmed</span>
          <div className="font-headline text-headline-lg text-on-surface tabular-nums mt-0.5">
            {roster?.total_confirmed ?? "—"}
          </div>
        </div>
        <div className="glass-panel rounded-md p-4">
          <span className="font-label text-label-sm text-status-live">Attended</span>
          <div className="font-headline text-headline-lg text-status-live tabular-nums mt-0.5">
            {roster?.attended_count ?? "—"}
          </div>
        </div>
        {isDual && (
          <div className="glass-panel rounded-md p-4">
            <span className="font-label text-label-sm text-status-warning">
              Partial (1 of 2)
            </span>
            <div className="font-headline text-headline-lg text-status-warning tabular-nums mt-0.5">
              {roster?.partial_count ?? "—"}
            </div>
          </div>
        )}
        <div className="glass-panel rounded-md p-4">
          <span className="font-label text-label-sm text-on-surface-muted">Pending Check-In</span>
          <div className="font-headline text-headline-lg text-primary tabular-nums mt-0.5">
            {roster?.pending_scan_count ?? "—"}
          </div>
        </div>
      </div>

      {/* Controls: Mode Toggle, Session Toggle, Tier Filter */}
      <section className="glass-panel rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {event.can_edit ? (
            <SlidingTabs
              role="group"
              ariaLabel="Attendance scan mode"
              value={isDual ? "dual" : "single"}
              disabled={togglingMode}
              onChange={(mode) => handleToggleAttendanceMode(mode)}
              pillClassName="bg-primary shadow-sm rounded-md"
              activeTextClassName="text-on-primary font-semibold"
              options={[
                { value: "single", label: "Single Scan" },
                { value: "dual", label: "Dual Session" },
              ]}
            />
          ) : (
            <span className="px-2.5 py-1 rounded bg-primary-container text-primary font-label text-label-sm">
              {isDual ? "Dual Session (AM + PM)" : "Single Scan Mode"}
            </span>
          )}

          {isDual && (
            <SlidingTabs
              role="group"
              ariaLabel="Active scan session"
              value={sessionMode}
              onChange={setSessionMode}
              activeTextClassName="text-primary font-semibold"
              options={[
                {
                  value: "morning",
                  label: `Morning (${roster?.morning_count ?? 0})`,
                },
                {
                  value: "afternoon",
                  label: `Afternoon (${roster?.afternoon_count ?? 0})`,
                },
              ]}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tickets.length > 0 && (
            <label className="inline-flex items-center gap-1.5 font-label text-label-sm text-on-surface-secondary">
              <Filter className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              <select
                value={ticketFilter}
                onChange={(e) => setTicketFilter(e.target.value)}
                aria-label="Filter scanner by ticket tier"
                className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface"
              >
                <option value="">All ticket tiers</option>
                {tickets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={loadRoster}
            className="btn-glass-secondary h-10 md:h-9 px-3 rounded-xl md:rounded inline-flex items-center gap-1.5 font-label text-label-sm font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {/* Scanner + Feedback Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 glass-panel rounded-md p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="w-5 h-5 text-primary" aria-hidden="true" />
              <h2 className="font-headline text-headline-sm text-on-surface">
                Camera QR Scanner
              </h2>
            </div>
            {!readOnly &&
              (cameraActive ? (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="btn-glass-danger min-h-[40px] md:min-h-[38px] px-3.5 py-1.5 rounded-xl md:rounded font-label text-label-sm font-semibold inline-flex items-center gap-1.5"
                >
                  <CameraOff className="w-4 h-4" aria-hidden="true" />
                  <span>Stop Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={cameraBusy}
                  onClick={startCamera}
                  className="btn-glass-primary min-h-[40px] md:min-h-[38px] px-3.5 py-1.5 rounded-xl md:rounded font-label text-label-sm font-semibold inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>{cameraBusy ? "Starting..." : "Start Rear Camera"}</span>
                </button>
              ))}
          </div>

          <div
            className="relative rounded-md overflow-hidden border border-border-subtle bg-slate-950/90 min-h-[250px] flex items-center justify-center"
          >
            <div id={scannerRegionId} className="w-full" />
            {!cameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white/80 gap-2 pointer-events-none">
                <QrCode className="w-10 h-10 text-blue-300" aria-hidden="true" />
                <p className="font-body text-body-sm max-w-xs">
                  {readOnly ? (
                    "Read-only view — camera scanning and manual check-ins are disabled."
                  ) : (
                    <>
                      Tap <strong>Start Rear Camera</strong> to scan student QR passes, or enter a token manually below.
                    </>
                  )}
                </p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="px-3 py-2 rounded bg-status-warning-bg border border-status-warning/20 text-status-warning font-body text-label-sm">
              {cameraError}
            </div>
          )}

          {/* Direct QR Token Fallback */}
          {!readOnly && (
          <form onSubmit={handleTokenSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Or type QR token (e.g. EV-BCA-1A2B3C4D)"
              className="flex-1 h-10 px-3 rounded glass-input font-mono text-mono-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
            <button
              type="submit"
              disabled={!manualToken.trim()}
              className="btn-glass-primary h-10 px-4 rounded-xl md:rounded font-label text-label-sm font-semibold shrink-0"
            >
              Check In
            </button>
          </form>
          )}
        </section>

        {/* Live Result & Recent Scans */}
        <section className="lg:col-span-6 flex flex-col gap-4">
          {feedback ? (
            <div
              role="status"
              className={`rounded-md p-5 border flex items-start gap-3 ${
                feedback.tone === "success"
                  ? "bg-status-live-bg border-status-live/30 text-status-live"
                  : feedback.tone === "warning"
                    ? "bg-status-warning-bg border-status-warning/30 text-status-warning"
                    : "bg-status-danger-bg border-status-danger/30 text-status-danger"
              }`}
            >
              {feedback.tone === "success" ? (
                <CheckCircle2 className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
              ) : feedback.tone === "warning" ? (
                <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <XCircle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="flex flex-col gap-1 min-w-0">
                <h3 className="font-headline text-headline-sm">{feedback.title}</h3>
                <p className="font-body text-body-sm text-on-surface">{feedback.detail}</p>
                {feedback.meta && (
                  <p className="font-mono text-mono-sm text-on-surface-secondary truncate">
                    {feedback.meta}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="glass-panel rounded-md p-5 flex items-center gap-3 text-on-surface-muted">
              <Clock className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
              <p className="font-body text-body-sm">
                Ready to scan.{" "}
                {isDual
                  ? `Currently recording the ${sessionMode.toUpperCase()} session.`
                  : "One valid scan marks each student as Attended."}
              </p>
            </div>
          )}

          <div className="glass-panel rounded-md p-4 flex-1 flex flex-col gap-3">
            <h3 className="font-headline text-headline-sm text-on-surface">
              Recent Check-Ins
            </h3>
            {recentScans.length === 0 ? (
              <p className="font-body text-body-sm text-on-surface-muted">
                No scans recorded in this session yet.
              </p>
            ) : (
              <ul className="divide-y divide-border-footer">
                {recentScans.map((scan, idx) => (
                  <li
                    key={`${scan.registration_id}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-2 text-body-sm"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-on-surface truncate">
                        {scan.student_name}
                      </div>
                      <div className="font-body text-[11px] text-on-surface-muted truncate">
                        {scan.ticket_name || "General Entry"} ·{" "}
                        {scan.student_academic_label || scan.student_email}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize shrink-0 ${
                        scan.status === "attended"
                          ? "bg-status-live-bg text-status-live"
                          : "bg-status-warning-bg text-status-warning"
                      }`}
                    >
                      {scan.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Manual Override Search (Name, Phone, Email, Roll Number) */}
      <section className="glass-panel rounded-md overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-primary" aria-hidden="true" />
            <div>
              <h2 className="font-headline text-headline-sm text-on-surface">
                Manual Check-In Override
              </h2>
              <p className="font-body text-label-sm text-on-surface-muted">
                Search confirmed attendees by Name, Phone, Email, Roll Number, or QR token
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-on-surface-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, phone, email, roll number..."
                className="h-9 pl-8 pr-3 rounded glass-input font-body text-body-sm text-on-surface w-60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter roster by attendance status"
              className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary"
            >
              <option value="">All statuses</option>
              <option value="registered">Pending</option>
              <option value="partial">Partial</option>
              <option value="attended">Attended</option>
            </select>
          </div>
        </div>

        {rosterError && (
          <div className="px-5 py-3 bg-status-danger-bg text-status-danger font-body text-body-sm">
            {rosterError}
          </div>
        )}

        {loadingRoster ? (
          <div className="p-6 text-center font-body text-body-sm text-on-surface-muted">
            Loading confirmed attendee roster...
          </div>
        ) : !roster || roster.entries.length === 0 ? (
          <div className="p-6 text-center font-body text-body-sm text-on-surface-muted">
            No confirmed registrations match this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                  <th className="py-2.5 px-4">Student</th>
                  <th className="py-2.5 px-3">Cohort / Roll Number</th>
                  <th className="py-2.5 px-3">Tier</th>
                  <th className="py-2.5 px-3">Status</th>
                  {isDual && <th className="py-2.5 px-3">AM / PM</th>}
                  {!readOnly && <th className="py-2.5 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-footer font-body text-body-sm">
                {roster.entries.map((entry) => (
                  <tr key={entry.registration_id}>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-on-surface">{entry.full_name}</div>
                      <div className="text-[11px] text-on-surface-muted">
                        {entry.email}
                        {entry.phone ? ` · ${entry.phone}` : ""}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-on-surface-secondary whitespace-nowrap">
                      <div>{entry.academic_label || "—"}</div>
                      {entry.register_no && (
                        <div className="font-mono text-[11px] text-on-surface-muted">
                          {entry.register_no}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-on-surface-secondary whitespace-nowrap">
                      {entry.ticket_name || "General"}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize ${
                          entry.status === "attended"
                            ? "bg-status-live-bg text-status-live"
                            : entry.status === "partial"
                              ? "bg-status-warning-bg text-status-warning"
                              : "bg-primary-container text-primary"
                        }`}
                      >
                        {entry.status}
                      </span>
                    </td>
                    {isDual && (
                      <td className="py-2.5 px-3 font-mono text-[11px] text-on-surface-secondary whitespace-nowrap">
                        AM: {formatTime(entry.morning_scanned_at)}
                        <br />
                        PM: {formatTime(entry.afternoon_scanned_at)}
                      </td>
                    )}
                    {!readOnly && (
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {isDual ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(entry.morning_scanned_at)}
                            onClick={() =>
                              handleScanResult(
                                { registration_id: entry.registration_id, session: "morning" },
                                "manual"
                              )
                            }
                            className="btn-glass-tint min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-xl md:rounded font-label text-[12px] font-semibold"
                          >
                            {entry.morning_scanned_at ? "AM ✓" : "Mark AM"}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(entry.afternoon_scanned_at)}
                            onClick={() =>
                              handleScanResult(
                                { registration_id: entry.registration_id, session: "afternoon" },
                                "manual"
                              )
                            }
                            className="btn-glass-tint min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-xl md:rounded font-label text-[12px] font-semibold"
                          >
                            {entry.afternoon_scanned_at ? "PM ✓" : "Mark PM"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={entry.status === "attended"}
                          onClick={() =>
                            handleScanResult(
                              { registration_id: entry.registration_id },
                              "manual"
                            )
                          }
                          className={`min-h-[36px] md:min-h-[30px] px-3 py-1 rounded-xl md:rounded font-label text-[12px] font-semibold ${
                            entry.status === "attended"
                              ? "btn-glass-secondary"
                              : "btn-glass-primary"
                          }`}
                        >
                          {entry.status === "attended" ? "Attended ✓" : "Check In"}
                        </button>
                      )}
                    </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
