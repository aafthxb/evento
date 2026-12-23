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
} from "lucide-react";

import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { BRAND } from "@/config/brand";
import {
  ApiError,
  templatesApi,
  type EventTemplatesResponse,
  type TemplateConfig,
  type TemplateFieldConfig,
} from "@/lib/api";

type BuilderKind = "ticket" | "certificate";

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
    label: "Aafthab Rahman (No Roll Number)",
    values: {
      attendee_name: "Aafthab Rahman",
      program_dept_year: "UG · BCA · 3rd Year",
      register_no: "",
      competition_tier: "Coding Contest (Solo)",
    },
  },
  {
    id: "sample-2",
    label: "Fathima Hanna (WMAYBCA019)",
    values: {
      attendee_name: "Fathima Hanna",
      program_dept_year: "UG · BCA · 2nd Year",
      register_no: "WMAYBCA019",
      competition_tier: "UI/UX Sprint (Team of 2)",
    },
  },
  {
    id: "sample-3",
    label: "Muhammed Shamil (WMAYCOM042)",
    values: {
      attendee_name: "Muhammed Shamil",
      program_dept_year: "PG · Commerce · 1st Year",
      register_no: "WMAYCOM042",
      competition_tier: "Tech Quiz (Free)",
    },
  },
];

interface TemplateBuilderPanelProps {
  eventId: string;
  eventTitle: string;
  eventVenue: string;
  eventDateLabel: string;
}

export function TemplateBuilderPanel({
  eventId,
  eventTitle,
  eventVenue,
  eventDateLabel,
}: TemplateBuilderPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const [kind, setKind] = useState<BuilderKind>("ticket");
  const [data, setData] = useState<EventTemplatesResponse | null>(null);
  const [selectedKey, setSelectedKey] = useState<string>("attendee_name");
  const [sampleId, setSampleId] = useState(SAMPLE_PROFILES[0].id);
  const [zoom, setZoom] = useState<0.75 | 1>(1);
  const [snapToGrid, setSnapToGrid] = useState(true);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dragState = useRef<{
    key: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    templatesApi
      .get(eventId)
      .then((res) => {
        setData(res);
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

  const isPdfBg = Boolean(activeBgUrl && /\.pdf(\?|$)/i.test(activeBgUrl));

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
    register_no: activeSample.values.register_no,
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

  const selectedField =
    activeConfig?.fields.find((f) => f.key === selectedKey) ||
    activeConfig?.fields[0] ||
    null;

  const handlePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    field: TemplateFieldConfig
  ) => {
    e.stopPropagation();
    setSelectedKey(field.key);
    dragState.current = {
      key: field.key,
      startX: e.clientX,
      startY: e.clientY,
      origX: field.x,
      origY: field.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (!state || !activeConfig || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const scaleX = activeConfig.width / rect.width;
    const scaleY = activeConfig.height / rect.height;
    let nextX = Math.round(state.origX + (e.clientX - state.startX) * scaleX);
    let nextY = Math.round(state.origY + (e.clientY - state.startY) * scaleY);
    if (snapToGrid) {
      nextX = Math.round(nextX / 10) * 10;
      nextY = Math.round(nextY / 10) * 10;
    }
    nextX = Math.max(0, Math.min(activeConfig.width, nextX));
    nextY = Math.max(0, Math.min(activeConfig.height, nextY));
    updateField(state.key, { x: nextX, y: nextY });
  };

  const handlePointerUp = () => {
    dragState.current = null;
  };

  const handleSave = async () => {
    if (!data) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await templatesApi.update(eventId, {
        ticket_template_url: data.ticket_template_url,
        ticket_config_json: data.ticket_config_json,
        cert_template_url: data.cert_template_url,
        cert_config_json: data.cert_config_json,
      });
      setData(updated);
      setNotice("Template layout saved.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save template.");
    } finally {
      setSaving(false);
    }
  };

  const handleUploadBg = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await templatesApi.uploadBackground(eventId, kind, file);
      setData((prev) =>
        prev
          ? kind === "ticket"
            ? { ...prev, ticket_template_url: res.url }
            : { ...prev, cert_template_url: res.url }
          : prev
      );
      setNotice(`Background uploaded (${res.storage_backend}).`);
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
      setNotice("Background artwork removed.");
    } catch {
      // ignore local fallback
    }
  };

  const handleSendTestEmail = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await templatesApi.preview(eventId, {
        kind,
        send_test_email: true,
      });
      setNotice(res.email_detail || "Test email preview triggered.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to send test email.");
    }
  };

  const handlePrintSample = () => {
    if (!activeConfig) return;
    const win = window.open("", "_blank", "width=900,height=650");
    if (!win) return;
    const fieldsHtml = activeConfig.fields
      .filter((f) => f.enabled)
      .map((f) => {
        const val = resolvedValues[f.key] ?? f.placeholder ?? f.label;
        if (!val && f.key === "register_no") return "";
        const transform =
          f.align === "center"
            ? "translateX(-50%)"
            : f.align === "right"
              ? "translateX(-100%)"
              : "none";
        return `<div style="position:absolute;left:${f.x}px;top:${f.y}px;transform:${transform};font-family:'${f.fontFamily}',sans-serif;font-size:${f.fontSize}px;font-weight:${f.fontWeight};color:${f.color};text-align:${f.align};white-space:nowrap;">${
          f.key === "qr_code" ? "[QR PASS]" : val
        }</div>`;
      })
      .join("");
    win.document.write(`
      <!doctype html><html><head><title>${BRAND.name} ${kind} Preview</title></head>
      <body style="margin:24px;display:flex;justify-content:center;background:#EAF2FF;">
        <div style="position:relative;width:${activeConfig.width}px;height:${activeConfig.height}px;background:#F8FBFF;border:2px solid #93C5FD;overflow:hidden;${
          activeBgUrl && !isPdfBg ? `background-image:url('${activeBgUrl}');background-size:cover;background-position:center;` : ""
        }">${fieldsHtml}</div>
        <script>window.onload=()=>window.print();</script>
      </body></html>
    `);
    win.document.close();
  };

  if (loading || !activeConfig) {
    return (
      <div className="glass-panel rounded-md p-8 text-center font-body text-body-md text-on-surface-muted">
        {error || "Loading Ticket & Certificate Builder..."}
      </div>
    );
  }

  const presetClasses =
    activeConfig.preset === "collegiate"
      ? "border-2 border-border-strong bg-surface"
      : activeConfig.preset === "classic"
        ? "border-2 border-primary/40 bg-surface-canvas"
        : "border border-border-subtle bg-white";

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
          <button
            type="button"
            onClick={handleSendTestEmail}
            className="h-8 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary inline-flex items-center gap-1 transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
          >
            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Test Email</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="h-8 px-3.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-60 transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{saving ? "Saving..." : "Save"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2 rounded bg-status-danger-bg text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="px-4 py-2 rounded bg-status-live-bg text-status-live font-body text-body-sm"
        >
          {notice}
        </div>
      )}

      {/* 65/35 Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[65fr_35fr] gap-5 items-start">
        {/* Left: Live Dotted-Grid Canvas */}
        <div className="glass-panel rounded-md overflow-hidden flex flex-col">
          <div
            className="p-5 sm:p-6 bg-surface-subtle/60 flex items-center justify-center overflow-auto min-h-[440px]"
            style={{
              backgroundImage: "radial-gradient(#93C5FD 1px, transparent 1px)",
              backgroundSize: "16px 16px",
            }}
          >
            <div
              ref={canvasRef}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              style={{
                width: activeConfig.width * zoom,
                height: activeConfig.height * zoom,
                position: "relative",
                flexShrink: 0,
                backgroundImage:
                  activeBgUrl && !isPdfBg ? `url(${activeBgUrl})` : undefined,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }}
              className={`rounded-sm overflow-hidden select-none shadow-[0_12px_32px_rgba(29,78,216,0.12)] ${presetClasses}`}
            >
              {/* Decorative Preset Frame */}
              {activeConfig.preset === "collegiate" && !activeBgUrl && (
                <div className="absolute inset-3 border border-primary/25 pointer-events-none" />
              )}
              {activeConfig.preset === "classic" && !activeBgUrl && (
                <div className="absolute inset-2 border-4 border-double border-primary/25 pointer-events-none" />
              )}
              {isPdfBg && (
                <div className="absolute inset-0 flex items-center justify-center bg-surface/60 text-on-surface-muted font-body text-body-sm gap-2 pointer-events-none">
                  <FileText className="w-5 h-5 text-primary" />
                  <span>PDF background uploaded (renders on export)</span>
                </div>
              )}

              {/* Subtle Brand Header on Empty Preset */}
              {!activeBgUrl && (
                <div className="absolute top-4 left-6 pointer-events-none">
                  <span className="font-label text-[10px] tracking-wider uppercase text-primary">
                    {BRAND.name} · {kind === "ticket" ? "Entry Pass" : "Certificate"}
                  </span>
                </div>
              )}

              {/* Draggable Dynamic Fields */}
              {activeConfig.fields
                .filter((field) => field.enabled)
                .map((field) => {
                  const rawVal = resolvedValues[field.key] ?? field.placeholder ?? field.label;
                  const hiddenEmptyReg = field.key === "register_no" && !rawVal;
                  const isSelected = selectedKey === field.key;
                  const transform =
                    field.align === "center"
                      ? "translateX(-50%)"
                      : field.align === "right"
                        ? "translateX(-100%)"
                        : "none";

                  return (
                    <div
                      key={field.key}
                      onPointerDown={(e) => handlePointerDown(e, field)}
                      style={{
                        position: "absolute",
                        left: field.x * zoom,
                        top: field.y * zoom,
                        transform,
                        fontFamily: `"${field.fontFamily}", sans-serif`,
                        fontSize: field.fontSize * zoom,
                        fontWeight: field.fontWeight,
                        color: field.color,
                        textAlign: field.align,
                        touchAction: "none",
                      }}
                      className={`cursor-move px-2 py-0.5 rounded-sm transition-shadow ${
                        isSelected
                          ? "border-[1.5px] border-primary bg-primary-container/25 z-20"
                          : "border border-dashed border-transparent hover:border-border-strong z-10"
                      } ${hiddenEmptyReg ? "opacity-45" : ""}`}
                    >
                      {isSelected && (
                        <>
                          <span className="absolute -top-6 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-sm bg-on-surface text-surface font-mono text-[9px] whitespace-nowrap pointer-events-none">
                            {field.label} · X:{field.x} Y:{field.y}
                          </span>
                          <span className="absolute -top-1 -left-1 w-2 h-2 bg-surface border-[1.5px] border-primary" />
                          <span className="absolute -top-1 -right-1 w-2 h-2 bg-surface border-[1.5px] border-primary" />
                          <span className="absolute -bottom-1 -left-1 w-2 h-2 bg-surface border-[1.5px] border-primary" />
                          <span className="absolute -bottom-1 -right-1 w-2 h-2 bg-surface border-[1.5px] border-primary" />
                        </>
                      )}
                      {field.key === "qr_code" ? (
                        <div className="p-1.5 bg-white border border-border-subtle rounded">
                          <QRCodeSVG value={`SAMPLE-${eventId}`} size={Math.round(88 * zoom)} />
                        </div>
                      ) : hiddenEmptyReg ? (
                        <span className="text-[11px] font-mono">(auto-hidden if empty)</span>
                      ) : (
                        <span className="whitespace-nowrap">{rawVal}</span>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>

          <div className="px-4 py-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface/60 p-0.5">
              {([0.75, 1] as const).map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={`px-2 py-0.5 rounded-sm font-mono text-mono-sm ${
                    zoom === z ? "bg-surface text-primary border border-border-subtle" : "text-on-surface-muted"
                  }`}
                >
                  {Math.round(z * 100)}%
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-2 font-label text-label-sm text-on-surface-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={snapToGrid}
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
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => updateActiveConfig((cfg) => ({ ...cfg, preset: p.id }))}
                  className={`h-10 rounded font-label text-[11px] transition-colors ${
                    activeConfig.preset === p.id
                      ? "border-2 border-primary bg-primary-container/50 text-primary font-semibold"
                      : "border border-border-subtle bg-surface/70 text-on-surface-secondary hover:border-border-strong"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => handleUploadBg(e.target.files?.[0])}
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
                PNG, JPG, WebP, or PDF (max 5 MB)
              </span>
            </button>

            {activeBgUrl && (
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
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateField(f.key, { enabled: e.target.checked })}
                      aria-label={`Toggle ${f.label}`}
                      className="rounded border-border-strong text-primary focus:ring-primary"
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
              <div className="flex flex-col gap-3">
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
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-[11px] text-on-surface-muted">Size (px)</span>
                    <input
                      type="number"
                      min={8}
                      max={72}
                      value={selectedField.fontSize}
                      onChange={(e) =>
                        updateField(selectedField.key, { fontSize: Number(e.target.value) })
                      }
                      className="h-8 px-2 rounded glass-input font-mono text-mono-sm"
                    />
                  </label>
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
                        aria-label={`Color ${swatch}`}
                        onClick={() => updateField(selectedField.key, { color: swatch })}
                        style={{ backgroundColor: swatch }}
                        className={`w-6 h-6 rounded-full border-2 ${
                          selectedField.color === swatch
                            ? "border-primary ring-2 ring-primary/30"
                            : "border-white"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
