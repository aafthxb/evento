/**
 * Centralized Brand & Theme Configuration for Evento.
 * Change values here or via NEXT_PUBLIC_* env vars to rebrand cleanly.
 */

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Evento";
export const BRAND_MONOGRAM = process.env.NEXT_PUBLIC_BRAND_MONOGRAM || "EV";
export const BRAND_TAGLINE = process.env.NEXT_PUBLIC_BRAND_TAGLINE || "Campus Events";
export const CAMPUS_LOCATION = process.env.NEXT_PUBLIC_CAMPUS_LOCATION || "Muttil, Wayanad";

export const BRAND_COLORS = {
  primary: process.env.NEXT_PUBLIC_PRIMARY_COLOR || "#1D4ED8",
  primaryHover: "#1E40AF",
  primaryContainer: "#DBEAFE",
  onPrimary: "#FFFFFF",
  surfaceCanvas: "#EAF2FF",
  surface: "#F8FBFF",
  surfaceSubtle: "#E2EDFF",
  onSurface: "#0F172A",
  onSurfaceSecondary: "#475569",
  onSurfaceMuted: "#506078",
  borderSubtle: "#C7DBFA",
  borderStrong: "#93C5FD",
  borderFooter: "#DCE8FC",
  statusLive: "#15803D",
  statusLiveBg: "#ECFDF5",
  statusWarning: "#B45309",
  statusWarningBg: "#FFFBEB",
  statusDanger: "#BE123C",
  statusDangerBg: "#FFF1F2",
} as const;

export const BRAND_COPY = {
  metaDescription: `${APP_NAME} — Campus event discovery, student registration, QR tickets, and attendance management.`,
  eventsTitle: "Campus Events",
  eventsSubtitle: "Discover workshops, fests, and department programs.",
  registerHeading: "Complete your profile",
  registerSubheading: "Takes 20 seconds — no register number required.",
  registerFootnote:
    "Register number is optional for signup. Organizers may request it only if needed for official records.",
  guestLabel: "Guest Student",
  guestMeta: "Sign in to sync passes",
} as const;

export const BRAND = {
  name: APP_NAME,
  monogram: BRAND_MONOGRAM,
  tagline: BRAND_TAGLINE,
  location: CAMPUS_LOCATION,
  colors: BRAND_COLORS,
  copy: BRAND_COPY,
} as const;

export type ProgramLevel = "UG" | "PG";

export const PROGRAM_LEVELS: readonly ProgramLevel[] = ["UG", "PG"] as const;

export const YEAR_OPTIONS_BY_LEVEL: Record<ProgramLevel, readonly { value: number; label: string }[]> = {
  UG: [
    { value: 1, label: "1st Year" },
    { value: 2, label: "2nd Year" },
    { value: 3, label: "3rd Year" },
    { value: 4, label: "4th Year" },
  ],
  PG: [
    { value: 1, label: "1st Year" },
    { value: 2, label: "2nd Year" },
  ],
};

export const FALLBACK_DEPARTMENTS: readonly { name: string; slug: string }[] = [
  { name: "BCA", slug: "bca" },
  { name: "Commerce", slug: "commerce" },
  { name: "English", slug: "english" },
  { name: "Computer Science", slug: "computer-science" },
  { name: "Physics", slug: "physics" },
];

export const CAMPUS_VENUES: readonly string[] = [
  "Main Auditorium",
  "Seminar Hall",
  "Computer Lab",
  "Open Stage",
  "Conference Room",
  "Other / Custom",
];

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export const TIMEZONE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "Asia/Kolkata", label: "(UTC+05:30) Chennai, Kolkata, Mumbai, New Delhi" },
  { value: "UTC", label: "(UTC+00:00) Coordinated Universal Time" },
];

export type ManagementHubTabId =
  | "overview"
  | "edit"
  | "guests"
  | "insights"
  | "payments"
  | "team"
  | "builder"
  | "scanner"
  | "reports";

export interface HubTabConfig {
  id: ManagementHubTabId;
  label: string;
}

export const MANAGEMENT_HUB_TABS: readonly HubTabConfig[] = [
  { id: "overview", label: "Overview" },
  { id: "edit", label: "Edit Event" },
  { id: "guests", label: "Guests" },
  { id: "insights", label: "Insights" },
  { id: "payments", label: "Payments & Waitlist" },
  { id: "team", label: "Team & Collaborators" },
  { id: "builder", label: "Ticket & Cert Builder" },
  { id: "scanner", label: "QR Scanner" },
  { id: "reports", label: "OD Letters & Report" },
];

export const EVENT_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Pending Review",
  published: "Published",
  completed: "Completed",
  rejected: "Rejected",
};

export function formatEventStatusLabel(status: string): string {
  if (EVENT_STATUS_LABELS[status]) return EVENT_STATUS_LABELS[status];
  return status
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
