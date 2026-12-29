"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Filter,
  QrCode,
  RefreshCw,
  Search,
  UserCheck,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  ApiError,
  attendanceApi,
  type AttendanceRosterResponse,
  type AttendanceScanResponse,
  type EventDetail,
  type ScanSessionMode,
} from "@/lib/api";
import { canManageOwnEvent } from "@/lib/permissions";

interface QRScannerPanelProps {
  event: EventDetail;
  readOnly?: boolean;
}

type FeedbackTone = "success" | "warning" | "error";

interface FeedbackState {
  id: number;
  tone: FeedbackTone;
  title: string;
  detail: string;
  meta?: string;
  timeLabel?: string;
}

interface RecentCheckInItem extends AttendanceScanResponse {
  recordedAt: string;
}

const VALID_SCAN_COOLDOWN_MS = 750;
const ERROR_SCAN_COOLDOWN_MS = 1100;
const FLASH_DURATION_MS = 650;
const VALID_FEEDBACK_DISMISS_MS = 2200;
const ERROR_FEEDBACK_DISMISS_MS = 3200;
const FEEDBACK_EXIT_MS = 220;
const MAX_RECENT_SCANS = 8;
const MUTE_STORAGE_KEY = "passiffy:qr-scanner-muted";

type ScanSoundKind = "success" | "duplicate" | "error";

const SCAN_SOUND_URLS: Record<ScanSoundKind, string> = {
  success: "/sounds/scan-success.mp3",
  duplicate: "/sounds/scan-duplicate.mp3",
  error: "/sounds/scan-error.mp3",
};

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso)
      .toLocaleTimeString("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })
      .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
  } catch {
    return iso;
  }
}

function getScanRecordedAt(res: AttendanceScanResponse): string {
  if (res.recorded_session === "afternoon" && res.afternoon_scanned_at) {
    return res.afternoon_scanned_at;
  }
  if (res.morning_scanned_at) {
    return res.morning_scanned_at;
  }
  if (res.afternoon_scanned_at) {
    return res.afternoon_scanned_at;
  }
  return new Date().toISOString();
}

function getCheckInDedupKey(res: AttendanceScanResponse): string {
  return `${res.registration_id}:${res.recorded_session}`;
}

function triggerHaptic(tone: FeedbackTone): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    if (tone === "success") {
      navigator.vibrate([80]);
    } else if (tone === "warning") {
      navigator.vibrate([60, 40, 60]);
    } else {
      navigator.vibrate([180]);
    }
  } catch {
    // ignore unsupported vibrate calls
  }
}

export function QRScannerPanel({
  event,
  readOnly = false,
}: QRScannerPanelProps) {
  const { user } = useAuth();
  const effectiveReadOnly = readOnly && !canManageOwnEvent(event, user);
  const scannerRegionId = `passiffy-qr-reader-${event.id}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scannerRef = useRef<any>(null);
  const lastScanRef = useRef<{ token: string; at: number; cooldownMs: number }>({
    token: "",
    at: 0,
    cooldownMs: VALID_SCAN_COOLDOWN_MS,
  });
  const busyScanRef = useRef(false);
  const audioMapRef = useRef<Partial<Record<ScanSoundKind, HTMLAudioElement>>>({});
  const audioUnlockedRef = useRef(false);
  const audioPlaySeqRef = useRef(0);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackSeqRef = useRef(0);
  const feedbackHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
  const [soundMuted, setSoundMuted] = useState(false);
  const [flashTone, setFlashTone] = useState<FeedbackTone | null>(null);

  const [mounted, setMounted] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [recentScans, setRecentScans] = useState<RecentCheckInItem[]>([]);

  useEffect(() => {
    setMounted(true);
  }, []);

  const ticketFilterRef = useRef(ticketFilter);
  const sessionModeRef = useRef(sessionMode);
  const soundMutedRef = useRef(soundMuted);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(MUTE_STORAGE_KEY);
      if (saved === "true") {
        setSoundMuted(true);
        soundMutedRef.current = true;
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    soundMutedRef.current = soundMuted;
  }, [soundMuted]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof Audio === "undefined") return;
    const map: Partial<Record<ScanSoundKind, HTMLAudioElement>> = {};
    (Object.keys(SCAN_SOUND_URLS) as ScanSoundKind[]).forEach((kind) => {
      const audio = new Audio(SCAN_SOUND_URLS[kind]);
      audio.preload = "auto";
      audio.load();
      map[kind] = audio;
    });
    audioMapRef.current = map;
    audioUnlockedRef.current = false;

    return () => {
      (Object.values(map) as HTMLAudioElement[]).forEach((audio) => {
        audio.pause();
        audio.currentTime = 0;
      });
      audioMapRef.current = {};
      audioUnlockedRef.current = false;
    };
  }, []);

  const unlockAudio = useCallback(() => {
    if (audioUnlockedRef.current) return;
    const sounds = Object.values(audioMapRef.current) as HTMLAudioElement[];
    if (sounds.length === 0) return;

    audioUnlockedRef.current = true;
    const unlockSeq = audioPlaySeqRef.current;

    sounds.forEach((audio) => {
      try {
        audio.muted = true;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              if (audioPlaySeqRef.current === unlockSeq) {
                audio.pause();
                audio.currentTime = 0;
                audio.muted = false;
              }
            })
            .catch(() => {
              if (audioPlaySeqRef.current === unlockSeq) {
                audio.muted = false;
              }
              audioUnlockedRef.current = false;
            });
        } else {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        }
      } catch {
        audio.muted = false;
        audioUnlockedRef.current = false;
      }
    });
  }, []);

  const playScanSound = useCallback((kind: ScanSoundKind) => {
    if (soundMutedRef.current) return;
    const target = audioMapRef.current[kind];
    if (!target) return;

    audioPlaySeqRef.current += 1;
    (Object.values(audioMapRef.current) as HTMLAudioElement[]).forEach((audio) => {
      if (audio !== target && !audio.paused) {
        audio.pause();
        audio.currentTime = 0;
      }
    });

    try {
      target.muted = false;
      target.currentTime = 0;
      const playPromise = target.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // ignore autoplay/playback errors gracefully
        });
      }
    } catch {
      // ignore playback errors gracefully
    }
  }, []);

  const clearFeedbackTimers = useCallback(() => {
    if (feedbackHideTimerRef.current) {
      clearTimeout(feedbackHideTimerRef.current);
      feedbackHideTimerRef.current = null;
    }
    if (feedbackClearTimerRef.current) {
      clearTimeout(feedbackClearTimerRef.current);
      feedbackClearTimerRef.current = null;
    }
  }, []);

  const showFeedback = useCallback(
    (next: Omit<FeedbackState, "id">) => {
      clearFeedbackTimers();
      feedbackSeqRef.current += 1;
      const dismissMs =
        next.tone === "success" ? VALID_FEEDBACK_DISMISS_MS : ERROR_FEEDBACK_DISMISS_MS;

      setFeedback({ ...next, id: feedbackSeqRef.current });
      setFeedbackVisible(true);

      feedbackHideTimerRef.current = setTimeout(() => {
        setFeedbackVisible(false);
        feedbackHideTimerRef.current = null;
      }, dismissMs);

      feedbackClearTimerRef.current = setTimeout(() => {
        setFeedback(null);
        feedbackClearTimerRef.current = null;
      }, dismissMs + FEEDBACK_EXIT_MS);
    },
    [clearFeedbackTimers]
  );

  const triggerScanFlash = useCallback((tone: FeedbackTone) => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    setFlashTone(tone);
    flashTimerRef.current = setTimeout(() => {
      setFlashTone(null);
      flashTimerRef.current = null;
    }, FLASH_DURATION_MS);
  }, []);

  const toggleMute = () => {
    const next = !soundMuted;
    setSoundMuted(next);
    soundMutedRef.current = next;
    if (!next) {
      unlockAudio();
    }
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  };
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
    ): Promise<FeedbackTone | null> => {
      if (busyScanRef.current) return null;
      busyScanRef.current = true;
      let shouldRefreshRoster = false;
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

        const isDuplicate =
          res.already_scanned ||
          res.outcome === "already_attended" ||
          res.outcome === "already_scanned_session";

        const tone: FeedbackTone = isDuplicate
          ? "warning"
          : res.outcome === "partial"
            ? "warning"
            : "success";

        const recordedAt = getScanRecordedAt(res);

        showFeedback({
          tone,
          title: isDuplicate
            ? "Already Scanned"
            : res.outcome === "attended"
              ? "Attendance Verified"
              : "Partial Attendance Recorded",
          detail: res.message,
          meta: [res.student_academic_label, res.ticket_name || "General Entry", res.qr_token]
            .filter(Boolean)
            .join(" · "),
          timeLabel: formatTime(recordedAt),
        });

        playScanSound(isDuplicate ? "duplicate" : "success");
        triggerHaptic(tone);
        triggerScanFlash(tone);

        if (!isDuplicate) {
          const item: RecentCheckInItem = {
            ...res,
            recordedAt,
          };
          const dedupKey = getCheckInDedupKey(res);
          setRecentScans((prev) => {
            const filtered = prev.filter((s) => getCheckInDedupKey(s) !== dedupKey);
            return [item, ...filtered].slice(0, MAX_RECENT_SCANS);
          });
          shouldRefreshRoster = true;
        }
        return tone;
      } catch (err) {
        const errData =
          err instanceof ApiError && err.data && typeof err.data === "object"
            ? (err.data as Partial<AttendanceScanResponse>)
            : null;
        const isDuplicateConflict =
          err instanceof ApiError &&
          err.status === 409 &&
          Boolean(
            errData?.already_scanned ||
              errData?.outcome === "already_attended" ||
              errData?.outcome === "already_scanned_session" ||
              /\b(already|just)\s+(scanned|checked[\s-]in|marked\s+attended|completed)\b/i.test(
                err.message
              )
          );

        if (isDuplicateConflict) {
          const recordedAt = errData
            ? getScanRecordedAt(errData as AttendanceScanResponse)
            : new Date().toISOString();
          const metaParts = errData
            ? [
                errData.student_academic_label,
                errData.student_academic_label || errData.qr_token
                  ? errData.ticket_name || "General Entry"
                  : errData.ticket_name,
                errData.qr_token,
              ].filter(Boolean)
            : [];
          showFeedback({
            tone: "warning",
            title: "Already Scanned",
            detail: err.message,
            meta: metaParts.length > 0 ? metaParts.join(" · ") : undefined,
            timeLabel: formatTime(recordedAt),
          });
          playScanSound("duplicate");
          triggerHaptic("warning");
          triggerScanFlash("warning");
          return "warning";
        }

        showFeedback({
          tone: "error",
          title: "Scan Rejected",
          detail: err instanceof ApiError ? err.message : "Could not process check-in.",
          timeLabel: formatTime(new Date().toISOString()),
        });
        playScanSound("error");
        triggerHaptic("error");
        triggerScanFlash("error");
        return "error";
      } finally {
        busyScanRef.current = false;
        if (shouldRefreshRoster) {
          void loadRoster();
        }
      }
    },
    [event.id, event.attendance_mode, loadRoster, playScanSound, showFeedback, triggerScanFlash]
  );

  const handleScanResultRef = useRef(handleScanResult);
  useEffect(() => {
    handleScanResultRef.current = handleScanResult;
  }, [handleScanResult]);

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
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
      }
      clearFeedbackTimers();
    };
  }, [stopCamera, clearFeedbackTimers]);

  const startCamera = async () => {
    unlockAudio();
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
          if (!clean || busyScanRef.current) return;
          const now = Date.now();
          if (
            lastScanRef.current.token === clean &&
            now - lastScanRef.current.at < lastScanRef.current.cooldownMs
          ) {
            return;
          }
          lastScanRef.current = {
            token: clean,
            at: now,
            cooldownMs: VALID_SCAN_COOLDOWN_MS,
          };
          void handleScanResultRef.current({ qr_token: clean }, "qr").then((tone) => {
            if (!tone) return;
            lastScanRef.current = {
              token: clean,
              at: Date.now(),
              cooldownMs:
                tone === "success" ? VALID_SCAN_COOLDOWN_MS : ERROR_SCAN_COOLDOWN_MS,
            };
          });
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

  const handleTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    const cleaned = manualToken.trim();
    if (!cleaned) return;
    handleScanResult({ qr_token: cleaned }, "manual");
    setManualToken("");
  };

  const tickets = roster?.tickets || event.tickets || [];
  const isDual = event.attendance_mode === "dual";

  return (
    <div className="flex flex-col gap-5">
      {/* Floating Scan Result Toast */}
      {mounted && feedback
        ? createPortal(
            <div
              aria-live="polite"
              aria-atomic="true"
              className="fixed bottom-[88px] md:bottom-6 left-1/2 -translate-x-1/2 z-[100] w-[min(92vw,440px)] pointer-events-none"
            >
              <div
                key={feedback.id}
                role="status"
                className={`rounded-lg px-4 py-3 border backdrop-blur-md shadow-lg flex items-start gap-3 transition-all duration-200 ease-out ${
                  feedbackVisible
                    ? "opacity-100 translate-y-0 scale-100"
                    : "opacity-0 translate-y-2 scale-[0.98]"
                } ${
                  feedback.tone === "success"
                    ? "bg-emerald-50/95 border-emerald-400/80 text-emerald-800 shadow-emerald-500/15"
                    : feedback.tone === "warning"
                      ? "bg-amber-50/95 border-amber-400/80 text-amber-800 shadow-amber-500/15"
                      : "bg-rose-50/95 border-rose-400/80 text-rose-800 shadow-rose-500/15"
                }`}
              >
                {feedback.tone === "success" ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                ) : feedback.tone === "warning" ? (
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-headline text-label-lg font-semibold truncate">
                      {feedback.title}
                    </h3>
                    {feedback.timeLabel && (
                      <span className="font-mono text-[11px] opacity-80 tabular-nums shrink-0">
                        {feedback.timeLabel}
                      </span>
                    )}
                  </div>
                  <p className="font-body text-body-sm text-on-surface line-clamp-2">
                    {feedback.detail}
                  </p>
                  {feedback.meta && (
                    <p className="font-mono text-[11px] text-on-surface-secondary truncate">
                      {feedback.meta}
                    </p>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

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

      {/* Controls: Session Selector Bar (Dual Session only) */}
      {isDual && (
        <section className="glass-panel rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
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
      )}

      {/* Scanner + Feedback Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section
          className="lg:col-span-6 glass-panel rounded-md p-5 flex flex-col gap-4"
          onPointerDown={unlockAudio}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <QrCode className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
              <h2 className="font-headline text-headline-sm text-on-surface">
                Camera QR Scanner
              </h2>
              {!isDual && (
                <span className="px-2 py-0.5 rounded bg-primary-container text-primary font-label text-[11px] font-semibold whitespace-nowrap shrink-0">
                  Single Scan
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!isDual && (
                <button
                  type="button"
                  onClick={loadRoster}
                  aria-label="Refresh attendance roster"
                  title="Refresh attendance roster"
                  className="btn-glass-secondary h-10 w-10 md:h-[38px] md:w-[38px] rounded-xl md:rounded inline-flex items-center justify-center shrink-0"
                >
                  <RefreshCw className="w-4 h-4 text-on-surface-secondary" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={toggleMute}
                aria-label={soundMuted ? "Unmute scan sound" : "Mute scan sound"}
                aria-pressed={soundMuted}
                title={soundMuted ? "Scan sound muted (tap to unmute)" : "Mute scan sound"}
                className="btn-glass-secondary h-10 w-10 md:h-[38px] md:w-[38px] rounded-xl md:rounded inline-flex items-center justify-center shrink-0"
              >
                {soundMuted ? (
                  <VolumeX className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4 text-primary" aria-hidden="true" />
                )}
              </button>
              {!effectiveReadOnly &&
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
          </div>

          {!isDual && tickets.length > 0 && (
            <label className="inline-flex items-center gap-1.5 font-label text-label-sm text-on-surface-secondary self-start">
              <Filter className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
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

          <div
            className={`relative rounded-md overflow-hidden border-2 bg-slate-950/90 min-h-[250px] flex items-center justify-center transition-all duration-200 ${
              flashTone === "success"
                ? "border-emerald-400 ring-2 ring-emerald-400/50 shadow-[0_0_24px_rgba(52,211,153,0.45)]"
                : flashTone === "warning"
                  ? "border-amber-400 ring-2 ring-amber-400/50 shadow-[0_0_24px_rgba(251,191,36,0.45)]"
                  : flashTone === "error"
                    ? "border-rose-500 ring-2 ring-rose-500/50 shadow-[0_0_24px_rgba(244,63,94,0.45)]"
                    : "border-border-subtle"
            }`}
          >
            <div id={scannerRegionId} className="w-full" />
            {cameraActive && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="relative w-[230px] h-[230px] max-w-[78%] max-h-[84%]">
                  {/* Animated horizontal laser scan line */}
                  <div
                    className={`qr-scan-line absolute left-2 right-2 h-[2px] rounded-full ${
                      flashTone === "success"
                        ? "bg-emerald-400 shadow-[0_0_12px_2px_rgba(52,211,153,0.85)]"
                        : flashTone === "warning"
                          ? "bg-amber-400 shadow-[0_0_12px_2px_rgba(251,191,36,0.85)]"
                          : flashTone === "error"
                            ? "bg-rose-500 shadow-[0_0_12px_2px_rgba(244,63,94,0.85)]"
                            : "bg-sky-400 shadow-[0_0_12px_2px_rgba(56,189,248,0.85)]"
                    }`}
                  />
                  {/* Corner brackets */}
                  {(
                    [
                      "top-0 left-0 border-t-[3px] border-l-[3px] rounded-tl-md",
                      "top-0 right-0 border-t-[3px] border-r-[3px] rounded-tr-md",
                      "bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-md",
                      "bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-md",
                    ] as const
                  ).map((pos) => (
                    <span
                      key={pos}
                      className={`qr-corner-bracket absolute w-6 h-6 transition-colors duration-200 ${pos} ${
                        flashTone === "success"
                          ? "border-emerald-400"
                          : flashTone === "warning"
                            ? "border-amber-400"
                            : flashTone === "error"
                              ? "border-rose-500"
                              : "border-sky-300"
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
            {!cameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white/80 gap-2 pointer-events-none">
                <QrCode className="w-10 h-10 text-blue-300" aria-hidden="true" />
                <p className="font-body text-body-sm max-w-xs">
                  {effectiveReadOnly ? (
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
          {!effectiveReadOnly && (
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

        {/* Recent Scans */}
        <section className="lg:col-span-6 flex flex-col gap-4">
          <div className="glass-panel rounded-md p-4 flex-1 flex flex-col gap-3">
            <h3 className="font-headline text-headline-sm text-on-surface">
              Recent Check-Ins
            </h3>
            {recentScans.length === 0 ? (
              <p className="font-body text-body-sm text-on-surface-muted">
                No check-ins recorded in this session yet.
              </p>
            ) : (
              <ul className="divide-y divide-border-footer">
                {recentScans.map((scan) => (
                  <li
                    key={getCheckInDedupKey(scan)}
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
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <div className="flex items-center gap-1.5">
                        {isDual && scan.recorded_session !== "single" && (
                          <span className="px-1.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-[10px] font-semibold uppercase">
                            {scan.recorded_session === "morning" ? "AM" : "PM"}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize ${
                            scan.status === "attended"
                              ? "bg-status-live-bg text-status-live"
                              : "bg-status-warning-bg text-status-warning"
                          }`}
                        >
                          {scan.status}
                        </span>
                      </div>
                      <time
                        dateTime={scan.recordedAt}
                        className="font-mono text-[11px] text-on-surface-muted tabular-nums"
                      >
                        {formatTime(scan.recordedAt)}
                      </time>
                    </div>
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
                  {!effectiveReadOnly && <th className="py-2.5 px-4 text-right">Action</th>}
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
                      {entry.roll_number && (
                        <div className="font-mono text-[11px] text-on-surface-muted">
                          {entry.roll_number}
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
                    {!effectiveReadOnly && (
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {isDual ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(entry.morning_scanned_at)}
                            onClick={() => {
                              unlockAudio();
                              handleScanResult(
                                { registration_id: entry.registration_id, session: "morning" },
                                "manual"
                              );
                            }}
                            className="btn-glass-tint min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-xl md:rounded font-label text-[12px] font-semibold"
                          >
                            {entry.morning_scanned_at ? "AM ✓" : "Mark AM"}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(entry.afternoon_scanned_at)}
                            onClick={() => {
                              unlockAudio();
                              handleScanResult(
                                { registration_id: entry.registration_id, session: "afternoon" },
                                "manual"
                              );
                            }}
                            className="btn-glass-tint min-h-[36px] md:min-h-[30px] px-2.5 py-1 rounded-xl md:rounded font-label text-[12px] font-semibold"
                          >
                            {entry.afternoon_scanned_at ? "PM ✓" : "Mark PM"}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={entry.status === "attended"}
                          onClick={() => {
                            unlockAudio();
                            handleScanResult(
                              { registration_id: entry.registration_id },
                              "manual"
                            );
                          }}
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
