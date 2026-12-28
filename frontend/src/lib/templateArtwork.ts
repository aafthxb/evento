import type { TemplateConfig } from "@/lib/api";

export type TemplateKind = "ticket" | "certificate";
export type TemplatePreset = "collegiate" | "minimal" | "classic";

export interface PresetPalette {
  backgroundColor: string;
  accentColor: string;
  secondaryColor: string;
  surfaceColor: string;
}

export interface PresetChromeLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  color: string;
  align: "left" | "center" | "right";
  letterSpacing?: string;
  fontStyle?: "normal" | "italic";
}

export interface PresetArtworkOptions {
  kind: TemplateKind;
  preset: TemplatePreset;
  width: number;
  height: number;
  overlayOnly?: boolean;
  idPrefix?: string;
}

export interface SamplePrintDocumentOptions {
  kind: TemplateKind;
  config: TemplateConfig;
  bgUrl: string | null;
  isPdfBg: boolean;
  resolvedValues: Record<string, string>;
  qrSvgMarkup?: string | null;
  brandName: string;
}

export const PRESET_PALETTES: Record<
  TemplateKind,
  Record<TemplatePreset, PresetPalette>
> = {
  ticket: {
    collegiate: {
      backgroundColor: "#F8FBFF",
      accentColor: "#1D4ED8",
      secondaryColor: "#1E3A8A",
      surfaceColor: "#EFF6FF",
    },
    minimal: {
      backgroundColor: "#FFFFFF",
      accentColor: "#334155",
      secondaryColor: "#94A3B8",
      surfaceColor: "#F8FAFC",
    },
    classic: {
      backgroundColor: "#FBF8F1",
      accentColor: "#8B6F47",
      secondaryColor: "#C9B38C",
      surfaceColor: "#FFFDF8",
    },
  },
  certificate: {
    collegiate: {
      backgroundColor: "#F8FBFF",
      accentColor: "#1E3A8A",
      secondaryColor: "#1D4ED8",
      surfaceColor: "#FFFFFF",
    },
    minimal: {
      backgroundColor: "#FFFFFF",
      accentColor: "#1D4ED8",
      secondaryColor: "#CBD5E1",
      surfaceColor: "#FFFFFF",
    },
    classic: {
      backgroundColor: "#FAF6EC",
      accentColor: "#8B6F47",
      secondaryColor: "#B89352",
      surfaceColor: "#FFFDF8",
    },
  },
};

function sanitizeIdPrefix(prefix: string): string {
  return prefix.replace(/[^a-zA-Z0-9_-]/g, "") || "tpl";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function safeCssNumber(value: number, fallback = 0, min = -10000, max = 10000): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function safeCssColor(value: string | undefined, fallback: string): string {
  const trimmed = String(value || "").trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return trimmed;
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z]{3,20}$/.test(trimmed)) return trimmed;
  return fallback;
}

function safeCssFontWeight(value: string | number | undefined, fallback = "400"): string {
  const trimmed = String(value ?? "").trim().toLowerCase();
  if (/^(100|200|300|400|500|600|700|800|900|normal|bold|bolder|lighter)$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function safeCssAlign(value: string | undefined): "left" | "center" | "right" {
  if (value === "center" || value === "right") return value;
  return "left";
}

function safeCssFontStyle(value: string | undefined): "normal" | "italic" {
  return value === "italic" ? "italic" : "normal";
}

function safeCssLetterSpacing(value: string | undefined): string {
  const trimmed = String(value || "normal").trim();
  if (/^(normal|-?\d+(?:\.\d+)?(?:px|em|rem))$/.test(trimmed)) return trimmed;
  return "normal";
}

function safeCssFontFamily(value: string | undefined): string {
  return String(value || "Plus Jakarta Sans").replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "Plus Jakarta Sans";
}

function safeImgSrc(url: string | null | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,|blob:|\/(?!\/|\\))/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return "";
}

function buildTicketCollegiateSvg(
  w: number,
  h: number,
  overlayOnly: boolean,
  id: string
): string {
  const stubX = Math.round(w * 0.6125); // 392 on 640px
  const notchR = 11;
  const gradId = `${id}-tc-grad`;
  const topGradId = `${id}-tc-top`;
  const gridId = `${id}-tc-grid`;

  if (overlayOnly) {
    return `
      <rect x="0" y="0" width="10" height="${h}" fill="#1D4ED8" fill-opacity="0.62" />
      <rect x="0" y="0" width="${w}" height="5" fill="#1E3A8A" fill-opacity="0.58" />
      <rect x="15" y="10" width="${w - 25}" height="${h - 20}" fill="none" stroke="#93C5FD" stroke-opacity="0.55" stroke-width="1" />
      <line x1="${stubX}" y1="16" x2="${stubX}" y2="${h - 16}" stroke="#1D4ED8" stroke-opacity="0.45" stroke-width="1.25" stroke-dasharray="6 5" />
    `.trim();
  }

  return `
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#1E3A8A" />
        <stop offset="55%" stop-color="#1D4ED8" />
        <stop offset="100%" stop-color="#3730A3" />
      </linearGradient>
      <linearGradient id="${topGradId}" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#1E3A8A" />
        <stop offset="65%" stop-color="#1D4ED8" />
        <stop offset="100%" stop-color="#4F46E5" />
      </linearGradient>
      <pattern id="${gridId}" width="18" height="18" patternUnits="userSpaceOnUse">
        <path d="M 18 0 L 0 0 0 18" fill="none" stroke="rgba(29, 78, 216, 0.065)" stroke-width="0.8" />
      </pattern>
    </defs>

    <!-- Base surface -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#F8FBFF" />

    <!-- Subtle geometric grid across main pass zone -->
    <rect x="14" y="7" width="${stubX - 14}" height="${h - 7}" fill="url(#${gridId})" />

    <!-- Soft stub tint on right side -->
    <rect x="${stubX}" y="7" width="${w - stubX}" height="${h - 7}" fill="#EFF6FF" />

    <!-- Diagonal decorative geometric chevrons on stub bottom-right -->
    <path d="M ${stubX + 18} ${h} L ${w} ${h - 68} L ${w} ${h} Z" fill="rgba(29, 78, 216, 0.045)" />
    <path d="M ${stubX + 64} ${h} L ${w} ${h - 44} L ${w} ${h} Z" fill="rgba(55, 48, 163, 0.05)" />

    <!-- Soft radial crest halo in top-right of main zone -->
    <circle cx="${stubX - 28}" cy="34" r="54" fill="rgba(29, 78, 216, 0.035)" />
    <circle cx="${stubX - 28}" cy="34" r="34" fill="none" stroke="rgba(29, 78, 216, 0.08)" stroke-width="1" />

    <!-- Royal-blue / indigo left spine & top accent band -->
    <rect x="0" y="0" width="14" height="${h}" fill="url(#${gradId})" />
    <rect x="0" y="0" width="${w}" height="7" fill="url(#${topGradId})" />

    <!-- Crisp bottom stripe inside spine + subtle rule -->
    <line x1="36" y1="33" x2="${stubX - 24}" y2="33" stroke="#BFDBFE" stroke-width="1" />
    <line x1="36" y1="${h - 32}" x2="${stubX - 24}" y2="${h - 32}" stroke="#DBEAFE" stroke-width="1" />
    <rect x="36" y="${h - 22}" width="32" height="3" rx="1.5" fill="#1D4ED8" fill-opacity="0.7" />
    <rect x="73" y="${h - 22}" width="10" height="3" rx="1.5" fill="#4F46E5" fill-opacity="0.45" />
    <rect x="88" y="${h - 22}" width="4" height="3" rx="1.5" fill="#93C5FD" />

    <!-- Stub accent bars near bottom -->
    <line x1="${stubX + 26}" y1="33" x2="${w - 26}" y2="33" stroke="#BFDBFE" stroke-width="1" />
    <rect x="${stubX + 58}" y="${h - 22}" width="${Math.max(40, w - stubX - 116)}" height="3" rx="1.5" fill="#1D4ED8" fill-opacity="0.28" />
    <rect x="${stubX + 78}" y="${h - 15}" width="${Math.max(20, w - stubX - 156)}" height="2" rx="1" fill="#4F46E5" fill-opacity="0.2" />

    <!-- Outer structural hairline -->
    <rect x="0.75" y="0.75" width="${fmt(w - 1.5)}" height="${fmt(h - 1.5)}" fill="none" stroke="#93C5FD" stroke-width="1.5" />

    <!-- Perforated / dashed ticket-stub divider -->
    <line x1="${stubX}" y1="${notchR + 6}" x2="${stubX}" y2="${h - notchR - 6}" stroke="#60A5FA" stroke-width="1.5" stroke-dasharray="6 5" />

    <!-- Top & bottom semicircular punch notches -->
    <circle cx="${stubX}" cy="0" r="${notchR}" fill="#EAF2FF" stroke="#93C5FD" stroke-width="1.25" />
    <circle cx="${stubX}" cy="${h}" r="${notchR}" fill="#EAF2FF" stroke="#93C5FD" stroke-width="1.25" />
  `.trim();
}

function buildTicketMinimalSvg(w: number, h: number, overlayOnly: boolean): string {
  const stubX = Math.round(w * 0.6125);

  if (overlayOnly) {
    return `
      <rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="none" stroke="#CBD5E1" stroke-opacity="0.65" stroke-width="1" />
      <rect x="10" y="10" width="${w - 20}" height="${h - 20}" fill="none" stroke="#E2E8F0" stroke-opacity="0.5" stroke-width="0.75" />
      <line x1="${stubX}" y1="22" x2="${stubX}" y2="${h - 22}" stroke="#94A3B8" stroke-opacity="0.45" stroke-width="1" />
    `.trim();
  }

  return `
    <!-- Clean white base -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF" />

    <!-- Light neutral tint band & stub zone -->
    <rect x="0" y="0" width="${w}" height="38" fill="#F8FAFC" />
    <rect x="${stubX}" y="0" width="${w - stubX}" height="${h}" fill="#F8FAFC" />

    <!-- Ultra-thin hairline borders -->
    <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="none" stroke="#CBD5E1" stroke-width="1" />
    <rect x="12.5" y="12.5" width="${w - 25}" height="${h - 25}" fill="none" stroke="#E2E8F0" stroke-width="0.75" />

    <!-- Subtle horizontal header rule -->
    <line x1="12.5" y1="38.5" x2="${fmt(w - 12.5)}" y2="38.5" stroke="#E2E8F0" stroke-width="0.75" />

    <!-- Clean vertical divider -->
    <line x1="${stubX}" y1="12.5" x2="${stubX}" y2="${fmt(h - 12.5)}" stroke="#E2E8F0" stroke-width="1" />

    <!-- Refined minimal slate accent dash -->
    <rect x="36" y="${h - 28}" width="24" height="2" fill="#334155" />
    <rect x="64" y="${h - 28}" width="6" height="2" fill="#CBD5E1" />
    <circle cx="${stubX + 26}" cy="${h - 27}" r="2" fill="#94A3B8" />
    <line x1="${stubX + 34}" y1="${h - 27}" x2="${w - 26}" y2="${h - 27}" stroke="#E2E8F0" stroke-width="1" />
  `.trim();
}

function buildTicketClassicSvg(w: number, h: number, overlayOnly: boolean): string {
  const stubX = Math.round(w * 0.6125);
  const midY = Math.round(h / 2);

  const cornerTicks = `
    <!-- Print-house corner registration ticks -->
    <path d="M 4 18 L 12 18 M 18 4 L 18 12" stroke="#8B6F47" stroke-width="0.9" stroke-opacity="${overlayOnly ? "0.6" : "0.7"}" />
    <path d="M ${w - 4} 18 L ${w - 12} 18 M ${w - 18} 4 L ${w - 18} 12" stroke="#8B6F47" stroke-width="0.9" stroke-opacity="${overlayOnly ? "0.6" : "0.7"}" />
    <path d="M 4 ${h - 18} L 12 ${h - 18} M 18 ${h - 4} L 18 ${h - 12}" stroke="#8B6F47" stroke-width="0.9" stroke-opacity="${overlayOnly ? "0.6" : "0.7"}" />
    <path d="M ${w - 4} ${h - 18} L ${w - 12} ${h - 18} M ${w - 18} ${h - 4} L ${w - 18} ${h - 12}" stroke="#8B6F47" stroke-width="0.9" stroke-opacity="${overlayOnly ? "0.6" : "0.7"}" />
    <rect x="7" y="7" width="4" height="4" fill="#8B6F47" fill-opacity="${overlayOnly ? "0.5" : "0.6"}" />
    <rect x="${w - 11}" y="7" width="4" height="4" fill="#8B6F47" fill-opacity="${overlayOnly ? "0.5" : "0.6"}" />
    <rect x="7" y="${h - 11}" width="4" height="4" fill="#8B6F47" fill-opacity="${overlayOnly ? "0.5" : "0.6"}" />
    <rect x="${w - 11}" y="${h - 11}" width="4" height="4" fill="#8B6F47" fill-opacity="${overlayOnly ? "0.5" : "0.6"}" />
  `;

  if (overlayOnly) {
    return `
      <rect x="10" y="10" width="${w - 20}" height="${h - 20}" fill="none" stroke="#8B6F47" stroke-opacity="0.58" stroke-width="1.5" />
      <rect x="15" y="15" width="${w - 30}" height="${h - 30}" fill="none" stroke="#C9B38C" stroke-opacity="0.55" stroke-width="0.9" />
      ${cornerTicks}
      <line x1="${stubX}" y1="20" x2="${stubX}" y2="${h - 20}" stroke="#8B6F47" stroke-opacity="0.42" stroke-width="1" stroke-dasharray="4 4" />
    `.trim();
  }

  return `
    <!-- Warm ivory / cream stock -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FBF8F1" />

    <!-- Subtle inner parchment matte -->
    <rect x="15" y="15" width="${w - 30}" height="${h - 30}" fill="#FFFDF8" />

    <!-- Very soft aged edge tint in stub -->
    <rect x="${stubX}" y="15" width="${w - stubX - 15}" height="${h - 30}" fill="#F7F1E3" fill-opacity="0.65" />

    <!-- Double-line archival border -->
    <rect x="10" y="10" width="${w - 20}" height="${h - 20}" fill="none" stroke="#8B6F47" stroke-width="1.5" />
    <rect x="15" y="15" width="${w - 30}" height="${h - 30}" fill="none" stroke="#C9B38C" stroke-width="0.9" />

    ${cornerTicks}

    <!-- Subtle editorial header rule with diamond accent -->
    <line x1="36" y1="35" x2="${stubX - 24}" y2="35" stroke="#8B6F47" stroke-width="0.85" />
    <line x1="36" y1="38" x2="${stubX - 24}" y2="38" stroke="#D8C39A" stroke-width="0.6" />
    <line x1="${stubX + 20}" y1="35" x2="${w - 36}" y2="35" stroke="#8B6F47" stroke-width="0.85" />
    <line x1="${stubX + 20}" y1="38" x2="${w - 36}" y2="38" stroke="#D8C39A" stroke-width="0.6" />

    <!-- Editorial footer rule -->
    <line x1="36" y1="${h - 26}" x2="${w - 36}" y2="${h - 26}" stroke="#C9B38C" stroke-width="0.75" />
    <path d="M ${Math.round(w / 2)} ${h - 30} L ${Math.round(w / 2) + 4} ${h - 26} L ${Math.round(w / 2)} ${h - 22} L ${Math.round(w / 2) - 4} ${h - 26} Z" fill="#8B6F47" fill-opacity="0.65" />

    <!-- Delicate stub divider with center lozenge -->
    <line x1="${stubX}" y1="22" x2="${stubX}" y2="${midY - 10}" stroke="#B89F74" stroke-width="0.9" stroke-dasharray="3 3" />
    <line x1="${stubX}" y1="${midY + 10}" x2="${stubX}" y2="${h - 22}" stroke="#B89F74" stroke-width="0.9" stroke-dasharray="3 3" />
    <path d="M ${stubX} ${midY - 5} L ${stubX + 5} ${midY} L ${stubX} ${midY + 5} L ${stubX - 5} ${midY} Z" fill="none" stroke="#8B6F47" stroke-width="0.9" />
  `.trim();
}

function buildCertificateCollegiateSvg(
  w: number,
  h: number,
  overlayOnly: boolean,
  id: string
): string {
  const cx = w / 2;
  const gradId = `${id}-cc-bar`;
  const sigY = Math.round(h * 0.8323); // 412 on 495px

  if (overlayOnly) {
    return `
      <rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="#1E3A8A" stroke-opacity="0.6" stroke-width="3" />
      <rect x="22" y="22" width="${w - 44}" height="${h - 44}" fill="none" stroke="#1D4ED8" stroke-opacity="0.45" stroke-width="1" />
      <rect x="14" y="14" width="${w - 28}" height="8" fill="#1E3A8A" fill-opacity="0.55" />
      <rect x="14" y="14" width="12" height="12" fill="#1E3A8A" fill-opacity="0.55" />
      <rect x="${w - 26}" y="14" width="12" height="12" fill="#1E3A8A" fill-opacity="0.55" />
      <rect x="14" y="${h - 26}" width="12" height="12" fill="#1E3A8A" fill-opacity="0.55" />
      <rect x="${w - 26}" y="${h - 26}" width="12" height="12" fill="#1E3A8A" fill-opacity="0.55" />
    `.trim();
  }

  return `
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#1E3A8A" />
        <stop offset="50%" stop-color="#1D4ED8" />
        <stop offset="100%" stop-color="#1E3A8A" />
      </linearGradient>
    </defs>

    <!-- Cool academic base -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#F8FBFF" />

    <!-- Crisp white inner credential mat -->
    <rect x="28" y="28" width="${w - 56}" height="${h - 56}" fill="#FFFFFF" />

    <!-- Deep navy outer border + royal-blue inner border + pinstripe -->
    <rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="#1E3A8A" stroke-width="3.5" />
    <rect x="22" y="22" width="${w - 44}" height="${h - 44}" fill="none" stroke="#1D4ED8" stroke-width="1" />
    <rect x="27" y="27" width="${w - 54}" height="${h - 54}" fill="none" stroke="#BFDBFE" stroke-width="0.75" />

    <!-- Top navy/royal-blue accent bar -->
    <rect x="14" y="14" width="${w - 28}" height="12" fill="url(#${gradId})" />

    <!-- Corner geometric blocks -->
    <rect x="14" y="14" width="14" height="14" fill="#1E3A8A" />
    <rect x="${w - 28}" y="14" width="14" height="14" fill="#1E3A8A" />
    <rect x="14" y="${h - 28}" width="14" height="14" fill="#1E3A8A" />
    <rect x="${w - 28}" y="${h - 28}" width="14" height="14" fill="#1E3A8A" />
    <rect x="19" y="${h - 23}" width="4" height="4" fill="#93C5FD" />
    <rect x="${w - 23}" y="${h - 23}" width="4" height="4" fill="#93C5FD" />

    <!-- Centered heraldic shield / academic crest motif -->
    <line x1="${fmt(cx - 165)}" y1="62" x2="${fmt(cx - 32)}" y2="62" stroke="#93C5FD" stroke-width="1" />
    <line x1="${fmt(cx + 32)}" y1="62" x2="${fmt(cx + 165)}" y2="62" stroke="#93C5FD" stroke-width="1" />
    <circle cx="${fmt(cx - 32)}" cy="62" r="2" fill="#1D4ED8" />
    <circle cx="${fmt(cx + 32)}" cy="62" r="2" fill="#1D4ED8" />
    <path d="M ${fmt(cx)} 40 L ${fmt(cx + 18)} 46 L ${fmt(cx + 18)} 63 C ${fmt(cx + 18)} 75 ${fmt(cx + 8)} 81 ${fmt(cx)} 85 C ${fmt(cx - 8)} 81 ${fmt(cx - 18)} 75 ${fmt(cx - 18)} 63 L ${fmt(cx - 18)} 46 Z" fill="#EFF6FF" stroke="#1E3A8A" stroke-width="1.6" />
    <path d="M ${fmt(cx)} 45 L ${fmt(cx + 13)} 49.5 L ${fmt(cx + 13)} 62.5 C ${fmt(cx + 13)} 71.5 ${fmt(cx + 6)} 76 ${fmt(cx)} 79 C ${fmt(cx - 6)} 76 ${fmt(cx - 13)} 71.5 ${fmt(cx - 13)} 62.5 L ${fmt(cx - 13)} 49.5 Z" fill="#1E3A8A" />
    <!-- Subtle inner star/diamond inside crest -->
    <path d="M ${fmt(cx)} 53 L ${fmt(cx + 5)} 62 L ${fmt(cx)} 71 L ${fmt(cx - 5)} 62 Z" fill="#93C5FD" />
    <circle cx="${fmt(cx)}" cy="62" r="2.2" fill="#FFFFFF" />

    <!-- Title underline rule -->
    <line x1="${fmt(cx - 110)}" y1="148" x2="${fmt(cx + 110)}" y2="148" stroke="#1D4ED8" stroke-width="1.5" />
    <path d="M ${fmt(cx)} 144.5 L ${fmt(cx + 3.5)} 148 L ${fmt(cx)} 151.5 L ${fmt(cx - 3.5)} 148 Z" fill="#1E3A8A" />

    <!-- Subtle academic watermark arc behind attendee name -->
    <circle cx="${fmt(cx)}" cy="222" r="78" fill="none" stroke="rgba(29, 78, 216, 0.045)" stroke-width="1.5" />

    <!-- Balanced signature baseline rules -->
    <line x1="64" y1="${sigY}" x2="214" y2="${sigY}" stroke="#64748B" stroke-width="1" />
    <line x1="424" y1="${sigY}" x2="576" y2="${sigY}" stroke="#64748B" stroke-width="1" />

    <!-- Small centered bottom seal accent -->
    <circle cx="${fmt(cx)}" cy="${sigY + 8}" r="14" fill="#EFF6FF" stroke="#1E3A8A" stroke-width="1.2" />
    <circle cx="${fmt(cx)}" cy="${sigY + 8}" r="9.5" fill="none" stroke="#1D4ED8" stroke-width="0.75" stroke-dasharray="2 2" />
    <path d="M ${fmt(cx)} ${sigY + 3} L ${fmt(cx + 4)} ${sigY + 8} L ${fmt(cx)} ${sigY + 13} L ${fmt(cx - 4)} ${sigY + 8} Z" fill="#1E3A8A" />
  `.trim();
}

function buildCertificateMinimalSvg(
  w: number,
  h: number,
  overlayOnly: boolean
): string {
  const cx = w / 2;
  const sigY = Math.round(h * 0.8323); // 412 on 495px

  if (overlayOnly) {
    return `
      <rect x="18" y="18" width="${w - 36}" height="${h - 36}" fill="none" stroke="#CBD5E1" stroke-opacity="0.6" stroke-width="1" />
      <rect x="18" y="18" width="4.5" height="${h - 36}" fill="#1D4ED8" fill-opacity="0.65" />
    `.trim();
  }

  return `
    <!-- Gallery-white canvas -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FFFFFF" />

    <!-- Ultra-clean minimal hairline outer frame -->
    <rect x="18" y="18" width="${w - 36}" height="${h - 36}" fill="none" stroke="#E2E8F0" stroke-width="1" />

    <!-- Single refined vertical accent line on the left -->
    <rect x="18" y="18" width="4.5" height="${h - 36}" fill="#1D4ED8" />

    <!-- Short centered top accent rule -->
    <rect x="${fmt(cx - 24)}" y="62" width="48" height="2.5" rx="1.25" fill="#1D4ED8" />

    <!-- Minimal title divider -->
    <line x1="${fmt(cx - 64)}" y1="148" x2="${fmt(cx + 64)}" y2="148" stroke="#CBD5E1" stroke-width="0.9" />

    <!-- Clean signature baseline rules -->
    <line x1="64" y1="${sigY}" x2="210" y2="${sigY}" stroke="#CBD5E1" stroke-width="0.9" />
    <line x1="424" y1="${sigY}" x2="576" y2="${sigY}" stroke="#CBD5E1" stroke-width="0.9" />

    <!-- Subtle bottom-right gallery mark -->
    <rect x="${w - 50}" y="${h - 42}" width="12" height="1.5" fill="#94A3B8" />
  `.trim();
}

function buildCertificateClassicSvg(
  w: number,
  h: number,
  overlayOnly: boolean
): string {
  const cx = w / 2;
  const sigY = Math.round(h * 0.8323); // 412 on 495px
  const sealCy = sigY + 2;

  const cornerFlourish = (
    tx: number,
    ty: number,
    sx: number,
    sy: number,
    opacity = "1"
  ) => `
    <g transform="translate(${tx}, ${ty}) scale(${sx}, ${sy})" opacity="${opacity}">
      <path d="M 0 0 L 42 0 M 0 0 L 0 42" fill="none" stroke="#8B6F47" stroke-width="1.6" />
      <path d="M 6 6 L 30 6 M 6 6 L 6 30" fill="none" stroke="#B89352" stroke-width="1" />
      <path d="M 0 18 Q 10 18 18 0" fill="none" stroke="#B89352" stroke-width="0.85" />
      <circle cx="10" cy="10" r="2.2" fill="#8B6F47" />
      <rect x="0" y="0" width="5" height="5" fill="#8B6F47" />
    </g>
  `;

  const allCorners = (opacity = "1") => `
    ${cornerFlourish(24, 24, 1, 1, opacity)}
    ${cornerFlourish(w - 24, 24, -1, 1, opacity)}
    ${cornerFlourish(24, h - 24, 1, -1, opacity)}
    ${cornerFlourish(w - 24, h - 24, -1, -1, opacity)}
  `;

  if (overlayOnly) {
    return `
      <rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="#334155" stroke-opacity="0.55" stroke-width="2" />
      <rect x="21" y="21" width="${w - 42}" height="${h - 42}" fill="none" stroke="#B89352" stroke-opacity="0.6" stroke-width="1.2" />
      ${allCorners("0.62")}
    `.trim();
  }

  // Scalloped 16-point seal polygon centered at (cx, sealCy)
  const sealPoints: string[] = [];
  const spikes = 16;
  const outerR = 23;
  const innerR = 19.5;
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI * i) / spikes - Math.PI / 2;
    const px = cx + r * Math.cos(angle);
    const py = sealCy + r * Math.sin(angle);
    sealPoints.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }

  return `
    <!-- Archival ivory stock -->
    <rect x="0" y="0" width="${w}" height="${h}" fill="#FAF6EC" />

    <!-- Soft parchment inner field -->
    <rect x="28" y="28" width="${w - 56}" height="${h - 56}" fill="#FFFDF8" />

    <!-- Triple archival border (slate outer, gold middle, hairline inner) -->
    <rect x="14" y="14" width="${w - 28}" height="${h - 28}" fill="none" stroke="#334155" stroke-width="3" />
    <rect x="21" y="21" width="${w - 42}" height="${h - 42}" fill="none" stroke="#B89352" stroke-width="1.35" />
    <rect x="28" y="28" width="${w - 56}" height="${h - 56}" fill="none" stroke="#D8C39A" stroke-width="0.75" />

    <!-- Ornate mirrored corner brackets & flourishes -->
    ${allCorners("1")}

    <!-- Top classical lozenge motif & wing rules -->
    <line x1="${fmt(cx - 150)}" y1="62" x2="${fmt(cx - 26)}" y2="62" stroke="#B89352" stroke-width="0.9" />
    <line x1="${fmt(cx + 26)}" y1="62" x2="${fmt(cx + 150)}" y2="62" stroke="#B89352" stroke-width="0.9" />
    <path d="M ${fmt(cx)} 49 L ${fmt(cx + 13)} 62 L ${fmt(cx)} 75 L ${fmt(cx - 13)} 62 Z" fill="#FAF6EC" stroke="#8B6F47" stroke-width="1.2" />
    <path d="M ${fmt(cx)} 54 L ${fmt(cx + 8)} 62 L ${fmt(cx)} 70 L ${fmt(cx - 8)} 62 Z" fill="#B89352" fill-opacity="0.35" stroke="#8B6F47" stroke-width="0.75" />
    <circle cx="${fmt(cx)}" cy="62" r="2.2" fill="#8B6F47" />

    <!-- Classic gold title divider -->
    <line x1="${fmt(cx - 120)}" y1="148" x2="${fmt(cx + 120)}" y2="148" stroke="#B89352" stroke-width="1.1" />
    <line x1="${fmt(cx - 84)}" y1="152" x2="${fmt(cx + 84)}" y2="152" stroke="#D8C39A" stroke-width="0.65" />
    <path d="M ${fmt(cx)} 144.5 L ${fmt(cx + 3.5)} 148 L ${fmt(cx)} 151.5 L ${fmt(cx - 3.5)} 148 Z" fill="#8B6F47" />

    <!-- Balanced bronze signature baseline rules -->
    <line x1="64" y1="${sigY}" x2="214" y2="${sigY}" stroke="#8B6F47" stroke-width="0.95" />
    <line x1="424" y1="${sigY}" x2="576" y2="${sigY}" stroke="#8B6F47" stroke-width="0.95" />

    <!-- Archival gold/wax seal medallion with twin ribbon tails -->
    <polygon points="${fmt(cx - 11)},${sealCy + 14} ${fmt(cx - 17)},${sealCy + 38} ${fmt(cx - 9)},${sealCy + 33} ${fmt(cx - 2)},${sealCy + 39} ${fmt(cx - 2)},${sealCy + 14}" fill="#8B6F47" />
    <polygon points="${fmt(cx + 11)},${sealCy + 14} ${fmt(cx + 17)},${sealCy + 38} ${fmt(cx + 9)},${sealCy + 33} ${fmt(cx + 2)},${sealCy + 39} ${fmt(cx + 2)},${sealCy + 14}" fill="#7A5F3B" />
    <polygon points="${sealPoints.join(" ")}" fill="#B89352" stroke="#8B6F47" stroke-width="0.9" />
    <circle cx="${fmt(cx)}" cy="${sealCy}" r="16" fill="#FAF6EC" fill-opacity="0.22" stroke="#8B6F47" stroke-width="0.85" />
    <circle cx="${fmt(cx)}" cy="${sealCy}" r="12" fill="none" stroke="#FFFDF8" stroke-opacity="0.7" stroke-width="0.75" stroke-dasharray="2 2" />
    <path d="M ${fmt(cx)} ${sealCy - 5.5} L ${fmt(cx + 5.5)} ${sealCy} L ${fmt(cx)} ${sealCy + 5.5} L ${fmt(cx - 5.5)} ${sealCy} Z" fill="#FFFDF8" fill-opacity="0.9" />
  `.trim();
}

/**
 * Generates a pure-vector SVG string (no <text> elements) for the selected
 * template kind and preset so live canvas, Sample PDF, and Canvas2D PNG exports
 * all render identical, crisp artwork.
 */
export function buildPresetArtworkSvg({
  kind,
  preset,
  width,
  height,
  overlayOnly = false,
  idPrefix = "tpl",
}: PresetArtworkOptions): string {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const safeId = sanitizeIdPrefix(idPrefix);

  let inner = "";
  if (kind === "ticket") {
    if (preset === "minimal") {
      inner = buildTicketMinimalSvg(safeW, safeH, overlayOnly);
    } else if (preset === "classic") {
      inner = buildTicketClassicSvg(safeW, safeH, overlayOnly);
    } else {
      inner = buildTicketCollegiateSvg(safeW, safeH, overlayOnly, safeId);
    }
  } else {
    if (preset === "minimal") {
      inner = buildCertificateMinimalSvg(safeW, safeH, overlayOnly);
    } else if (preset === "classic") {
      inner = buildCertificateClassicSvg(safeW, safeH, overlayOnly);
    } else {
      inner = buildCertificateCollegiateSvg(safeW, safeH, overlayOnly, safeId);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${safeW} ${safeH}" width="100%" height="100%" preserveAspectRatio="none">${inner}</svg>`;
}

/**
 * Static typographic labels rendered on top of the preset SVG ONLY when no
 * custom background image is uploaded.
 */
export function getPresetChromeLabels(
  kind: TemplateKind,
  preset: TemplatePreset,
  width: number,
  _height: number,
  brandName: string
): PresetChromeLabel[] {
  const upperBrand = brandName.toUpperCase();

  if (kind === "ticket") {
    const stubAxisX = 510;

    if (preset === "minimal") {
      return [
        {
          id: "ticket-brand",
          text: `${upperBrand} / ENTRY PASS`,
          x: 36,
          y: 15,
          fontFamily: "Plus Jakarta Sans",
          fontSize: 9.5,
          fontWeight: "600",
          color: "#64748B",
          align: "left",
          letterSpacing: "0.14em",
        },
        {
          id: "ticket-stub",
          text: "ADMIT ONE",
          x: stubAxisX,
          y: 16,
          fontFamily: "JetBrains Mono",
          fontSize: 9,
          fontWeight: "600",
          color: "#64748B",
          align: "center",
          letterSpacing: "0.14em",
        },
      ];
    }

    if (preset === "classic") {
      return [
        {
          id: "ticket-brand",
          text: `${upperBrand} · OFFICIAL ENTRY PASS`,
          x: 36,
          y: 18,
          fontFamily: "Georgia",
          fontSize: 9.5,
          fontWeight: "700",
          color: "#8B6F47",
          align: "left",
          letterSpacing: "0.11em",
        },
        {
          id: "ticket-stub",
          text: "ADMIT ONE",
          x: stubAxisX,
          y: 18,
          fontFamily: "Georgia",
          fontSize: 9,
          fontWeight: "700",
          color: "#8B6F47",
          align: "center",
          letterSpacing: "0.14em",
        },
      ];
    }

    // Collegiate
    return [
      {
        id: "ticket-brand",
        text: `${upperBrand} · ENTRY PASS`,
        x: 36,
        y: 15,
        fontFamily: "Plus Jakarta Sans",
        fontSize: 10,
        fontWeight: "700",
        color: "#1E3A8A",
        align: "left",
        letterSpacing: "0.12em",
      },
      {
        id: "ticket-stub",
        text: "ADMIT ONE",
        x: stubAxisX,
        y: 16,
        fontFamily: "JetBrains Mono",
        fontSize: 9,
        fontWeight: "600",
        color: "#1D4ED8",
        align: "center",
        letterSpacing: "0.12em",
      },
    ];
  }

  // Certificate labels
  const cx = width / 2;

  if (preset === "minimal") {
    return [
      {
        id: "cert-eyebrow",
        text: `${upperBrand} · OFFICIAL CREDENTIAL`,
        x: cx,
        y: 80,
        fontFamily: "Plus Jakarta Sans",
        fontSize: 9.5,
        fontWeight: "600",
        color: "#64748B",
        align: "center",
        letterSpacing: "0.18em",
      },
      {
        id: "cert-heading",
        text: "Certificate of Participation",
        x: cx,
        y: 106,
        fontFamily: "Plus Jakarta Sans",
        fontSize: 25,
        fontWeight: "700",
        color: "#0F172A",
        align: "center",
        letterSpacing: "-0.02em",
      },
      {
        id: "cert-lead",
        text: "Proudly presented to",
        x: cx,
        y: 164,
        fontFamily: "Plus Jakarta Sans",
        fontSize: 11.5,
        fontWeight: "500",
        color: "#64748B",
        align: "center",
      },
      {
        id: "cert-connector",
        text: "in recognition of active participation in",
        x: cx,
        y: 311,
        fontFamily: "Plus Jakarta Sans",
        fontSize: 10.5,
        fontWeight: "400",
        color: "#64748B",
        align: "center",
      },
    ];
  }

  if (preset === "classic") {
    return [
      {
        id: "cert-eyebrow",
        text: `${upperBrand} · ARCHIVAL RECORD`,
        x: cx,
        y: 86,
        fontFamily: "Georgia",
        fontSize: 9.5,
        fontWeight: "700",
        color: "#8B6F47",
        align: "center",
        letterSpacing: "0.18em",
      },
      {
        id: "cert-heading",
        text: "Certificate of Participation",
        x: cx,
        y: 108,
        fontFamily: "Georgia",
        fontSize: 26,
        fontWeight: "700",
        color: "#1E293B",
        align: "center",
        letterSpacing: "0.02em",
      },
      {
        id: "cert-lead",
        text: "This certificate is proudly presented to",
        x: cx,
        y: 163,
        fontFamily: "Georgia",
        fontSize: 12,
        fontWeight: "400",
        fontStyle: "italic",
        color: "#57534E",
        align: "center",
      },
      {
        id: "cert-connector",
        text: "in recognition of active participation in",
        x: cx,
        y: 311,
        fontFamily: "Georgia",
        fontSize: 11,
        fontWeight: "400",
        fontStyle: "italic",
        color: "#57534E",
        align: "center",
      },
    ];
  }

  // Collegiate certificate
  return [
    {
      id: "cert-eyebrow",
      text: `${upperBrand} · CAMPUS ACADEMIC CREDENTIAL`,
      x: cx,
      y: 91,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 9.5,
      fontWeight: "700",
      color: "#1D4ED8",
      align: "center",
      letterSpacing: "0.16em",
    },
    {
      id: "cert-heading",
      text: "CERTIFICATE OF PARTICIPATION",
      x: cx,
      y: 112,
      fontFamily: "Georgia",
      fontSize: 22,
      fontWeight: "700",
      color: "#0F172A",
      align: "center",
      letterSpacing: "0.06em",
    },
    {
      id: "cert-lead",
      text: "This certificate is proudly presented to",
      x: cx,
      y: 163,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 11.5,
      fontWeight: "500",
      color: "#475569",
      align: "center",
    },
    {
      id: "cert-connector",
      text: "for actively participating in",
      x: cx,
      y: 311,
      fontFamily: "Plus Jakarta Sans",
      fontSize: 11,
      fontWeight: "500",
      color: "#475569",
      align: "center",
    },
  ];
}

/**
 * Generates a print-ready HTML document for Sample PDF preview matching the
 * exact preset artwork, custom background image, overlay toggle, and dynamic fields.
 */
export function buildSamplePrintDocumentHtml({
  kind,
  config,
  bgUrl,
  isPdfBg,
  resolvedValues,
  qrSvgMarkup,
  brandName,
}: SamplePrintDocumentOptions): string {
  const width = safeCssNumber(config.width, 640, 100, 4000);
  const height = safeCssNumber(config.height, 400, 100, 4000);
  const preset = config.preset;
  const safeBgSrc = safeImgSrc(bgUrl);
  const hasImageBg = Boolean(safeBgSrc && !isPdfBg);
  const showOverlay = Boolean(config.showPresetOverlay);

  const artworkLayer = hasImageBg
    ? `<img src="${safeBgSrc}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;" />${
        showOverlay
          ? `<div style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">${buildPresetArtworkSvg(
              {
                kind,
                preset,
                width,
                height,
                overlayOnly: true,
                idPrefix: `print-overlay-${kind}`,
              }
            )}</div>`
          : ""
      }`
    : `<div style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;">${buildPresetArtworkSvg(
        {
          kind,
          preset,
          width,
          height,
          overlayOnly: false,
          idPrefix: `print-${kind}`,
        }
      )}</div>`;

  const chromeLabelsHtml = hasImageBg
    ? ""
    : getPresetChromeLabels(kind, preset, width, height, brandName)
        .map((label) => {
          const align = safeCssAlign(label.align);
          const transform =
            align === "center"
              ? "translateX(-50%)"
              : align === "right"
                ? "translateX(-100%)"
                : "none";
          return `<div style="position:absolute;left:${safeCssNumber(label.x)}px;top:${safeCssNumber(label.y)}px;transform:${transform};font-family:'${safeCssFontFamily(
            label.fontFamily
          )}',sans-serif;font-size:${safeCssNumber(label.fontSize, 12, 6, 160)}px;font-weight:${safeCssFontWeight(
            label.fontWeight,
            "600"
          )};font-style:${safeCssFontStyle(label.fontStyle)};color:${safeCssColor(
            label.color,
            "#0F172A"
          )};text-align:${align};letter-spacing:${safeCssLetterSpacing(
            label.letterSpacing
          )};white-space:nowrap;line-height:1.2;pointer-events:none;">${escapeHtml(
            label.text
          )}</div>`;
        })
        .join("");

  const fieldsHtml = config.fields
    .filter((f) => f.enabled)
    .map((f) => {
      const val =
        resolvedValues[f.key] ??
        (f.key === "register_no" ? resolvedValues.roll_number : undefined) ??
        f.placeholder ??
        f.label;
      if ((f.key === "roll_number" || f.key === "register_no") && !String(val || "").trim()) return "";
      const align = safeCssAlign(f.align);
      const transform =
        align === "center"
          ? "translateX(-50%)"
          : align === "right"
            ? "translateX(-100%)"
            : "none";
      const fx = safeCssNumber(f.x);
      const fy = safeCssNumber(f.y);
      const qrBoxSize = Math.round(
        typeof f.qrSize === "number" && Number.isFinite(f.qrSize)
          ? Math.max(48, Math.min(240, f.qrSize))
          : 120
      );
      if (f.key === "qr_code") {
        const qrBorder =
          kind === "ticket" && preset === "classic"
            ? "#D6C5A7"
            : kind === "ticket" && preset === "collegiate"
              ? "#BFDBFE"
              : "#CBD5E1";
        const innerQr = qrSvgMarkup
          ? `<div style="width:${qrBoxSize}px;height:${qrBoxSize}px;display:flex;align-items:center;justify-content:center;">${qrSvgMarkup}</div>`
          : `<div style="width:${qrBoxSize}px;height:${qrBoxSize}px;display:flex;align-items:center;justify-content:center;font-size:11px;font-family:monospace;color:#0F172A;">[QR PASS]</div>`;
        return `<div style="position:absolute;left:${fx}px;top:${fy}px;transform:${transform};padding:8px;background:#FFFFFF;border:1px solid ${qrBorder};border-radius:6px;box-shadow:0 2px 8px rgba(15,23,42,0.06);box-sizing:content-box;">${innerQr}</div>`;
      }
      return `<div style="position:absolute;left:${fx}px;top:${fy}px;transform:${transform};font-family:'${safeCssFontFamily(
        f.fontFamily
      )}',sans-serif;font-size:${safeCssNumber(f.fontSize, 14, 6, 160)}px;font-weight:${safeCssFontWeight(
        f.fontWeight
      )};color:${safeCssColor(f.color, "#0F172A")};text-align:${align};white-space:nowrap;padding:2px 8px;">${escapeHtml(
        String(val ?? "")
      )}</div>`;
    })
    .join("");

  const palette = PRESET_PALETTES[kind][preset];
  const pdfNoteHtml = isPdfBg
    ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(248,251,255,0.72);font-family:'Plus Jakarta Sans',sans-serif;font-size:13px;color:#475569;">PDF background uploaded (merged during backend PDF export)</div>`
    : "";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(brandName)} ${escapeHtml(kind)} Preview</title>
  <style>
    @page { size: landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body {
      margin: 24px;
      display: flex;
      justify-content: center;
      align-items: center;
      background: #EAF2FF;
      font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .sheet {
      position: relative;
      width: ${width}px;
      height: ${height}px;
      background: ${palette.backgroundColor};
      overflow: hidden;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    @media print {
      * {
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
        color-adjust: exact !important;
      }
      body {
        margin: 0 !important;
        background: #FFFFFF !important;
        min-height: 100vh;
      }
      .sheet {
        box-shadow: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="sheet">${artworkLayer}${pdfNoteHtml}${chromeLabelsHtml}${fieldsHtml}</div>
  <script>
    (function () {
      var imgs = Array.prototype.slice.call(document.images || []);
      var waitImgs = Promise.all(imgs.map(function (img) {
        if (img.complete) return Promise.resolve();
        return new Promise(function (resolve) {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", resolve, { once: true });
        });
      }));
      var waitFonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
      Promise.race([
        Promise.all([waitImgs, waitFonts]),
        new Promise(function (resolve) { setTimeout(resolve, 1500); })
      ]).then(function () {
        window.print();
      });
    })();
  </script>
</body>
</html>`;
}
