/**
 * High-DPI (2x) client-side ticket pass PNG renderer matching the
 * Ticket & Cert Builder template schema (`ticket_template_url` + `ticket_config_json`).
 */
import { BRAND } from "@/config/brand";
import type {
  StudentRegistration,
  TemplateConfig,
  TemplateFieldConfig,
} from "@/lib/api";
import {
  PRESET_PALETTES,
  buildPresetArtworkSvg,
  getPresetChromeLabels,
} from "@/lib/templateArtwork";

const EXPORT_SCALE = 2;
const QR_QUIET_PAD = 10;

export const DEFAULT_QR_SIZE = 120;
export const MIN_QR_SIZE = 48;
export const MAX_QR_SIZE = 240;

export function resolveQrSize(
  field?: Partial<TemplateFieldConfig> & { size?: number; width?: number }
): number {
  const candidate = field?.qrSize ?? field?.size ?? field?.width;
  if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
    return Math.round(Math.max(MIN_QR_SIZE, Math.min(MAX_QR_SIZE, candidate)));
  }
  return DEFAULT_QR_SIZE;
}

/**
 * Exact client-side mirror of `default_ticket_config()` in
 * `backend/core/services/ticketing.py` so unsaved events export the same
 * landscape layout shown in the Ticket & Cert Builder.
 */
export const DEFAULT_TICKET_TEMPLATE_CONFIG: TemplateConfig = {
  preset: "collegiate",
  width: 640,
  height: 360,
  background_color: "#F8FBFF",
  accent_color: "#1D4ED8",
  fields: [
    {
      key: "event_title",
      label: "Event Title",
      placeholder: "{{Event_Title}}",
      enabled: true,
      x: 30,
      y: 60,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 20,
      fontWeight: "700",
      color: "#0F172A",
      align: "left",
    },
    {
      key: "attendee_name",
      label: "Attendee Name",
      placeholder: "{{Attendee_Name}}",
      enabled: true,
      x: 30,
      y: 130,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 28,
      fontWeight: "700",
      color: "#1D4ED8",
      align: "left",
    },
    {
      key: "program_dept_year",
      label: "Program / Dept / Year",
      placeholder: "{{Program_Dept_Year}}",
      enabled: true,
      x: 30,
      y: 180,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 13,
      fontWeight: "500",
      color: "#475569",
      align: "left",
    },
    {
      key: "competition_tier",
      label: "Competition Tier",
      placeholder: "{{Competition_Tier}}",
      enabled: true,
      x: 30,
      y: 210,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 12,
      fontWeight: "600",
      color: "#334155",
      align: "left",
    },
    {
      key: "date_venue",
      label: "Date & Venue",
      placeholder: "{{Date_Venue}}",
      enabled: true,
      x: 30,
      y: 280,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 12,
      fontWeight: "500",
      color: "#64748B",
      align: "left",
    },
    {
      key: "qr_code",
      label: "QR Code Block",
      placeholder: "{{QR_Code}}",
      enabled: true,
      x: 510,
      y: 110,
      fontFamily: "JetBrains Mono",
      fontSize: 12,
      fontWeight: "500",
      color: "#0F172A",
      align: "center",
      qrSize: DEFAULT_QR_SIZE,
    },
  ],
};

export function resolveTicketTemplateConfig(
  raw?: Partial<TemplateConfig> | Record<string, unknown> | null
): TemplateConfig {
  if (!raw || typeof raw !== "object") {
    return DEFAULT_TICKET_TEMPLATE_CONFIG;
  }
  const candidate = raw as Partial<TemplateConfig>;
  if (!Array.isArray(candidate.fields) || candidate.fields.length === 0) {
    return DEFAULT_TICKET_TEMPLATE_CONFIG;
  }
  const preset =
    candidate.preset === "minimal" ||
    candidate.preset === "classic" ||
    candidate.preset === "collegiate"
      ? candidate.preset
      : DEFAULT_TICKET_TEMPLATE_CONFIG.preset;
  const width =
    typeof candidate.width === "number" && candidate.width > 0
      ? candidate.width
      : DEFAULT_TICKET_TEMPLATE_CONFIG.width;
  const height =
    typeof candidate.height === "number" && candidate.height > 0
      ? candidate.height
      : DEFAULT_TICKET_TEMPLATE_CONFIG.height;

  return {
    preset,
    width,
    height,
    background_color:
      candidate.background_color || DEFAULT_TICKET_TEMPLATE_CONFIG.background_color,
    accent_color:
      candidate.accent_color || DEFAULT_TICKET_TEMPLATE_CONFIG.accent_color,
    showPresetOverlay: Boolean(candidate.showPresetOverlay),
    fields: candidate.fields,
  };
}

function resolveFontStack(family?: string): string {
  const clean = (family || "Plus Jakarta Sans").trim();
  const lower = clean.toLowerCase();
  if (lower.includes("mono") || lower.includes("courier")) {
    return `"${clean}", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`;
  }
  if (lower.includes("georgia") || lower.includes("serif") || lower.includes("times")) {
    return `"${clean}", Georgia, "Times New Roman", serif`;
  }
  if (lower === "arial") {
    return 'Arial, "Helvetica Neue", Helvetica, sans-serif';
  }
  return `"${clean}", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
) {
  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  if (!imgW || !imgH) return;

  const imgRatio = imgW / imgH;
  const targetRatio = targetW / targetH;
  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;

  if (imgRatio > targetRatio) {
    sw = imgH * targetRatio;
    sx = (imgW - sw) / 2;
  } else {
    sh = imgW / targetRatio;
    sy = (imgH - sh) / 2;
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
  ctx.restore();
}

function loadImageWithCors(url: string, timeoutMs = 8000): Promise<HTMLImageElement | null> {
  if (!url || /\.pdf(\?|$)/i.test(url)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function loadSvgMarkupAsImage(
  svgMarkup: string,
  pixelW: number,
  pixelH: number
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    try {
      const sized = svgMarkup
        .replace('width="100%"', `width="${Math.round(pixelW)}"`)
        .replace('height="100%"', `height="${Math.round(pixelH)}"`);
      const blob = new Blob([sized], { type: "image/svg+xml;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);

      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(blobUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        resolve(null);
      };
      img.src = blobUrl;
    } catch {
      resolve(null);
    }
  });
}

function loadQrSvgAsImage(
  svgEl: SVGElement,
  pixelSize: number
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    try {
      const cloned = svgEl.cloneNode(true) as SVGElement;
      if (!cloned.getAttribute("xmlns")) {
        cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      }
      cloned.setAttribute("width", String(pixelSize));
      cloned.setAttribute("height", String(pixelSize));

      const svgData = new XMLSerializer().serializeToString(cloned);
      const blob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);

      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(blobUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        resolve(null);
      };
      img.src = blobUrl;
    } catch {
      resolve(null);
    }
  });
}

function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (maxWidth <= 0 || ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const ellipsis = "…";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low > 0 ? `${text.slice(0, low).trimEnd()}${ellipsis}` : ellipsis;
}

function formatPassDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function computeQrBox(
  field: TemplateFieldConfig,
  canvasWidth: number,
  canvasHeight: number
) {
  const qrSize = Math.min(
    resolveQrSize(field),
    Math.max(MIN_QR_SIZE, Math.min(canvasWidth, canvasHeight) - QR_QUIET_PAD * 2 - 30)
  );
  const boxW = qrSize + QR_QUIET_PAD * 2;
  const boxH = qrSize + QR_QUIET_PAD * 2;
  let rawX = field.x;
  if (field.align === "center") {
    rawX = field.x - boxW / 2;
  } else if (field.align === "right") {
    rawX = field.x - boxW;
  }
  const x = Math.max(8, Math.min(canvasWidth - boxW - 8, rawX));
  const y = Math.max(8, Math.min(canvasHeight - boxH - 22, field.y));
  return { x, y, w: boxW, h: boxH, qrSize };
}

export interface RenderTicketPassOptions {
  templateUrl?: string | null;
  templateConfig?: Partial<TemplateConfig> | Record<string, unknown> | null;
  fallbackAcademicLabel?: string;
}

export async function renderTicketPassDataUrl(
  reg: StudentRegistration,
  qrSvgEl: SVGElement,
  options: RenderTicketPassOptions = {}
): Promise<string | null> {
  const config = resolveTicketTemplateConfig(
    options.templateConfig ?? reg.ticket_config_json
  );
  const templateUrl = options.templateUrl ?? reg.ticket_template_url ?? null;
  const width = config.width;
  const height = config.height;

  const qrField = config.fields.find((f) => f.key === "qr_code" && f.enabled);
  const qrBox = qrField ? computeQrBox(qrField, width, height) : null;

  // Wait briefly for web fonts (Plus Jakarta Sans / JetBrains Mono) before drawing.
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
    ]);
  }

  const preset = config.preset || "collegiate";
  const showOverlay = Boolean(config.showPresetOverlay);

  const [bgImg, qrImg] = await Promise.all([
    templateUrl ? loadImageWithCors(templateUrl) : Promise.resolve(null),
    loadQrSvgAsImage(qrSvgEl, (qrBox?.qrSize ?? DEFAULT_QR_SIZE) * EXPORT_SCALE * 2),
  ]);

  const artworkSvg =
    !bgImg || showOverlay
      ? buildPresetArtworkSvg({
          kind: "ticket",
          preset,
          width,
          height,
          overlayOnly: Boolean(bgImg),
          idPrefix: "export-ticket",
        })
      : null;

  const artworkImg = artworkSvg
    ? await loadSvgMarkupAsImage(
        artworkSvg,
        width * EXPORT_SCALE,
        height * EXPORT_SCALE
      )
    : null;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * EXPORT_SCALE);
  canvas.height = Math.round(height * EXPORT_SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.scale(EXPORT_SCALE, EXPORT_SCALE);

  // 1. Preset background fill & artwork / custom background + optional overlay
  const palette = PRESET_PALETTES.ticket[preset];
  ctx.fillStyle = palette.backgroundColor;
  ctx.fillRect(0, 0, width, height);

  if (bgImg) {
    drawCoverImage(ctx, bgImg, width, height);
    if (showOverlay && artworkImg) {
      ctx.drawImage(artworkImg, 0, 0, width, height);
    }
  } else {
    if (artworkImg) {
      ctx.drawImage(artworkImg, 0, 0, width, height);
    } else {
      ctx.strokeStyle = palette.secondaryColor;
      ctx.lineWidth = preset === "minimal" ? 1 : 2;
      ctx.strokeRect(1, 1, width - 2, height - 2);
    }

    // Static chrome labels matching TemplateBuilderPanel
    const labels = getPresetChromeLabels("ticket", preset, width, height, BRAND.name);
    for (const label of labels) {
      ctx.save();
      ctx.font = `${label.fontWeight} ${label.fontSize}px ${resolveFontStack(
        label.fontFamily
      )}`;
      ctx.fillStyle = label.color;
      ctx.textAlign = label.align;
      ctx.textBaseline = "top";
      if ("letterSpacing" in ctx && label.letterSpacing) {
        const emMatch = label.letterSpacing.match(/(-?[\d.]+)em/);
        const pxSpacing = emMatch
          ? `${(parseFloat(emMatch[1]) * label.fontSize).toFixed(2)}px`
          : label.letterSpacing;
        (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
          pxSpacing;
      }
      ctx.fillText(label.text, label.x, label.y);
      ctx.restore();
    }
  }

  // 2. Resolve real attendee field values
  const venueLabel =
    reg.event_mode === "online" ? "Online" : reg.event_venue || "Campus";
  const programDeptYear =
    reg.student_academic_label ||
    options.fallbackAcademicLabel ||
    reg.student_department_name ||
    "";

  const fieldValues: Record<string, string> = {
    event_title: reg.event_title,
    attendee_name: reg.student_name,
    program_dept_year: programDeptYear,
    roll_number: reg.student_roll_number || "",
    competition_tier: reg.ticket_name || "General Entry Pass",
    date_venue: `${formatPassDate(reg.event_start_at)} · ${venueLabel}`,
    ticket_code: reg.qr_token || "",
  };

  // 3. Render enabled fields in builder order
  for (const field of config.fields) {
    if (!field.enabled) continue;

    if (field.key === "qr_code") {
      if (!qrImg || !qrBox) continue;

      // White card + clean quiet zone around QR code
      ctx.save();
      drawRoundedRectPath(ctx, qrBox.x, qrBox.y, qrBox.w, qrBox.h, 8);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle =
        preset === "classic"
          ? "#D6C5A7"
          : preset === "collegiate"
            ? "#BFDBFE"
            : "#CBD5E1";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        qrImg,
        qrBox.x + QR_QUIET_PAD,
        qrBox.y + QR_QUIET_PAD,
        qrBox.qrSize,
        qrBox.qrSize
      );
      ctx.restore();

      // Crisp ticket code right underneath the QR block
      if (reg.qr_token) {
        const codeFontSize = Math.min(Math.max(field.fontSize || 11, 10), 12);
        const codeCenterX = qrBox.x + qrBox.w / 2;
        const codeY = qrBox.y + qrBox.h + 7;
        ctx.save();
        ctx.font = `600 ${codeFontSize}px ${resolveFontStack(
          field.fontFamily || "JetBrains Mono"
        )}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        const codeWidth = ctx.measureText(reg.qr_token).width;
        if (bgImg) {
          drawRoundedRectPath(
            ctx,
            codeCenterX - codeWidth / 2 - 6,
            codeY - 2,
            codeWidth + 12,
            codeFontSize + 5,
            4
          );
          ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
          ctx.fill();
        }
        ctx.fillStyle = field.color || "#0F172A";
        ctx.fillText(reg.qr_token, codeCenterX, codeY);
        ctx.restore();
      }
      continue;
    }

    let text =
      fieldValues[field.key] ??
      (field.key === "register_no" ? fieldValues.roll_number : "") ??
      "";
    if (field.key === "roll_number" || field.key === "register_no") {
      if (!text.trim()) continue;
    } else if (!text && field.placeholder) {
      const placeholder = field.placeholder.trim();
      if (!(placeholder.startsWith("{{") && placeholder.endsWith("}}"))) {
        text = placeholder;
      }
    }
    if (!text) continue;

    const align = field.align || "left";
    const fontSize = field.fontSize || 14;
    const fontWeight = field.fontWeight || "500";
    const drawX =
      align === "left" ? field.x + 8 : align === "right" ? field.x - 8 : field.x;
    const drawY = field.y + 2;

    ctx.save();
    ctx.font = `${fontWeight} ${fontSize}px ${resolveFontStack(field.fontFamily)}`;
    ctx.fillStyle = field.color || "#0F172A";
    ctx.textAlign = align;
    ctx.textBaseline = "top";

    let maxWidth = width - 32;
    if (align === "left") {
      const overlapsQr =
        qrBox !== null &&
        qrBox.x > drawX + 40 &&
        drawY < qrBox.y + qrBox.h + 22 &&
        drawY + fontSize + 6 > qrBox.y - 4;
      maxWidth = overlapsQr ? qrBox.x - drawX - 16 : width - drawX - 20;
    } else if (align === "right") {
      maxWidth = drawX - 20;
    } else {
      maxWidth = Math.max(80, Math.min(drawX, width - drawX) * 2 - 24);
    }

    const displayText = truncateTextToWidth(ctx, text, maxWidth);
    ctx.fillText(displayText, drawX, drawY);
    ctx.restore();
  }

  return canvas.toDataURL("image/png");
}

export async function downloadTicketPassPng(
  reg: StudentRegistration,
  qrSvgEl: SVGElement,
  options: RenderTicketPassOptions = {}
): Promise<boolean> {
  const dataUrl = await renderTicketPassDataUrl(reg, qrSvgEl, options);
  if (!dataUrl) return false;
  const link = document.createElement("a");
  link.download = `${reg.event_slug}-pass.png`;
  link.href = dataUrl;
  link.click();
  return true;
}
