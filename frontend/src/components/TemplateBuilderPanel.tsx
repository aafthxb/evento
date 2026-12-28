"use client";

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Download,
  FileText,
  GripVertical,
  Mail,
  Save,
  Upload,
  X,
} from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  templatesApi,
  type EventTemplatesResponse,
  type TemplateConfig,
  type TemplateFieldConfig,
} from "@/lib/api";
import {
  DEFAULT_QR_SIZE,
  MAX_QR_SIZE,
  MIN_QR_SIZE,
  resolveQrSize,
} from "@/lib/ticketPassRenderer";
import {
  PRESET_PALETTES,
  buildPresetArtworkSvg,
  buildSamplePrintDocumentHtml,
  getPresetChromeLabels,
} from "@/lib/templateArtwork";
import { prepareImageForUpload } from "@/lib/imageCompression";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  GENERAL_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";

type BuilderKind = "ticket" | "certificate";
type ResizeCorner = "nw" | "ne" | "sw" | "se";

const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 72;

const RESIZE_HANDLES: {
  corner: ResizeCorner;
  className: string;
  label: string;
}[] = [
  {
    corner: "nw",
    className: "-top-1.5 -left-1.5 cursor-nwse-resize",
    label: "Resize top-left corner",
  },
  {
    corner: "ne",
    className: "-top-1.5 -right-1.5 cursor-nesw-resize",
    label: "Resize top-right corner",
  },
  {
    corner: "sw",
    className: "-bottom-1.5 -left-1.5 cursor-nesw-resize",
    label: "Resize bottom-left corner",
  },
  {
    corner: "se",
    className: "-bottom-1.5 -right-1.5 cursor-nwse-resize",
    label: "Resize bottom-right corner",
  },
];

const PRESETS: { id: "collegiate" | "minimal" | "classic"; label: string }[] = [
  { id: "collegiate", label: "Collegiate" },
  { id: "minimal", label: "Minimal" },
  { id: "classic", label: "Classic" },
];

const COLOR_SWATCHES = ["#0F172A", "#1D4ED8", "#1E40AF", "#475569", "#15803D", "#B45309"];

const FONT_FAMILIES = ["Plus Jakarta Sans", "JetBrains Mono", "Georgia", "Arial"];

const SAMPLE_PROFILES = [
  {
    id: "sample-1",
    label: "Aafthab Rahman · Staff / Faculty",
    values: {
      attendee_name: "Aafthab Rahman",
      program_dept_year: "Teacher / Faculty · BCA",
      roll_number: "",
      competition_tier: "Coding Contest (Solo)",
    },
  },
  {
    id: "sample-2",
    label: "Fathima Hanna (Roll 12)",
    values: {
      attendee_name: "Fathima Hanna",
      program_dept_year: "UG · BCA · 2nd Year",
      roll_number: "12",
      competition_tier: "UI/UX Sprint (Team of 2)",
    },
  },
  {
    id: "sample-3",
    label: "Muhammed Shamil (Roll 7)",
    values: {
      attendee_name: "Muhammed Shamil",
      program_dept_year: "PG · Commerce · 1st Year",
      roll_number: "7",
      competition_tier: "Tech Quiz (Free)",
    },
  },
];

interface TemplateBuilderPanelProps {
  eventId: string;
  eventTitle: string;
  eventVenue: string;
  eventDateLabel: string;
  readOnly?: boolean;
}

export function TemplateBuilderPanel({
  eventId,
  eventTitle,
  eventVenue,
  eventDateLabel,
  readOnly = false,
}: TemplateBuilderPanelProps) {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);

  const [kind, setKind] = useState<BuilderKind>("ticket");
  const [data, setData] = useState<EventTemplatesResponse | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>("attendee_name");
  const [sampleId, setSampleId] = useState(SAMPLE_PROFILES[0].id);
  const [zoomMode, setZoomMode] = useState<"fit" | 0.5 | 0.75 | 1>("fit");
  const [availableViewportWidth, setAvailableViewportWidth] = useState<number>(0);
  const [activeDragKey, setActiveDragKey] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState(true);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<{
    ticket: string;
    cert: string;
  } | null>(null);

  const dragState = useRef<{
    key: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const resizeState = useRef<{
    key: string;
    corner: ResizeCorner;
    isQr: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origFontSize: number;
    origQrSize: number;
    chromeW: number;
    chromeH: number;
    align: "left" | "center" | "right";
  } | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    templatesApi
      .get(eventId)
      .then((res) => {
        setData(res);
        setSavedSnapshot({
          ticket: JSON.stringify(res.ticket_config_json),
          cert: JSON.stringify(res.cert_config_json),
        });
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : "Could not load templates.");
      })
      .finally(() => setLoading(false));
  }, [eventId]);

  const activeConfig: TemplateConfig | null = data
    ? kind === "ticket"
      ? data.ticket_config_json
      : data.cert_config_json
    : null;
  const activeBgUrl: string | null = data
    ? kind === "ticket"
      ? data.ticket_template_url
      : data.cert_template_url
    : null;

  useEffect(() => {
    const el = canvasViewportRef.current;
    if (!el) return;
    const measure = () => {
      const cs = window.getComputedStyle(el);
      const padX =
        (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      setAvailableViewportWidth(Math.max(0, el.clientWidth - padX));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading, activeConfig?.width]);

  const fitScale =
    activeConfig && availableViewportWidth > 0
      ? Math.min(1, availableViewportWidth / activeConfig.width)
      : 1;
  const zoom = zoomMode === "fit" ? fitScale : zoomMode;

  const isPdfBg = Boolean(activeBgUrl && /\.pdf(\?|$)/i.test(activeBgUrl));

  const isTicketDirty = Boolean(
    data && savedSnapshot && JSON.stringify(data.ticket_config_json) !== savedSnapshot.ticket
  );
  const isCertDirty = Boolean(
    data && savedSnapshot && JSON.stringify(data.cert_config_json) !== savedSnapshot.cert
  );
  const isDirty = isTicketDirty || isCertDirty;

  const updateActiveConfig = (updater: (cfg: TemplateConfig) => TemplateConfig) => {
    setData((prev) => {
      if (!prev) return prev;
      if (kind === "ticket") {
        return { ...prev, ticket_config_json: updater(prev.ticket_config_json) };
      }
      return { ...prev, cert_config_json: updater(prev.cert_config_json) };
    });
  };

  const updateField = (key: string, patch: Partial<TemplateFieldConfig>) => {
    updateActiveConfig((cfg) => ({
      ...cfg,
      fields: cfg.fields.map((f) => (f.key === key ? { ...f, ...patch } : f)),
    }));
  };

  const activeSample = SAMPLE_PROFILES.find((s) => s.id === sampleId) || SAMPLE_PROFILES[0];
  const resolvedValues: Record<string, string> = {
    event_title: eventTitle,
    attendee_name: activeSample.values.attendee_name,
    program_dept_year: activeSample.values.program_dept_year,
    roll_number: activeSample.values.roll_number,
    competition_tier: activeSample.values.competition_tier,
    date_venue: `${eventDateLabel} · ${eventVenue || "Campus"}`,
    issue_date: new Date().toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
    cert_id: `${BRAND.monogram}-CERT-2026-0842`,
    signature_seal: "Principal · Event Coordinator",
  };

  useEffect(() => {
    if (selectedKey === null) return;

    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || !workspaceRef.current) return;
      if (!workspaceRef.current.contains(target)) {
        setSelectedKey(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedKey(null);
      }
    };

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedKey]);

  const selectedField =
    selectedKey !== null
      ? activeConfig?.fields.find((f) => f.key === selectedKey) ?? null
      : null;

  const handleCanvasBackgroundPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (e.target === e.currentTarget) {
      setSelectedKey(null);
    }
  };

  const handlePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    field: TemplateFieldConfig
  ) => {
    e.stopPropagation();
    setSelectedKey(field.key);
    if (readOnly) return;
    dragState.current = {
      key: field.key,
      startX: e.clientX,
      startY: e.clientY,
      origX: field.x,
      origY: field.y,
    };
    setActiveDragKey(field.key);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizePointerDown = (
    e: ReactPointerEvent<HTMLSpanElement>,
    field: TemplateFieldConfig,
    corner: ResizeCorner
  ) => {
    e.stopPropagation();
    e.preventDefault();
    dragState.current = null;
    setSelectedKey(field.key);
    setActiveDragKey(field.key);
    if (!activeConfig || !canvasRef.current) return;

    const canvasRect = canvasRef.current.getBoundingClientRect();
    const fieldRect = e.currentTarget.parentElement?.getBoundingClientRect();
    const scaleX = activeConfig.width / canvasRect.width;
    const scaleY = activeConfig.height / canvasRect.height;

    const isQr = field.key === "qr_code";
    const origQrSize = resolveQrSize(field);
    const origW = fieldRect
      ? fieldRect.width * scaleX
      : isQr
        ? origQrSize + 28
        : 120;
    const origH = fieldRect
      ? fieldRect.height * scaleY
      : isQr
        ? origQrSize + 28
        : field.fontSize * 1.4;

    const chromeW = isQr
      ? Math.max(0, origW - origQrSize)
      : Math.min(origW * 0.5, 19 * scaleX);
    const chromeH = isQr
      ? Math.max(0, origH - origQrSize)
      : Math.min(origH * 0.5, 7 * scaleY);

    resizeState.current = {
      key: field.key,
      corner,
      isQr,
      startX: e.clientX,
      startY: e.clientY,
      origX: field.x,
      origY: field.y,
      origW,
      origH,
      origFontSize: field.fontSize,
      origQrSize,
      chromeW,
      chromeH,
      align: field.align,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!activeConfig || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const scaleX = activeConfig.width / rect.width;
    const scaleY = activeConfig.height / rect.height;

    const rState = resizeState.current;
    if (rState) {
      const dx = (e.clientX - rState.startX) * scaleX;
      const dy = (e.clientY - rState.startY) * scaleY;
      const signX = rState.corner === "ne" || rState.corner === "se" ? 1 : -1;
      const signY = rState.corner === "sw" || rState.corner === "se" ? 1 : -1;
      const ax = rState.align === "center" ? 0.5 : rState.align === "right" ? 1 : 0;

      const origLeft = rState.origX - ax * rState.origW;
      const origRight = origLeft + rState.origW;
      const origTop = rState.origY;
      const origBottom = rState.origY + rState.origH;

      if (rState.isQr) {
        const delta = (signX * dx + signY * dy) / 2;
        let rawSize = rState.origQrSize + delta;
        rawSize = snapToGrid ? Math.round(rawSize / 10) * 10 : Math.round(rawSize);

        const maxByX =
          signX > 0
            ? activeConfig.width - origLeft - rState.chromeW
            : origRight - rState.chromeW;
        const maxByY =
          signY > 0
            ? activeConfig.height - origTop - rState.chromeH
            : origBottom - rState.chromeH;
        const maxQr = Math.max(
          MIN_QR_SIZE,
          Math.min(MAX_QR_SIZE, Math.floor(maxByX), Math.floor(maxByY))
        );
        const nextQrSize = Math.max(MIN_QR_SIZE, Math.min(maxQr, rawSize));
        const newW = nextQrSize + rState.chromeW;
        const newH = nextQrSize + rState.chromeH;
        const nextLeft = signX > 0 ? origLeft : origRight - newW;
        const nextTop = signY > 0 ? origTop : origBottom - newH;
        const nextX = Math.max(0, Math.min(activeConfig.width, Math.round(nextLeft + ax * newW)));
        const nextY = Math.max(0, Math.min(activeConfig.height, Math.round(nextTop)));

        updateField(rState.key, { qrSize: nextQrSize, x: nextX, y: nextY });
      } else {
        const rx = (rState.origW + signX * dx) / Math.max(1, rState.origW);
        const ry = (rState.origH + signY * dy) / Math.max(1, rState.origH);
        const ratio = (rx + ry) / 2;
        const textW = Math.max(1, rState.origW - rState.chromeW);
        const textH = Math.max(1, rState.origH - rState.chromeH);

        const maxWAllowed = signX > 0 ? activeConfig.width - origLeft : origRight;
        const maxHAllowed = signY > 0 ? activeConfig.height - origTop : origBottom;
        const maxRatioX =
          maxWAllowed > rState.chromeW ? (maxWAllowed - rState.chromeW) / textW : 1;
        const maxRatioY =
          maxHAllowed > rState.chromeH ? (maxHAllowed - rState.chromeH) / textH : 1;
        const maxAllowedRatio = Math.max(1, Math.min(maxRatioX, maxRatioY));
        const maxFont = Math.max(
          MIN_FONT_SIZE,
          Math.min(MAX_FONT_SIZE, Math.floor(rState.origFontSize * maxAllowedRatio))
        );
        const nextFontSize = Math.max(
          MIN_FONT_SIZE,
          Math.min(maxFont, Math.round(rState.origFontSize * ratio))
        );
        const actualRatio = nextFontSize / Math.max(1, rState.origFontSize);
        const newW = rState.chromeW + textW * actualRatio;
        const newH = rState.chromeH + textH * actualRatio;
        const nextLeft = signX > 0 ? origLeft : origRight - newW;
        const nextTop = signY > 0 ? origTop : origBottom - newH;
        const nextX = Math.max(0, Math.min(activeConfig.width, Math.round(nextLeft + ax * newW)));
        const nextY = Math.max(0, Math.min(activeConfig.height, Math.round(nextTop)));

        updateField(rState.key, { fontSize: nextFontSize, x: nextX, y: nextY });
      }
      return;
    }

    const state = dragState.current;
    if (!state) return;
    let nextX = Math.round(state.origX + (e.clientX - state.startX) * scaleX);
    let nextY = Math.round(state.origY + (e.clientY - state.startY) * scaleY);
    if (snapToGrid) {
      nextX = Math.round(nextX / 10) * 10;
      nextY = Math.round(nextY / 10) * 10;
    }
    const minFieldY =
      kind === "ticket" && !activeBgUrl && !isPdfBg ? 36 : 0;
    nextX = Math.max(0, Math.min(activeConfig.width, nextX));
    nextY = Math.max(minFieldY, Math.min(activeConfig.height, nextY));
    updateField(state.key, { x: nextX, y: nextY });
  };

  const handlePointerUp = () => {
    dragState.current = null;
    resizeState.current = null;
    setActiveDragKey(null);
  };

  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await templatesApi.update(eventId, {
        ticket_template_url: data.ticket_template_url,
        ticket_config_json: data.ticket_config_json,
        cert_template_url: data.cert_template_url,
        cert_config_json: data.cert_config_json,
      });
      setData(updated);
      setSavedSnapshot({
        ticket: JSON.stringify(updated.ticket_config_json),
        cert: JSON.stringify(updated.cert_config_json),
      });
      toast.success("Template layout saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save template.");
    } finally {
      setSaving(false);
    }
  };

  const handleUploadBg = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const prepared = await prepareImageForUpload(file, {
      kind: "general",
      maxDimension: 2000,
      alwaysCompress: false,
    });
    if ("error" in prepared) {
      setError(prepared.error);
      return;
    }
    setUploading(true);
    try {
      const res = await templatesApi.uploadBackground(eventId, kind, prepared.file);
      setData((prev) =>
        prev
          ? kind === "ticket"
            ? { ...prev, ticket_template_url: res.url }
            : { ...prev, cert_template_url: res.url }
          : prev
      );
      toast.success(`Background uploaded (${res.storage_backend}).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to upload background.");
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveBg = async () => {
    setData((prev) =>
      prev
        ? kind === "ticket"
          ? { ...prev, ticket_template_url: null }
          : { ...prev, cert_template_url: null }
        : prev
    );
    try {
      await templatesApi.update(
        eventId,
        kind === "ticket" ? { ticket_template_url: null } : { cert_template_url: null }
      );
      toast.success("Background artwork removed.");
    } catch {
      // ignore local fallback
    }
  };

  const handleSendTestEmail = async () => {
    setError(null);
    try {
      const res = await templatesApi.preview(eventId, {
        kind,
        send_test_email: true,
      });
      if (res.email_sent) {
        toast.success(res.email_detail || "Test email sent.");
      } else {
        toast.info(
          res.email_detail ||
            "Outbound test emails are disabled. Preview tickets and certificates directly in-app."
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to preview template email.");
    }
  };

  const handlePrintSample = () => {
    if (!activeConfig) return;
    const win = window.open("", "_blank", "width=960,height=680");
    if (!win) return;
    const qrSvgEl = canvasRef.current?.querySelector('[data-qr-svg="true"] svg');
    let qrSvgMarkup: string | null = null;
    if (qrSvgEl) {
      const cloned = qrSvgEl.cloneNode(true) as SVGElement;
      if (!cloned.getAttribute("xmlns")) {
        cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      }
      cloned.setAttribute("width", "100%");
      cloned.setAttribute("height", "100%");
      qrSvgMarkup = new XMLSerializer().serializeToString(cloned);
    }
    const html = buildSamplePrintDocumentHtml({
      kind,
      config: activeConfig,
      bgUrl: activeBgUrl,
      isPdfBg,
      resolvedValues,
      qrSvgMarkup,
      brandName: BRAND.name,
    });
    win.document.write(html);
    win.document.close();
  };

  if (loading || !activeConfig) {
    return (
      <div className="glass-panel rounded-md p-8 text-center font-body text-body-md text-on-surface-muted">
        {error || "Loading Ticket & Certificate Builder..."}
      </div>
    );
  }

  const activePalette = PRESET_PALETTES[kind][activeConfig.preset];
  const hasImageBg = Boolean(activeBgUrl && !isPdfBg);
  const presetArtworkSvg =
    !hasImageBg || activeConfig.showPresetOverlay
      ? buildPresetArtworkSvg({
          kind,
          preset: activeConfig.preset,
          width: activeConfig.width,
          height: activeConfig.height,
          overlayOnly: hasImageBg,
          idPrefix: `${hasImageBg ? "live-overlay" : "live"}-${kind}`,
        })
      : null;
  const chromeLabels = hasImageBg
    ? []
    : getPresetChromeLabels(
        kind,
        activeConfig.preset,
        activeConfig.width,
        activeConfig.height,
        BRAND.name
      );
  const ticketHeaderSafeTop = kind === "ticket" && !hasImageBg && !isPdfBg ? 36 : 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Top Action Strip */}
      <div className="glass-panel rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <SlidingTabs
          ariaLabel="Template type"
          value={kind}
          onChange={(tab) => {
            setKind(tab);
            setSelectedKey("attendee_name");
            setZoomMode("fit");
          }}
          activeTextClassName="text-primary font-semibold"
          options={[
            { value: "ticket", label: "Ticket Template" },
            { value: "certificate", label: "Certificate Template" },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 font-label text-label-sm text-on-surface-muted">
            <span className="hidden sm:inline">Preview:</span>
            <select
              value={sampleId}
              onChange={(e) => setSampleId(e.target.value)}
              className="h-8 px-2 rounded glass-input font-body text-body-sm text-on-surface"
            >
              {SAMPLE_PROFILES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={handlePrintSample}
            className="h-8 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary inline-flex items-center gap-1 transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Sample PDF</span>
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={handleSendTestEmail}
                className="h-8 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary inline-flex items-center gap-1 transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
              >
                <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Test Email</span>
              </button>
              {!readOnly && isDirty && (
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-status-warning-bg text-status-warning font-label text-[11px] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-status-warning" aria-hidden="true" />
                  <span className="hidden sm:inline">Unsaved changes</span>
                </span>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className={`h-8 px-3.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-60 transition-all duration-150 active:scale-[0.98] hover:-translate-y-px ${
                  isDirty ? "ring-2 ring-primary/35 ring-offset-1 ring-offset-surface" : ""
                }`}
              >
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{saving ? "Saving..." : "Save"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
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

      {/* 65/35 Split Workspace */}
      <div
        ref={workspaceRef}
        className="grid grid-cols-1 lg:grid-cols-[65fr_35fr] gap-5 items-start"
      >
        {/* Left: Live Dotted-Grid Canvas */}
        <div className="glass-panel rounded-md overflow-hidden flex flex-col min-w-0">
          <div
            ref={canvasViewportRef}
            onPointerDown={handleCanvasBackgroundPointerDown}
            className={`p-3 sm:p-6 bg-surface-subtle/60 flex items-center min-w-0 min-h-0 sm:min-h-[440px] ${
              zoomMode === "fit" ? "overflow-hidden" : "overflow-x-auto overflow-y-hidden"
            }`}
            style={{
              backgroundImage: "radial-gradient(#93C5FD 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          >
            {/* Explicit scaled layout wrapper prevents clipping and dead scroll space */}
            <div
              style={{
                width: activeConfig.width * zoom,
                height: activeConfig.height * zoom,
              }}
              className="mx-auto relative shrink-0"
            >
              <div
                ref={canvasRef}
                onPointerDown={handleCanvasBackgroundPointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{
                  width: activeConfig.width,
                  height: activeConfig.height,
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  position: "relative",
                  backgroundColor: activePalette.backgroundColor,
                }}
                className="rounded-sm overflow-hidden select-none shadow-[0_12px_32px_rgba(15,23,42,0.12)]"
              >
                {/* Custom uploaded background image base layer */}
                {hasImageBg && activeBgUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={activeBgUrl}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                  />
                )}

                {/* Preset artwork SVG (full layer when no custom image, or subtle frame overlay when toggled on) */}
                {presetArtworkSvg && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full pointer-events-none select-none"
                    dangerouslySetInnerHTML={{ __html: presetArtworkSvg }}
                  />
                )}

                {isPdfBg && (
                  <div className="absolute inset-0 flex items-center justify-center bg-surface/60 text-on-surface-muted font-body text-body-sm gap-2 pointer-events-none">
                    <FileText className="w-5 h-5 text-primary" />
                    <span>PDF background uploaded (renders on export)</span>
                  </div>
                )}

                {/* Dedicated non-interactive header/chrome slot separated from draggable fields */}
                {chromeLabels.length > 0 && (
                  <div
                    data-layer="template-header-slot"
                    aria-hidden="true"
                    className="absolute inset-0 pointer-events-none select-none z-10 overflow-hidden"
                  >
                    {chromeLabels.map((label) => {
                      const labelTransform =
                        label.align === "center"
                          ? "translateX(-50%)"
                          : label.align === "right"
                            ? "translateX(-100%)"
                            : "none";
                      return (
                        <div
                          key={label.id}
                          className="absolute whitespace-nowrap leading-tight"
                          style={{
                            left: label.x,
                            top: label.y,
                            transform: labelTransform,
                            fontFamily: `"${label.fontFamily}", sans-serif`,
                            fontSize: label.fontSize,
                            fontWeight: label.fontWeight,
                            fontStyle: label.fontStyle || "normal",
                            color: label.color,
                            textAlign: label.align,
                            letterSpacing: label.letterSpacing,
                          }}
                        >
                          {label.text}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Separate Draggable Dynamic Fields Layer */}
                <div
                  data-layer="template-fields-layer"
                  className="absolute inset-0 z-20 pointer-events-none"
                >
                  {activeConfig.fields
                    .filter((field) => field.enabled)
                    .map((field) => {
                      const rawVal =
                        resolvedValues[field.key] ??
                        (field.key === "register_no" ? resolvedValues.roll_number : undefined) ??
                        field.placeholder ??
                        field.label;
                      const hiddenEmptyReg =
                        (field.key === "roll_number" || field.key === "register_no") &&
                        !String(rawVal || "").trim();
                      const isSelected = selectedKey === field.key;
                      if (hiddenEmptyReg && !isSelected) return null;
                      const isDraggingThis = activeDragKey === field.key;
                      const transform =
                        field.align === "center"
                          ? "translateX(-50%)"
                          : field.align === "right"
                            ? "translateX(-100%)"
                            : "none";
                      const safeTop = Math.max(field.y, ticketHeaderSafeTop);

                      return (
                        <div
                          key={field.key}
                          onPointerDown={(e) => handlePointerDown(e, field)}
                          style={{
                            position: "absolute",
                            left: field.x,
                            top: safeTop,
                            transform,
                            fontFamily: `"${field.fontFamily}", sans-serif`,
                            fontSize: field.fontSize,
                            fontWeight: field.fontWeight,
                            color: field.color,
                            textAlign: field.align,
                            touchAction: isDraggingThis ? "none" : "auto",
                          }}
                          className={`pointer-events-auto ${readOnly ? "cursor-default" : "cursor-move"} px-2 py-0.5 rounded-sm transition-shadow ${
                            isSelected
                              ? "border-[1.5px] border-primary bg-primary-container/25 z-20"
                              : "border border-dashed border-transparent hover:border-border-strong z-10"
                          } ${hiddenEmptyReg ? "opacity-45" : ""}`}
                        >
                          {isSelected && (
                            <>
                              <span className="absolute -top-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-sm bg-on-surface text-surface font-mono text-[9px] whitespace-nowrap pointer-events-none">
                                {field.label} · X:{field.x} Y:{field.y} ·{" "}
                                {field.key === "qr_code"
                                  ? `${resolveQrSize(field)}px`
                                  : `${field.fontSize}px`}
                              </span>
                              {!readOnly &&
                                RESIZE_HANDLES.map((handle) => (
                                  <span
                                    key={handle.corner}
                                    role="slider"
                                    aria-label={handle.label}
                                    aria-valuenow={
                                      field.key === "qr_code"
                                        ? resolveQrSize(field)
                                        : field.fontSize
                                    }
                                    aria-valuemin={
                                      field.key === "qr_code" ? MIN_QR_SIZE : MIN_FONT_SIZE
                                    }
                                    aria-valuemax={
                                      field.key === "qr_code" ? MAX_QR_SIZE : MAX_FONT_SIZE
                                    }
                                    onPointerDown={(e) =>
                                      handleResizePointerDown(e, field, handle.corner)
                                    }
                                    className={`absolute ${handle.className} w-2.5 h-2.5 bg-surface border-[1.5px] border-primary z-30 before:content-[''] before:absolute before:-inset-1.5`}
                                    style={{
                                      touchAction: isDraggingThis ? "none" : "auto",
                                    }}
                                  />
                                ))}
                            </>
                          )}
                          {field.key === "qr_code" ? (
                            <div
                              data-qr-svg="true"
                              className={`p-2 bg-white border rounded-md shadow-[0_2px_8px_rgba(15,23,42,0.06)] ${
                                kind === "ticket" && activeConfig.preset === "classic"
                                  ? "border-[#D6C5A7]"
                                  : kind === "ticket" && activeConfig.preset === "collegiate"
                                    ? "border-[#BFDBFE]"
                                    : "border-slate-200/90"
                              }`}
                            >
                              <QRCodeSVG
                                value={`SAMPLE-${eventId}`}
                                size={resolveQrSize(field)}
                              />
                            </div>
                          ) : hiddenEmptyReg ? (
                            <span className="text-[11px] font-mono">(auto-hidden if empty)</span>
                          ) : (
                            <span className="whitespace-nowrap leading-tight block">{rawVal}</span>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          </div>

          <div className="px-4 py-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface/60 p-0.5">
              {(["fit", 0.5, 0.75, 1] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoomMode(z)}
                  className={`px-2 py-0.5 rounded-sm font-mono text-mono-sm ${
                    zoomMode === z ? "bg-surface text-primary border border-border-subtle" : "text-on-surface-muted"
                  }`}
                >
                  {z === "fit"
                    ? zoomMode === "fit"
                      ? `Fit (${Math.round(zoom * 100)}%)`
                      : "Fit"
                    : `${Math.round(z * 100)}%`}
                </button>
              ))}
            </div>
            <label
              className={`inline-flex items-center gap-2 font-label text-label-sm text-on-surface-secondary ${
                readOnly ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
              }`}
            >
              <input
                type="checkbox"
                checked={snapToGrid}
                disabled={readOnly}
                onChange={(e) => setSnapToGrid(e.target.checked)}
                className="rounded border-border-strong text-primary focus:ring-primary"
              />
              <span>Snap to 10px grid</span>
            </label>
          </div>
        </div>

        {/* Right: Inspector */}
        <aside className="glass-panel rounded-md p-4 flex flex-col gap-4">
          {/* Background Artwork */}
          <div className="flex flex-col gap-2.5">
            <h3 className="font-headline text-label-lg text-on-surface">Background Artwork</h3>
            <div className="grid grid-cols-3 gap-2">
              {PRESETS.map((p) => {
                const sw = PRESET_PALETTES[kind][p.id];
                const isActive = activeConfig.preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={readOnly}
                    aria-pressed={isActive}
                    onClick={() =>
                      updateActiveConfig((cfg) => ({
                        ...cfg,
                        preset: p.id,
                        background_color: sw.backgroundColor,
                        accent_color: sw.accentColor,
                      }))
                    }
                    className={`h-11 px-1.5 rounded font-label text-[11px] flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-70 disabled:cursor-not-allowed ${
                      isActive
                        ? "border-2 border-primary bg-primary-container/50 text-primary font-semibold"
                        : "border border-border-subtle bg-surface/70 text-on-surface-secondary hover:border-border-strong"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-8 h-1.5 rounded-full overflow-hidden flex border border-black/10"
                    >
                      <span
                        className="flex-1"
                        style={{ backgroundColor: sw.accentColor }}
                      />
                      <span
                        className="flex-1"
                        style={{ backgroundColor: sw.secondaryColor }}
                      />
                      <span
                        className="flex-1"
                        style={{ backgroundColor: sw.backgroundColor }}
                      />
                    </span>
                    <span>{p.label}</span>
                  </button>
                );
              })}
            </div>

            {!readOnly && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={IMAGE_UPLOAD_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    handleUploadBg(file);
                  }}
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="border border-dashed border-border-strong rounded bg-surface/60 p-3 flex flex-col items-center text-center gap-1 hover:border-primary transition-colors"
                >
                  <Upload className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span className="font-label text-label-sm text-on-surface">
                    {uploading ? "Uploading..." : "Upload Custom Background"}
                  </span>
                  <span className="font-body text-[10px] text-on-surface-muted">
                    {ALLOWED_IMAGE_FORMAT_LABEL} · max {GENERAL_IMAGE_MAX_LABEL}
                  </span>
                </button>
              </>
            )}

            {activeBgUrl && (
              <div className="flex flex-col gap-2">
                <div className="border border-border-subtle rounded bg-surface/70 p-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isPdfBg ? (
                      <FileText className="w-6 h-6 text-primary shrink-0" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={activeBgUrl}
                        alt="Uploaded background"
                        className="w-9 h-6 rounded-sm object-cover border border-border-subtle shrink-0"
                      />
                    )}
                    <span className="font-mono text-[11px] text-on-surface truncate">
                      Custom artwork
                    </span>
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="font-label text-[11px] text-primary hover:underline"
                      >
                        Replace
                      </button>
                      <button
                        type="button"
                        onClick={handleRemoveBg}
                        className="font-label text-[11px] text-status-danger hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
                <label
                  className={`inline-flex items-center gap-2 px-1 font-label text-[11px] text-on-surface-secondary ${
                    readOnly ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(activeConfig.showPresetOverlay)}
                    disabled={readOnly}
                    onChange={(e) =>
                      updateActiveConfig((cfg) => ({
                        ...cfg,
                        showPresetOverlay: e.target.checked,
                      }))
                    }
                    className="rounded border-border-strong text-primary focus:ring-primary"
                  />
                  <span>Subtle preset frame overlay</span>
                </label>
              </div>
            )}
          </div>

          <hr className="border-t border-border-footer" />

          {/* Dynamic Fields */}
          <div className="flex flex-col gap-1.5">
            <h3 className="font-headline text-label-lg text-on-surface">Dynamic Fields</h3>
            <div className="flex flex-col gap-1">
              {activeConfig.fields.map((f) => {
                const active = selectedKey === f.key;
                return (
                  <div
                    key={f.key}
                    onClick={() => setSelectedKey(f.key)}
                    className={`flex items-center justify-between px-2 py-1.5 rounded cursor-pointer transition-colors ${
                      active
                        ? "bg-primary-container text-primary"
                        : "hover:bg-surface-subtle/60 text-on-surface"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <GripVertical className="w-3.5 h-3.5 shrink-0 opacity-60" aria-hidden="true" />
                      <span className="font-label text-label-sm truncate">{f.label}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={f.enabled}
                      disabled={readOnly}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateField(f.key, { enabled: e.target.checked })}
                      aria-label={`Toggle ${f.label}`}
                      className="rounded border-border-strong text-primary focus:ring-primary disabled:opacity-60"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {selectedField && (
            <>
              <hr className="border-t border-border-footer" />

              {/* Selected Field Inspector */}
              <fieldset disabled={readOnly} className="flex flex-col gap-3">
                <h3 className="font-headline text-label-lg text-on-surface truncate">
                  {selectedField.label}
                </h3>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">X (px)</span>
                    <input
                      type="number"
                      value={selectedField.x}
                      onChange={(e) => updateField(selectedField.key, { x: Number(e.target.value) })}
                      className="h-8 px-2 rounded glass-input font-mono text-mono-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">Y (px)</span>
                    <input
                      type="number"
                      value={selectedField.y}
                      onChange={(e) => updateField(selectedField.key, { y: Number(e.target.value) })}
                      className="h-8 px-2 rounded glass-input font-mono text-mono-sm"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">Font</span>
                    <select
                      value={selectedField.fontFamily}
                      onChange={(e) =>
                        updateField(selectedField.key, { fontFamily: e.target.value })
                      }
                      className="h-8 px-2 rounded glass-input font-body text-body-sm"
                    >
                      {FONT_FAMILIES.map((ff) => (
                        <option key={ff} value={ff}>
                          {ff}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedField.key === "qr_code" ? (
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-[11px] text-on-surface-muted">
                        QR Size (px)
                      </span>
                      <input
                        type="number"
                        min={MIN_QR_SIZE}
                        max={MAX_QR_SIZE}
                        value={selectedField.qrSize ?? DEFAULT_QR_SIZE}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          if (Number.isFinite(raw)) {
                            updateField(selectedField.key, { qrSize: raw });
                          }
                        }}
                        onBlur={(e) => {
                          const raw = Number(e.target.value);
                          const clamped = Number.isFinite(raw)
                            ? Math.round(Math.max(MIN_QR_SIZE, Math.min(MAX_QR_SIZE, raw)))
                            : DEFAULT_QR_SIZE;
                          updateField(selectedField.key, { qrSize: clamped });
                        }}
                        className="h-8 px-2 rounded glass-input font-mono text-mono-sm"
                      />
                    </label>
                  ) : (
                    <label className="flex flex-col gap-1">
                      <span className="font-label text-[11px] text-on-surface-muted">
                        Size (px)
                      </span>
                      <input
                        type="number"
                        min={MIN_FONT_SIZE}
                        max={MAX_FONT_SIZE}
                        value={selectedField.fontSize}
                        onChange={(e) => {
                          const raw = Number(e.target.value);
                          if (Number.isFinite(raw)) {
                            updateField(selectedField.key, { fontSize: raw });
                          }
                        }}
                        onBlur={(e) => {
                          const raw = Number(e.target.value);
                          const clamped = Number.isFinite(raw)
                            ? Math.round(Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, raw)))
                            : selectedField.fontSize;
                          updateField(selectedField.key, { fontSize: clamped });
                        }}
                        className="h-8 px-2 rounded glass-input font-mono text-mono-sm"
                      />
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">Weight</span>
                    <select
                      value={selectedField.fontWeight}
                      onChange={(e) =>
                        updateField(selectedField.key, { fontWeight: e.target.value })
                      }
                      className="h-8 px-2 rounded glass-input font-body text-body-sm"
                    >
                      <option value="400">Regular</option>
                      <option value="500">Medium</option>
                      <option value="600">Semibold</option>
                      <option value="700">Bold</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">Align</span>
                    <select
                      value={selectedField.align}
                      onChange={(e) =>
                        updateField(selectedField.key, {
                          align: e.target.value as "left" | "center" | "right",
                        })
                      }
                      className="h-8 px-2 rounded glass-input font-body text-body-sm"
                    >
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                    </select>
                  </label>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-[11px] text-on-surface-muted">Color</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        disabled={readOnly}
                        aria-label={`Color ${swatch}`}
                        onClick={() => updateField(selectedField.key, { color: swatch })}
                        style={{ backgroundColor: swatch }}
                        className={`w-6 h-6 rounded-full border-2 disabled:opacity-70 disabled:cursor-not-allowed ${
                          selectedField.color === swatch
                            ? "border-primary ring-2 ring-primary/30"
                            : "border-white"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </fieldset>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
