"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { PaginationBar } from "@/components/PaginationBar";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs, type SlidingTabOption } from "@/components/ui/SlidingTabs";
import { useBottomSheet } from "@/hooks/useBottomSheet";
import {
  FALLBACK_DEPARTMENTS,
  PROGRAM_LEVELS,
  YEAR_OPTIONS_BY_LEVEL,
  type ProgramLevel,
} from "@/config/brand";
import {
  ApiError,
  CACHE_KEYS,
  attendanceApi,
  eventsApi,
  getAccessToken,
  registrationsApi,
  type AttendanceMode,
  type Community,
  type EventDetail,
  type EventSummary,
  type RegistrationStatus,
} from "@/lib/api";
import { emitDataSync, useDataSync, type DataSyncPayload } from "@/lib/dataSync";
import { readMemoryCache } from "@/lib/memoryCache";
import { canApproveEventGuests } from "@/lib/permissions";

type GuestStatusFilter =
  | "all"
  | "confirmed"
  | "checked_in"
  | "waitlisted"
  | "pending_verification"
  | "cancelled";

type ProgramFilter = "all" | "UG" | "PG";
type YearFilter = "all" | "1" | "2" | "3" | "4";

const NO_DEPARTMENT_VALUE = "__no_department__";

const COMMUNITIES_CACHE_KEYS = [
  CACHE_KEYS.communities("?active_only=true"),
  CACHE_KEYS.communities("?active_only=false"),
  CACHE_KEYS.communities("?kind=department"),
  CACHE_KEYS.communities(""),
];

function getCachedDepartmentNames(): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const key of COMMUNITIES_CACHE_KEYS) {
    const cached = readMemoryCache<Community[]>(key);
    if (!cached?.data) continue;
    for (const item of cached.data) {
      if (item.kind !== "department" || item.is_active === false) continue;
      const trimmed = item.name.trim();
      if (!trimmed) continue;
      const normalized = trimmed.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      names.push(trimmed);
    }
  }
  return names;
}

function normalizeDepartmentKey(value: string | null | undefined): string {
  return (value || "").trim().toLowerCase();
}

export interface GuestRecord {
  id: string;
  student_id?: string;
  event_id: string;
  event_slug: string;
  event_title: string;
  attendance_mode: AttendanceMode;
  student_name: string;
  student_email: string;
  student_phone: string;
  student_roll_number: string | null;
  department_name: string;
  program_level: ProgramLevel | null;
  year_of_study: number | null;
  academic_label: string;
  ticket_name: string | null;
  amount: number;
  status: RegistrationStatus;
  utr_number: string | null;
  payment_screenshot_url: string | null;
  assigned_upi_label: string | null;
  qr_token: string | null;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  certificate_sent_at: string | null;
  created_at: string;
  is_mock?: boolean;
}

const STATUS_TABS: readonly SlidingTabOption<GuestStatusFilter>[] = [
  { value: "all", label: "All" },
  { value: "confirmed", label: "Confirmed" },
  { value: "checked_in", label: "Checked In" },
  { value: "waitlisted", label: "Waitlisted" },
  { value: "pending_verification", label: "Pending Review" },
  { value: "cancelled", label: "Cancelled" },
];

// TODO(backend): Remove or disable fallback sample guests once all organizers have live registrations.
const FALLBACK_EVENTS: { id: string; slug: string; title: string; attendance_mode: AttendanceMode }[] = [
  { id: "demo-ev-1", slug: "techfest-2026", title: "TechFest 2026 — AI & Web Summit", attendance_mode: "dual" },
  { id: "demo-ev-2", slug: "commerce-conclave", title: "Annual Commerce Conclave", attendance_mode: "single" },
  { id: "demo-ev-3", slug: "code-sprint", title: "Campus Code Sprint 24h", attendance_mode: "single" },
];

const FALLBACK_GUESTS: GuestRecord[] = [
  {
    id: "g-101",
    event_id: "demo-ev-1",
    event_slug: "techfest-2026",
    event_title: "TechFest 2026 — AI & Web Summit",
    attendance_mode: "dual",
    student_name: "Aisha Mariyam",
    student_email: "aisha.m@campus.edu",
    student_phone: "+91 98470 11204",
    student_roll_number: "12",
    department_name: "BCA",
    program_level: "UG",
    year_of_study: 3,
    academic_label: "BCA · 3rd Year",
    ticket_name: "General Pass",
    amount: 150,
    status: "attended",
    utr_number: "435198204112",
    payment_screenshot_url: "https://placehold.co/600x800/DBEAFE/1D4ED8?text=UPI+Receipt+%E2%82%B9150",
    assigned_upi_label: "Tech Club UPI",
    qr_token: "EV-TF26-AISHA-101",
    morning_scanned_at: "2026-12-23T09:14:00+05:30",
    afternoon_scanned_at: "2026-12-23T14:05:00+05:30",
    certificate_sent_at: "2026-12-23T17:30:00+05:30",
    created_at: "2026-12-18T10:15:00+05:30",
    is_mock: true,
  },
  {
    id: "g-102",
    event_id: "demo-ev-1",
    event_slug: "techfest-2026",
    event_title: "TechFest 2026 — AI & Web Summit",
    attendance_mode: "dual",
    student_name: "Muhammed Nihal",
    student_email: "nihal.k@campus.edu",
    student_phone: "+91 97452 88319",
    student_roll_number: "8",
    department_name: "Computer Science",
    program_level: "PG",
    year_of_study: 1,
    academic_label: "Computer Science · PG 1st Year",
    ticket_name: "Workshop + Summit",
    amount: 250,
    status: "payment_pending",
    utr_number: "435281994021",
    payment_screenshot_url: "https://placehold.co/600x800/DBEAFE/1D4ED8?text=UPI+Proof+%E2%82%B9250",
    assigned_upi_label: "Tech Club UPI",
    qr_token: null,
    morning_scanned_at: null,
    afternoon_scanned_at: null,
    certificate_sent_at: null,
    created_at: "2026-12-21T16:40:00+05:30",
    is_mock: true,
  },
  {
    id: "g-103",
    event_id: "demo-ev-2",
    event_slug: "commerce-conclave",
    event_title: "Annual Commerce Conclave",
    attendance_mode: "single",
    student_name: "Fathima Sana",
    student_email: "sana.f@campus.edu",
    student_phone: "+91 99612 44018",
    student_roll_number: null,
    department_name: "Commerce",
    program_level: "UG",
    year_of_study: 2,
    academic_label: "Commerce · 2nd Year",
    ticket_name: "Free Student Pass",
    amount: 0,
    status: "registered",
    utr_number: null,
    payment_screenshot_url: null,
    assigned_upi_label: null,
    qr_token: "EV-CC26-SANA-103",
    morning_scanned_at: null,
    afternoon_scanned_at: null,
    certificate_sent_at: null,
    created_at: "2026-12-20T11:05:00+05:30",
    is_mock: true,
  },
  {
    id: "g-104",
    event_id: "demo-ev-3",
    event_slug: "code-sprint",
    event_title: "Campus Code Sprint 24h",
    attendance_mode: "single",
    student_name: "Arjun Krishnan",
    student_email: "arjun.kr@campus.edu",
    student_phone: "+91 94471 55209",
    student_roll_number: "41",
    department_name: "BCA",
    program_level: "UG",
    year_of_study: 4,
    academic_label: "BCA · 4th Year",
    ticket_name: "Team Lead Pass",
    amount: 300,
    status: "waitlisted",
    utr_number: null,
    payment_screenshot_url: null,
    assigned_upi_label: null,
    qr_token: null,
    morning_scanned_at: null,
    afternoon_scanned_at: null,
    certificate_sent_at: null,
    created_at: "2026-12-22T09:20:00+05:30",
    is_mock: true,
  },
  {
    id: "g-105",
    event_id: "demo-ev-1",
    event_slug: "techfest-2026",
    event_title: "TechFest 2026 — AI & Web Summit",
    attendance_mode: "dual",
    student_name: "Sneha Varghese",
    student_email: "sneha.v@campus.edu",
    student_phone: "+91 98950 61233",
    student_roll_number: "19",
    department_name: "English",
    program_level: "PG",
    year_of_study: 2,
    academic_label: "English · PG 2nd Year",
    ticket_name: "General Pass",
    amount: 150,
    status: "partial",
    utr_number: "435100882319",
    payment_screenshot_url: null,
    assigned_upi_label: "Tech Club UPI",
    qr_token: "EV-TF26-SNEHA-105",
    morning_scanned_at: "2026-12-23T09:32:00+05:30",
    afternoon_scanned_at: null,
    certificate_sent_at: null,
    created_at: "2026-12-19T14:12:00+05:30",
    is_mock: true,
  },
  {
    id: "g-106",
    event_id: "demo-ev-2",
    event_slug: "commerce-conclave",
    event_title: "Annual Commerce Conclave",
    attendance_mode: "single",
    student_name: "Rohan Dev",
    student_email: "rohan.d@campus.edu",
    student_phone: "+91 95390 77812",
    student_roll_number: null,
    department_name: "Physics",
    program_level: "UG",
    year_of_study: 1,
    academic_label: "Physics · 1st Year",
    ticket_name: "Free Student Pass",
    amount: 0,
    status: "rejected",
    utr_number: null,
    payment_screenshot_url: null,
    assigned_upi_label: null,
    qr_token: null,
    morning_scanned_at: null,
    afternoon_scanned_at: null,
    certificate_sent_at: null,
    created_at: "2026-12-17T18:05:00+05:30",
    is_mock: true,
  },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatAcademicLabel(
  dept: string,
  level: ProgramLevel | null,
  year: number | null
): string {
  const parts: string[] = [];
  if (level) parts.push(level);
  if (dept) parts.push(dept);
  if (year) {
    const ord = year === 1 ? "1st" : year === 2 ? "2nd" : year === 3 ? "3rd" : "4th";
    parts.push(`${ord} Year`);
  }
  return parts.join(" · ");
}

function parseAcademicLabel(label: string): {
  department: string;
  level: ProgramLevel | null;
  year: number | null;
} {
  if (!label) return { department: "General", level: null, year: null };
  const parts = label.split("·").map((p) => p.trim());
  const department = parts[0] || "General";
  const rest = parts.slice(1).join(" ");
  let level: ProgramLevel | null = null;
  if (/\bPG\b/i.test(rest)) level = "PG";
  else if (/\bUG\b/i.test(rest) || /\bYear\b/i.test(rest)) level = "UG";
  const yearMatch = rest.match(/([1-4])/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  return { department, level, year };
}

function formatStatusBadge(status: RegistrationStatus): { label: string; className: string } {
  switch (status) {
    case "attended":
      return {
        label: "Checked In",
        className: "bg-emerald-50/90 text-emerald-700 border-emerald-200/70",
      };
    case "partial":
      return {
        label: "Partial",
        className: "bg-blue-50/90 text-blue-700 border-blue-200/70",
      };
    case "registered":
      return {
        label: "Confirmed",
        className: "bg-blue-50/90 text-blue-700 border-blue-200/70",
      };
    case "waitlisted":
      return {
        label: "Waitlisted",
        className: "bg-amber-50/90 text-amber-700 border-amber-200/70",
      };
    case "payment_pending":
      return {
        label: "Pending Review",
        className: "bg-amber-50/90 text-amber-700 border-amber-200/70",
      };
    case "rejected":
      return {
        label: "Cancelled",
        className: "bg-rose-50/90 text-rose-700 border-rose-200/70",
      };
  }
}

function isPendingApprovalStatus(status: RegistrationStatus): boolean {
  return status === "waitlisted" || status === "payment_pending";
}

function isCheckInEligibleStatus(status: RegistrationStatus): boolean {
  return status === "registered" || status === "partial" || status === "attended";
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface GuestsPanelProps {
  event?: EventDetail;
  readOnly?: boolean;
  canApprove?: boolean;
  canScan?: boolean;
}

export function GuestsPanel({ event, readOnly = false, canApprove, canScan }: GuestsPanelProps) {
  const { user } = useAuth();
  const allowApprove = canApprove ?? (!readOnly || canApproveEventGuests(event, user));
  const allowScan = canScan ?? !readOnly;
  const isEventScoped = Boolean(event);
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMoreEvents, setLoadingMoreEvents] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);
  const [toast, setToast] = useState<{ kind: "success" | "info" | "error"; text: string } | null>(
    null
  );

  const [events, setEvents] = useState<
    { id: string; slug: string; title: string; attendance_mode: AttendanceMode }[]
  >([]);
  const [guests, setGuests] = useState<GuestRecord[]>([]);
  const [campusDepartments, setCampusDepartments] = useState<string[]>([]);

  // Filters
  const [selectedEventId, setSelectedEventId] = useState<string>(event?.id || "all");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<GuestStatusFilter>("all");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [programFilter, setProgramFilter] = useState<ProgramFilter>("all");
  const [yearFilter, setYearFilter] = useState<YearFilter>("all");

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(30);

  // Modals / Drawers
  const [activeGuest, setActiveGuest] = useState<GuestRecord | null>(null);
  const [renderedGuest, setRenderedGuest] = useState<GuestRecord | null>(null);
  const [busyGuestId, setBusyGuestId] = useState<string | null>(null);
  const [previewScreenshotUrl, setPreviewScreenshotUrl] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Add Guest form state
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newDept, setNewDept] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [newLevel, setNewLevel] = useState<ProgramLevel>("UG");
  const [newYear, setNewYear] = useState<number>(1);
  const [newEventId, setNewEventId] = useState<string>("");
  const [newStatus, setNewStatus] = useState<"registered" | "waitlisted" | "attended">("registered");
  const [showAdditionalDetails, setShowAdditionalDetails] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<
    "idle" | "checking" | "found" | "not_found" | "error"
  >("idle");
  const [lookupAlreadyRegistered, setLookupAlreadyRegistered] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addingGuest, setAddingGuest] = useState(false);
  const lookupSeqRef = useRef(0);
  const lastLookedUpKeyRef = useRef<string>("");
  const loadGuestsSeqRef = useRef(0);

  const resetAddGuestModal = useCallback(() => {
    lookupSeqRef.current += 1;
    lastLookedUpKeyRef.current = "";
    setNewEmail("");
    setNewName("");
    setNewPhone("");
    setNewDept(FALLBACK_DEPARTMENTS[0].name);
    setNewLevel("UG");
    setNewYear(1);
    setNewStatus("registered");
    setShowAdditionalDetails(false);
    setLookupStatus("idle");
    setLookupAlreadyRegistered(false);
    setAddError(null);
    setAddingGuest(false);
  }, []);

  const closeAddGuestModal = useCallback(() => {
    setAddOpen(false);
    resetAddGuestModal();
  }, [resetAddGuestModal]);

  const openGuestDrawer = useCallback((guest: GuestRecord) => {
    setActiveGuest(guest);
    setRenderedGuest(guest);
  }, []);

  const guestSheet = useBottomSheet<HTMLElement>({
    open: Boolean(activeGuest),
    onClose: () => setActiveGuest(null),
    suspendClose: Boolean(previewScreenshotUrl),
    onAfterClose: () => setRenderedGuest(null),
  });

  const addGuestSheet = useBottomSheet({
    open: addOpen,
    onClose: closeAddGuestModal,
    suspendClose: addingGuest,
  });

  const displayGuest = activeGuest ?? renderedGuest;

  const departmentOptions = useMemo(() => {
    const names = FALLBACK_DEPARTMENTS.map((d) => d.name);
    if (newDept && !names.some((n) => n.toLowerCase() === newDept.toLowerCase())) {
      return [newDept, ...names];
    }
    return names;
  }, [newDept]);

  const runEmailLookup = useCallback(
    async (rawEmail: string, targetEventId: string) => {
      const normalized = rawEmail.trim().toLowerCase();
      if (!normalized || !EMAIL_REGEX.test(normalized)) {
        lookupSeqRef.current += 1;
        lastLookedUpKeyRef.current = "";
        setLookupStatus("idle");
        setLookupAlreadyRegistered(false);
        return;
      }

      const targetEv = events.find((ev) => ev.id === targetEventId) || events[0];
      if (!targetEv) return;

      const lookupKey = `${targetEv.id}::${normalized}`;
      if (lastLookedUpKeyRef.current === lookupKey) {
        return;
      }

      const seq = ++lookupSeqRef.current;
      setLookupStatus("checking");
      setAddError(null);

      // Demo / unauthenticated preview fallback: check in-memory roster only
      if (usingFallback || targetEv.id.startsWith("demo-") || !getAccessToken()) {
        const localMatch = guests.find(
          (g) => g.student_email.trim().toLowerCase() === normalized
        );
        if (lookupSeqRef.current !== seq) return;
        lastLookedUpKeyRef.current = lookupKey;
        if (localMatch) {
          setLookupStatus("found");
          setLookupAlreadyRegistered(
            guests.some(
              (g) =>
                g.event_id === targetEv.id &&
                g.student_email.trim().toLowerCase() === normalized &&
                g.status !== "rejected"
            )
          );
          setNewName(localMatch.student_name);
          setNewPhone(localMatch.student_phone || "");
          if (localMatch.department_name) setNewDept(localMatch.department_name);
          if (localMatch.program_level) setNewLevel(localMatch.program_level);
          if (localMatch.year_of_study) setNewYear(localMatch.year_of_study);
          setShowAdditionalDetails(true);
        } else {
          setLookupStatus("not_found");
          setLookupAlreadyRegistered(false);
        }
        return;
      }

      try {
        const res = await registrationsApi.lookupGuestByEmail(targetEv.id, normalized);
        if (lookupSeqRef.current !== seq) return;
        lastLookedUpKeyRef.current = lookupKey;
        if (res.found) {
          setLookupStatus("found");
          setLookupAlreadyRegistered(Boolean(res.already_registered));
          setNewName(res.full_name || "");
          setNewPhone(res.phone || "");
          if (res.department_name) setNewDept(res.department_name);
          if (res.program_level === "UG" || res.program_level === "PG") {
            setNewLevel(res.program_level);
          }
          if (typeof res.year_of_study === "number" && res.year_of_study >= 1) {
            setNewYear(res.year_of_study);
          }
          setShowAdditionalDetails(true);
        } else {
          setLookupStatus("not_found");
          setLookupAlreadyRegistered(false);
        }
      } catch (err) {
        if (lookupSeqRef.current !== seq) return;
        setLookupStatus("error");
        setLookupAlreadyRegistered(false);
        setAddError(
          err instanceof ApiError ? err.message : "Could not look up that email right now."
        );
      }
    },
    [events, guests, usingFallback]
  );

  useEffect(() => {
    if (!addOpen) return;
    const normalized = newEmail.trim().toLowerCase();
    if (!normalized || !EMAIL_REGEX.test(normalized)) {
      lookupSeqRef.current += 1;
      lastLookedUpKeyRef.current = "";
      setLookupStatus("idle");
      setLookupAlreadyRegistered(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void runEmailLookup(normalized, newEventId);
    }, 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [addOpen, newEmail, newEventId, runEmailLookup]);

  useEffect(() => {
    setMounted(true);
    setCampusDepartments(getCachedDepartmentNames());
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadGuests = useCallback(
    async (options?: { silent?: boolean }) => {
      const seq = ++loadGuestsSeqRef.current;
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      setLoadingMoreEvents(false);
      const token = getAccessToken();

      if (event) {
        const scopedMeta = {
          id: event.id,
          slug: event.slug,
          title: event.title,
          attendance_mode: event.attendance_mode || ("single" as AttendanceMode),
        };
        setEvents([scopedMeta]);
        setSelectedEventId(event.id);
        setNewEventId(event.id);

        if (!token) {
          if (loadGuestsSeqRef.current !== seq) return;
          setGuests([]);
          setUsingFallback(false);
          if (!silent) setLoading(false);
          return;
        }

        try {
          const [queueRes, rosterRes] = await Promise.all([
            registrationsApi.verificationQueue(event.id).catch(() => null),
            attendanceApi.roster(event.id).catch(() => null),
          ]);
          if (loadGuestsSeqRef.current !== seq) return;

          const resolvedMode: AttendanceMode =
            rosterRes?.attendance_mode || event.attendance_mode || "single";
          const rosterMap = new Map(
            (rosterRes?.entries || []).map((entry) => [entry.registration_id, entry])
          );

          const mapped: GuestRecord[] = (queueRes?.registrations || []).map((reg) => {
            const rosterEntry = rosterMap.get(reg.id);
            const parsed = parseAcademicLabel(reg.student_academic_label);
            return {
              id: reg.id,
              student_id: reg.student_id,
              event_id: event.id,
              event_slug: event.slug,
              event_title: event.title,
              attendance_mode: reg.attendance_mode || resolvedMode,
              student_name: reg.student_name,
              student_email: reg.student_email,
              student_phone: reg.student_phone,
              student_roll_number: reg.student_roll_number,
              department_name:
                (rosterEntry?.department_name || "").trim() ||
                (typeof reg.student_department_name === "string"
                  ? reg.student_department_name.trim()
                  : parsed.department),
              program_level:
                (rosterEntry?.program_level as ProgramLevel | null) || parsed.level,
              year_of_study: rosterEntry?.year_of_study ?? parsed.year,
              academic_label: reg.student_academic_label,
              ticket_name: reg.ticket_name,
              amount: Number(reg.amount || 0),
              status: reg.status,
              utr_number: reg.utr_number,
              payment_screenshot_url: reg.payment_screenshot_url,
              assigned_upi_label: reg.assigned_upi_label,
              qr_token: reg.qr_token,
              morning_scanned_at: reg.morning_scanned_at,
              afternoon_scanned_at: reg.afternoon_scanned_at,
              certificate_sent_at: reg.certificate_sent_at,
              created_at: reg.created_at,
            };
          });

          setGuests(mapped);
          setUsingFallback(false);
        } catch {
          if (loadGuestsSeqRef.current !== seq) return;
          if (!silent) setGuests([]);
          setUsingFallback(false);
        } finally {
          if (loadGuestsSeqRef.current === seq && !silent) setLoading(false);
        }
        return;
      }

      if (!token) {
        if (loadGuestsSeqRef.current !== seq) return;
        setEvents(FALLBACK_EVENTS);
        setGuests(FALLBACK_GUESTS);
        setNewEventId(FALLBACK_EVENTS[0].id);
        setUsingFallback(true);
        if (!silent) setLoading(false);
        return;
      }

      try {
        const managed: EventSummary[] = await eventsApi.listManaged(
          undefined,
          silent ? { force: true } : undefined
        );
        if (loadGuestsSeqRef.current !== seq) return;

        if (managed.length === 0) {
          setEvents(FALLBACK_EVENTS);
          setGuests(FALLBACK_GUESTS);
          setNewEventId(FALLBACK_EVENTS[0].id);
          setUsingFallback(true);
          if (!silent) setLoading(false);
          return;
        }

        const eventMeta = managed.map((ev) => ({
          id: ev.id,
          slug: ev.slug,
          title: ev.title,
          attendance_mode: "single" as AttendanceMode,
        }));
        setEvents(eventMeta);
        setNewEventId((prev) =>
          eventMeta.some((e) => e.id === prev) ? prev : eventMeta[0].id
        );

        const fetchEventGuests = async (ev: EventSummary): Promise<GuestRecord[]> => {
          const [queueRes, rosterRes] = await Promise.all([
            registrationsApi.verificationQueue(ev.id).catch(() => null),
            attendanceApi.roster(ev.id).catch(() => null),
          ]);

          const resolvedMode: AttendanceMode = rosterRes?.attendance_mode || "single";
          const rosterMap = new Map(
            (rosterRes?.entries || []).map((entry) => [entry.registration_id, entry])
          );

          return (queueRes?.registrations || []).map((reg) => {
            const rosterEntry = rosterMap.get(reg.id);
            const parsed = parseAcademicLabel(reg.student_academic_label);
            return {
              id: reg.id,
              student_id: reg.student_id,
              event_id: ev.id,
              event_slug: ev.slug,
              event_title: ev.title,
              attendance_mode: reg.attendance_mode || resolvedMode,
              student_name: reg.student_name,
              student_email: reg.student_email,
              student_phone: reg.student_phone,
              student_roll_number: reg.student_roll_number,
              department_name:
                (rosterEntry?.department_name || "").trim() ||
                (typeof reg.student_department_name === "string"
                  ? reg.student_department_name.trim()
                  : parsed.department),
              program_level:
                (rosterEntry?.program_level as ProgramLevel | null) || parsed.level,
              year_of_study: rosterEntry?.year_of_study ?? parsed.year,
              academic_label: reg.student_academic_label,
              ticket_name: reg.ticket_name,
              amount: Number(reg.amount || 0),
              status: reg.status,
              utr_number: reg.utr_number,
              payment_screenshot_url: reg.payment_screenshot_url,
              assigned_upi_label: reg.assigned_upi_label,
              qr_token: reg.qr_token,
              morning_scanned_at: reg.morning_scanned_at,
              afternoon_scanned_at: reg.afternoon_scanned_at,
              certificate_sent_at: reg.certificate_sent_at,
              created_at: reg.created_at,
            };
          });
        };

        // Load first event immediately so page 1 renders without waiting for all batches
        const targetEvents = managed.slice(0, 8);
        const firstGuests = await fetchEventGuests(targetEvents[0]);
        if (loadGuestsSeqRef.current !== seq) return;

        let hasAnyGuest = firstGuests.length > 0;
        if (hasAnyGuest) {
          setGuests(firstGuests);
          setUsingFallback(false);
          if (!silent) setLoading(false);
        } else if (targetEvents.length === 1) {
          setGuests(FALLBACK_GUESTS);
          setEvents(FALLBACK_EVENTS);
          setNewEventId(FALLBACK_EVENTS[0].id);
          setUsingFallback(true);
          if (!silent) setLoading(false);
        }

        const remainingEvents = targetEvents.slice(1);
        if (remainingEvents.length > 0) {
          setLoadingMoreEvents(true);
          const mergeBatch = (batch: GuestRecord[]) => {
            if (loadGuestsSeqRef.current !== seq || batch.length === 0) return;
            const wasEmpty = !hasAnyGuest;
            hasAnyGuest = true;
            setUsingFallback(false);
            setGuests((prev) => {
              const base = wasEmpty ? [] : prev;
              const seen = new Set(base.map((g) => g.id));
              const additions = batch.filter((g) => !seen.has(g.id));
              return additions.length > 0 ? [...base, ...additions] : base;
            });
            if (wasEmpty && !silent) setLoading(false);
          };

          const remainingTasks = remainingEvents.map(async (ev) => {
            const batch = await fetchEventGuests(ev);
            mergeBatch(batch);
            return batch;
          });

          void Promise.all(remainingTasks).finally(() => {
            if (loadGuestsSeqRef.current !== seq) return;
            setLoadingMoreEvents(false);
            if (!hasAnyGuest) {
              setGuests(FALLBACK_GUESTS);
              setEvents(FALLBACK_EVENTS);
              setNewEventId(FALLBACK_EVENTS[0].id);
              setUsingFallback(true);
              if (!silent) setLoading(false);
            }
          });
        } else {
          setLoadingMoreEvents(false);
        }
      } catch {
        if (loadGuestsSeqRef.current !== seq) return;
        setLoadingMoreEvents(false);
        if (!silent) {
          setEvents(FALLBACK_EVENTS);
          setGuests(FALLBACK_GUESTS);
          setNewEventId(FALLBACK_EVENTS[0].id);
          setUsingFallback(true);
          setLoading(false);
        }
      }
    },
    [event]
  );

  useEffect(() => {
    void loadGuests();
    return () => {
      loadGuestsSeqRef.current += 1;
    };
  }, [loadGuests]);

  useDataSync(
    ["users", "communities", "registrations", "events"],
    (syncEvent: DataSyncPayload) => {
      if (syncEvent.topic === "users") {
        if (syncEvent.userId && syncEvent.deleted) {
          setGuests((prev) => prev.filter((g) => g.student_id !== syncEvent.userId));
          setActiveGuest((prev) =>
            prev && prev.student_id === syncEvent.userId ? null : prev
          );
          setRenderedGuest((prev) =>
            prev && prev.student_id === syncEvent.userId ? null : prev
          );
        } else if (syncEvent.userId || syncEvent.userPatch?.email) {
          const up = syncEvent.userPatch;
          const targetEmail = up?.email?.trim().toLowerCase();
          const patchGuest = (g: GuestRecord): GuestRecord => {
            const matchesId = Boolean(syncEvent.userId && g.student_id === syncEvent.userId);
            const matchesEmail = Boolean(
              targetEmail && g.student_email.trim().toLowerCase() === targetEmail
            );
            if (!matchesId && !matchesEmail) return g;
            const nextDept =
              up?.departmentName ?? syncEvent.departmentName ?? g.department_name;
            const nextLevel =
              up?.programLevel !== undefined
                ? ((up.programLevel as ProgramLevel | null) ?? null)
                : g.program_level;
            const nextYear =
              up?.yearOfStudy !== undefined ? up.yearOfStudy : g.year_of_study;
            return {
              ...g,
              student_name: up?.fullName ?? g.student_name,
              student_phone: up?.phone ?? g.student_phone,
              student_roll_number:
                up?.rollNumber !== undefined ? up.rollNumber : g.student_roll_number,
              department_name: nextDept,
              program_level: nextLevel,
              year_of_study: nextYear,
              academic_label:
                up?.academicLabel ?? formatAcademicLabel(nextDept, nextLevel, nextYear),
            };
          };
          setGuests((prev) => prev.map(patchGuest));
          setActiveGuest((prev) => (prev ? patchGuest(prev) : prev));
          setRenderedGuest((prev) => (prev ? patchGuest(prev) : prev));
        }
      }

      if (syncEvent.topic === "communities") {
        setCampusDepartments(getCachedDepartmentNames());
      }

      if (
        (syncEvent.source !== "GuestsPanel" || syncEvent.fromBroadcast) &&
        !usingFallback &&
        getAccessToken()
      ) {
        void loadGuests({ silent: true });
      }
    }
  );

  // Scoped by selected event first for summary stats
  const eventScopedGuests = useMemo(() => {
    if (selectedEventId === "all") return guests;
    return guests.filter((g) => g.event_id === selectedEventId);
  }, [guests, selectedEventId]);

  const departmentFilterOptions = useMemo(() => {
    const seen = new Map<string, string>();
    let hasWithoutDepartment = false;

    for (const g of eventScopedGuests) {
      const trimmed = (g.department_name || "").trim();
      if (!trimmed) {
        hasWithoutDepartment = true;
        continue;
      }
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, trimmed);
      }
    }

    for (const deptName of campusDepartments) {
      const trimmed = deptName.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, trimmed);
      }
    }

    const sorted = Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
    return {
      departments: sorted,
      hasWithoutDepartment,
    };
  }, [eventScopedGuests, campusDepartments]);

  useEffect(() => {
    if (loading || departmentFilter === "all") return;
    if (departmentFilter === NO_DEPARTMENT_VALUE) {
      if (!departmentFilterOptions.hasWithoutDepartment) {
        setDepartmentFilter("all");
      }
      return;
    }
    const target = normalizeDepartmentKey(departmentFilter);
    const exists = departmentFilterOptions.departments.some(
      (name) => normalizeDepartmentKey(name) === target
    );
    if (!exists) {
      setDepartmentFilter("all");
    }
  }, [loading, departmentFilter, departmentFilterOptions]);

  const summaryStats = useMemo(() => {
    const total = eventScopedGuests.filter((g) => g.status !== "rejected").length;
    const checkedIn = eventScopedGuests.filter(
      (g) => g.status === "attended" || g.status === "partial"
    ).length;
    const waitlisted = eventScopedGuests.filter((g) => g.status === "waitlisted").length;
    const pendingPayment = eventScopedGuests.filter((g) => g.status === "payment_pending").length;
    const pct = total > 0 ? Math.round((checkedIn / total) * 100) : 0;
    return { total, checkedIn, pct, waitlisted, pendingPayment };
  }, [eventScopedGuests]);

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    const deptTarget = normalizeDepartmentKey(departmentFilter);
    return eventScopedGuests.filter((g) => {
      if (statusFilter === "confirmed" && g.status !== "registered") return false;
      if (statusFilter === "checked_in" && g.status !== "attended" && g.status !== "partial")
        return false;
      if (statusFilter === "waitlisted" && g.status !== "waitlisted") return false;
      if (statusFilter === "pending_verification" && g.status !== "payment_pending") return false;
      if (statusFilter === "cancelled" && g.status !== "rejected") return false;

      if (departmentFilter === NO_DEPARTMENT_VALUE) {
        if ((g.department_name || "").trim()) return false;
      } else if (departmentFilter !== "all") {
        if (normalizeDepartmentKey(g.department_name) !== deptTarget) return false;
      }

      if (programFilter !== "all" && g.program_level !== programFilter) return false;
      if (yearFilter !== "all" && String(g.year_of_study ?? "") !== yearFilter) return false;

      if (q) {
        const haystack = [
          g.student_name,
          g.student_email,
          g.student_phone,
          g.department_name,
          g.event_title,
          g.student_roll_number || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [eventScopedGuests, search, statusFilter, departmentFilter, programFilter, yearFilter]);

  useEffect(() => {
    setPage(1);
  }, [selectedEventId, search, statusFilter, departmentFilter, programFilter, yearFilter]);

  const totalGuestPages = Math.max(1, Math.ceil(filteredGuests.length / pageSize));
  const currentGuestPage = Math.min(page, totalGuestPages);
  const paginatedGuests = useMemo(() => {
    const start = (currentGuestPage - 1) * pageSize;
    return filteredGuests.slice(start, start + pageSize);
  }, [filteredGuests, currentGuestPage, pageSize]);

  const selectedEventObj = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId]
  );

  const showToast = (kind: "success" | "info" | "error", text: string) => {
    setToast({ kind, text });
  };

  const updateGuestLocal = (id: string, patch: Partial<GuestRecord>) => {
    setGuests((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
    setActiveGuest((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
    setRenderedGuest((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
  };

  const handleApprove = async (guest: GuestRecord) => {
    if (!allowApprove || busyGuestId === guest.id) return;
    const action = guest.status === "payment_pending" ? "verify_payment" : "approve_waitlist";
    setBusyGuestId(guest.id);
    try {
      if (!guest.is_mock && getAccessToken()) {
        const updated = await registrationsApi.review(guest.event_id, guest.id, action);
        updateGuestLocal(guest.id, {
          status: updated.status,
          qr_token: updated.qr_token,
        });
        emitDataSync("registrations", {
          source: "GuestsPanel",
          action: "update",
          eventId: guest.event_id,
          registrationId: guest.id,
        });
        showToast("success", `${guest.student_name} approved.`);
        return;
      }
      updateGuestLocal(guest.id, {
        status: "registered",
        qr_token: guest.qr_token || `EV-${guest.id.toUpperCase()}`,
      });
      showToast("success", `${guest.student_name} approved.`);
    } catch (err) {
      showToast("error", err instanceof ApiError ? err.message : "Could not approve guest.");
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleRejectPayment = async (guest: GuestRecord) => {
    if (!allowApprove || busyGuestId === guest.id) return;
    setBusyGuestId(guest.id);
    try {
      if (!guest.is_mock && getAccessToken()) {
        const updated = await registrationsApi.review(
          guest.event_id,
          guest.id,
          guest.status === "payment_pending" ? "reject_payment" : "reject_waitlist"
        );
        updateGuestLocal(guest.id, { status: updated.status });
        emitDataSync("registrations", {
          source: "GuestsPanel",
          action: "update",
          eventId: guest.event_id,
          registrationId: guest.id,
        });
        showToast("info", `${guest.student_name} marked as cancelled.`);
        return;
      }
      updateGuestLocal(guest.id, { status: "rejected" });
      showToast("info", `${guest.student_name} marked as cancelled.`);
    } catch (err) {
      showToast("error", err instanceof ApiError ? err.message : "Action failed.");
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleMoveToWaitlist = (guest: GuestRecord) => {
    if (readOnly) return;
    // TODO(backend): Wire dedicated move-to-waitlist endpoint when available on Django Ninja.
    updateGuestLocal(guest.id, { status: "waitlisted" });
    showToast("info", `${guest.student_name} moved to waitlist.`);
  };

  const handleRemoveGuest = async (guest: GuestRecord) => {
    if (readOnly || busyGuestId === guest.id) return;
    setBusyGuestId(guest.id);
    try {
      if (!guest.is_mock && getAccessToken()) {
        await registrationsApi.remove(guest.event_id, guest.id);
        emitDataSync("registrations", {
          source: "GuestsPanel",
          action: "delete",
          eventId: guest.event_id,
          registrationId: guest.id,
          deleted: true,
        });
      }
      setGuests((prev) => prev.filter((g) => g.id !== guest.id));
      if (activeGuest?.id === guest.id) setActiveGuest(null);
      showToast("info", `${guest.student_name} removed from list.`);
    } catch (err) {
      showToast(
        "error",
        err instanceof ApiError ? err.message : "Could not remove guest."
      );
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleToggleCheckIn = async (
    guest: GuestRecord,
    session: "auto" | "morning" | "afternoon" = "auto"
  ) => {
    if (!allowScan || !isCheckInEligibleStatus(guest.status) || busyGuestId === guest.id) {
      return;
    }
    const nowIso = new Date().toISOString();
    setBusyGuestId(guest.id);
    try {
      if (!guest.is_mock && getAccessToken()) {
        const res = await attendanceApi.scan(guest.event_id, {
          registration_id: guest.id,
          session,
          source: "manual",
        });
        updateGuestLocal(guest.id, {
          status: res.status,
          morning_scanned_at: res.morning_scanned_at,
          afternoon_scanned_at: res.afternoon_scanned_at,
        });
        emitDataSync("registrations", {
          source: "GuestsPanel",
          action: "update",
          eventId: guest.event_id,
          registrationId: guest.id,
        });
        showToast("success", res.message || `Checked in ${guest.student_name}.`);
        return;
      }

      if (guest.attendance_mode === "dual" && session !== "auto") {
        const nextMorning =
          session === "morning"
            ? guest.morning_scanned_at
              ? null
              : nowIso
            : guest.morning_scanned_at;
        const nextAfternoon =
          session === "afternoon"
            ? guest.afternoon_scanned_at
              ? null
              : nowIso
            : guest.afternoon_scanned_at;
        const nextStatus: RegistrationStatus =
          nextMorning && nextAfternoon
            ? "attended"
            : nextMorning || nextAfternoon
              ? "partial"
              : "registered";
        updateGuestLocal(guest.id, {
          morning_scanned_at: nextMorning,
          afternoon_scanned_at: nextAfternoon,
          status: nextStatus,
        });
        showToast("success", `Updated ${session} check-in for ${guest.student_name}.`);
        return;
      }

      const isChecked = guest.status === "attended";
      updateGuestLocal(guest.id, {
        status: isChecked ? "registered" : "attended",
        morning_scanned_at: isChecked ? null : nowIso,
        afternoon_scanned_at:
          guest.attendance_mode === "dual" ? (isChecked ? null : nowIso) : null,
      });
      showToast(
        "success",
        isChecked ? `Reverted check-in for ${guest.student_name}.` : `Checked in ${guest.student_name}.`
      );
    } catch (err) {
      showToast("error", err instanceof ApiError ? err.message : "Check-in failed.");
    } finally {
      setBusyGuestId(null);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "Name",
      "Email",
      "Phone",
      "Roll Number",
      "Department",
      "Program",
      "Year",
      "Event",
      "Ticket",
      "Amount (INR)",
      "Status",
      "Morning Check-In",
      "Afternoon Check-In",
    ];
    const rows = filteredGuests.map((g) => [
      g.student_name,
      g.student_email,
      g.student_phone,
      g.student_roll_number || "",
      g.department_name,
      g.program_level || "",
      g.year_of_study ? String(g.year_of_study) : "",
      g.event_title,
      g.ticket_name || "",
      String(g.amount),
      g.status,
      g.morning_scanned_at || "",
      g.afternoon_scanned_at || "",
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `passiffy-guests-${selectedEventObj?.slug || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("success", `Exported ${filteredGuests.length} guest records to CSV.`);
  };

  const handleAddGuestSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const targetEv = events.find((ev) => ev.id === newEventId) || events[0];
    if (!targetEv) return;

    const normalizedEmail = newEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setAddError("Enter a valid email address.");
      return;
    }
    if (lookupStatus !== "found" && newName.trim().length < 2) {
      setAddError("Full name is required for walk-in guests without an account.");
      return;
    }

    setAddError(null);
    setAddingGuest(true);

    if (!usingFallback && !targetEv.id.startsWith("demo-") && getAccessToken()) {
      try {
        const reg = await registrationsApi.addManualGuest(targetEv.id, {
          email: normalizedEmail,
          status: newStatus,
          full_name: newName.trim() || undefined,
          phone: newPhone.trim() || undefined,
          department: showAdditionalDetails ? newDept : undefined,
          program_level: showAdditionalDetails ? newLevel : undefined,
          year_of_study: showAdditionalDetails ? newYear : undefined,
        });
        const parsed = parseAcademicLabel(reg.student_academic_label);
        const added: GuestRecord = {
          id: reg.id,
          student_id: reg.student_id,
          event_id: reg.event_id,
          event_slug: reg.event_slug,
          event_title: reg.event_title,
          attendance_mode: (reg.attendance_mode as AttendanceMode) || targetEv.attendance_mode,
          student_name: reg.student_name,
          student_email: reg.student_email,
          student_phone: reg.student_phone,
          student_roll_number: reg.student_roll_number,
          department_name:
            typeof reg.student_department_name === "string"
              ? reg.student_department_name.trim()
              : parsed.department,
          program_level: (reg.student_program_level as ProgramLevel | null) || parsed.level,
          year_of_study: reg.student_year_of_study ?? parsed.year,
          academic_label:
            reg.student_academic_label ||
            formatAcademicLabel(
              reg.student_department_name || parsed.department,
              (reg.student_program_level as ProgramLevel | null) || parsed.level,
              reg.student_year_of_study ?? parsed.year
            ),
          ticket_name: reg.ticket_name || "Walk-in / Manual",
          amount: Number(reg.amount || 0),
          status: reg.status,
          utr_number: reg.utr_number,
          payment_screenshot_url: reg.payment_screenshot_url,
          assigned_upi_label: reg.assigned_upi_label,
          qr_token: reg.qr_token,
          morning_scanned_at: reg.morning_scanned_at,
          afternoon_scanned_at: reg.afternoon_scanned_at,
          certificate_sent_at: reg.certificate_sent_at,
          created_at: reg.created_at,
        };
        setGuests((prev) => [added, ...prev.filter((g) => g.id !== added.id)]);
        emitDataSync("registrations", {
          source: "GuestsPanel",
          action: "create",
          eventId: added.event_id,
          registrationId: added.id,
        });
        closeAddGuestModal();
        showToast("success", `Added ${added.student_name} to ${targetEv.title}.`);
      } catch (err) {
        setAddError(
          err instanceof ApiError ? err.message : "Could not add guest. Please try again."
        );
      } finally {
        setAddingGuest(false);
      }
      return;
    }

    // Preview / unauthenticated local fallback
    const resolvedDept = showAdditionalDetails ? newDept : FALLBACK_DEPARTMENTS[0].name;
    const resolvedLevel = showAdditionalDetails ? newLevel : null;
    const resolvedYear = showAdditionalDetails ? newYear : null;
    const created: GuestRecord = {
      id: `local-${Date.now()}`,
      event_id: targetEv.id,
      event_slug: targetEv.slug,
      event_title: targetEv.title,
      attendance_mode: targetEv.attendance_mode,
      student_name: newName.trim(),
      student_email: normalizedEmail,
      student_phone: newPhone.trim(),
      student_roll_number: null,
      department_name: resolvedDept,
      program_level: resolvedLevel,
      year_of_study: resolvedYear,
      academic_label: formatAcademicLabel(resolvedDept, resolvedLevel, resolvedYear),
      ticket_name: "Walk-in / Manual",
      amount: 0,
      status: newStatus,
      utr_number: null,
      payment_screenshot_url: null,
      assigned_upi_label: null,
      qr_token:
        newStatus === "registered" || newStatus === "attended"
          ? `EV-WALKIN-${Date.now().toString().slice(-5)}`
          : null,
      morning_scanned_at: newStatus === "attended" ? new Date().toISOString() : null,
      afternoon_scanned_at: null,
      certificate_sent_at: null,
      created_at: new Date().toISOString(),
      is_mock: true,
    };

    setGuests((prev) => [created, ...prev]);
    closeAddGuestModal();
    showToast("success", `Added ${created.student_name} to ${targetEv.title}.`);
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading guests">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Skeleton className="h-10 w-48 rounded-md" />
            <Skeleton className="h-10 w-28 rounded-md" />
            <Skeleton className="h-10 w-28 rounded-md" />
            <Skeleton className="h-10 w-36 rounded-md" />
          </div>
        </header>
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="glass-panel rounded-lg p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="w-9 h-9 rounded-md" />
              </div>
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-3.5 w-24" />
            </div>
          ))}
        </section>
        <section className="glass-panel rounded-lg p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-10 flex-1 min-w-[200px] rounded-md" />
            <Skeleton className="h-10 w-36 rounded-md" />
            <Skeleton className="h-10 w-32 rounded-md" />
            <Skeleton className="h-10 w-28 rounded-md" />
          </div>
          <Skeleton className="h-10 w-full max-w-xl rounded-md" />
        </section>
        <section className="glass-panel rounded-lg p-4 flex flex-col gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-md p-3.5 glass-input flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <Skeleton className="w-9 h-9 rounded-full shrink-0" />
                <div className="flex flex-col gap-1.5 flex-1">
                  <Skeleton className="h-4 w-44 max-w-full" />
                  <Skeleton className="h-3.5 w-56 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-6 w-24 rounded-full hidden sm:block" />
              <Skeleton className="h-8 w-28 rounded-md shrink-0" />
            </div>
          ))}
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 md:gap-6">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-[88px] md:bottom-6 right-4 md:right-6 z-50 glass-popover text-white px-4 py-3 rounded-lg flex items-center gap-2.5 text-body-sm font-label animate-fade-in-up"
        >
          {toast.kind === "error" ? (
            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Mobile Compact Action Bar (when nested in Event Management Hub) */}
      {isEventScoped && (
        <div className="md:hidden flex items-center justify-end gap-2">
          {!readOnly && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="btn-glass-primary min-h-[40px] px-3.5 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Guest</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="btn-glass-secondary min-h-[40px] px-3.5 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>
      )}

      {/* Header & Event Selector */}
      <header
        className={`${
          isEventScoped ? "hidden md:flex" : "flex"
        } flex-col lg:flex-row lg:items-center lg:justify-between gap-4`}
      >
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-headline text-headline-lg text-on-surface">Guests</h1>
            {usingFallback && (
              <span className="px-2.5 py-0.5 rounded-full glass-subtle text-[11px] font-label text-primary">
                Preview Roster
              </span>
            )}
            {loadingMoreEvents && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full glass-subtle text-[11px] font-label text-primary"
              >
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                <span>Loading more events…</span>
              </span>
            )}
          </div>
          <p className="font-body text-body-md text-on-surface-secondary">
            {isEventScoped
              ? "Manage registrations, verify UPI proofs, and track QR check-ins for this event."
              : "Manage registrations, verify UPI proofs, and track QR check-ins across events."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!isEventScoped && (
            <select
              aria-label="Filter by event"
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="h-10 px-3 rounded-md glass-input font-label text-label-md text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              <option value="all">All Events ({events.length})</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="h-10 px-3.5 rounded-md bg-primary text-on-primary border border-white/20 shadow-[0_4px_14px_rgba(29,78,216,0.22),inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-primary-hover hover:-translate-y-px active:scale-[0.98] transition-all duration-300 ease-out font-label text-label-md inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" aria-hidden="true" />
              <span>Add Guest</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="h-10 px-3.5 rounded-md glass-input font-label text-label-md text-on-surface hover:text-primary hover:border-primary/50 hover:-translate-y-px active:scale-[0.98] transition-all duration-300 ease-out inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>
      </header>

      {/* Summary Strip (2x2 compact on mobile, 4-col on desktop) */}
      <section aria-label="Guest stats" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-4">
        <div className="glass-panel md:glass-card-interactive rounded-[16px] md:rounded-lg p-3 md:p-5 flex flex-row items-center justify-between md:flex-col md:items-stretch md:gap-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between">
            <span className="text-[11px] font-medium text-on-surface-muted md:font-label md:text-label-sm md:text-on-surface-secondary">
              Total Registered
            </span>
            <span className="hidden md:flex w-9 h-9 rounded-md bg-primary-container/80 border border-white/40 text-primary items-center justify-center">
              <Users className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="md:hidden font-headline text-[20px] font-bold text-on-surface tabular-nums leading-tight mt-0.5">
              {summaryStats.total}
            </span>
          </div>
          <span className="md:hidden w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
          <span className="hidden md:inline font-headline text-2xl font-bold text-on-surface tabular-nums">
            {summaryStats.total}
          </span>
          <span className="hidden md:inline font-body text-body-sm text-on-surface-muted">
            Active seats across selection
          </span>
        </div>

        <div className="glass-panel md:glass-card-interactive rounded-[16px] md:rounded-lg p-3 md:p-5 flex flex-row items-center justify-between md:flex-col md:items-stretch md:gap-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between">
            <span className="text-[11px] font-medium text-on-surface-muted md:font-label md:text-label-sm md:text-on-surface-secondary">
              Checked In
            </span>
            <span className="hidden md:flex w-9 h-9 rounded-md bg-status-live-bg/90 border border-white/40 text-status-live items-center justify-center">
              <UserCheck className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="md:hidden font-headline text-[20px] font-bold text-on-surface tabular-nums leading-tight mt-0.5">
              {summaryStats.checkedIn}
            </span>
          </div>
          <span className="md:hidden w-2.5 h-2.5 rounded-full bg-[#1D4ED8] shrink-0" aria-hidden="true" />
          <div className="hidden md:flex items-baseline gap-2">
            <span className="font-headline text-2xl font-bold text-on-surface tabular-nums">
              {summaryStats.checkedIn}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-status-live-bg text-status-live font-label text-label-sm tabular-nums">
              {summaryStats.pct}%
            </span>
          </div>
          <span className="hidden md:inline font-body text-body-sm text-on-surface-muted">
            Verified QR &amp; manual scans
          </span>
        </div>

        <div className="glass-panel md:glass-card-interactive rounded-[16px] md:rounded-lg p-3 md:p-5 flex flex-row items-center justify-between md:flex-col md:items-stretch md:gap-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between">
            <span className="text-[11px] font-medium text-on-surface-muted md:font-label md:text-label-sm md:text-on-surface-secondary">
              Pending UPI
            </span>
            <span className="hidden md:flex w-9 h-9 rounded-md bg-status-warning-bg/90 border border-white/40 text-status-warning items-center justify-center">
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="md:hidden font-headline text-[20px] font-bold text-on-surface tabular-nums leading-tight mt-0.5">
              {summaryStats.pendingPayment}
            </span>
          </div>
          <span className="md:hidden w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
          <span className="hidden md:inline font-headline text-2xl font-bold text-on-surface tabular-nums">
            {summaryStats.pendingPayment}
          </span>
          <span className="hidden md:inline font-body text-body-sm text-on-surface-muted">
            UPI screenshots to verify
          </span>
        </div>

        <div className="glass-panel md:glass-card-interactive rounded-[16px] md:rounded-lg p-3 md:p-5 flex flex-row items-center justify-between md:flex-col md:items-stretch md:gap-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between">
            <span className="text-[11px] font-medium text-on-surface-muted md:font-label md:text-label-sm md:text-on-surface-secondary">
              Waitlisted
            </span>
            <span className="hidden md:flex w-9 h-9 rounded-md bg-status-warning-bg/90 border border-white/40 text-status-warning items-center justify-center">
              <Clock className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="md:hidden font-headline text-[20px] font-bold text-on-surface tabular-nums leading-tight mt-0.5">
              {summaryStats.waitlisted}
            </span>
          </div>
          <span className="md:hidden w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" aria-hidden="true" />
          <span className="hidden md:inline font-headline text-2xl font-bold text-on-surface tabular-nums">
            {summaryStats.waitlisted}
          </span>
          <span className="hidden md:inline font-body text-body-sm text-on-surface-muted">
            Awaiting seat release
          </span>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <section className="flex flex-col gap-2.5 md:glass-panel md:rounded-lg md:p-4 md:gap-3">
        <div className="flex flex-col md:flex-row md:flex-wrap lg:flex-nowrap md:items-center gap-2.5 md:gap-3">
          <div className="relative flex-1 min-w-0 md:min-w-[180px]">
            <Search
              className="w-4 h-4 text-on-surface-muted absolute left-3.5 md:left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, dept, or roll number..."
              className="w-full min-h-[44px] md:h-10 pl-10 md:pl-9 pr-4 md:pr-3 rounded-full md:rounded-md bg-white/90 md:glass-input border border-white md:border-border-subtle font-body text-[13px] md:text-body-sm text-on-surface placeholder:text-on-surface-muted shadow-sm md:shadow-none focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/25"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 md:flex md:items-center md:gap-3 shrink-0">
            <select
              aria-label="Filter by department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="col-span-2 md:col-span-1 h-10 px-3 rounded-full md:rounded-md glass-input font-label text-[12.5px] md:text-label-md text-on-surface md:max-w-[200px] focus:outline-none focus:border-primary"
            >
              <option value="all">All Departments</option>
              {departmentFilterOptions.departments.map((deptName) => (
                <option key={deptName} value={deptName}>
                  {deptName}
                </option>
              ))}
              {departmentFilterOptions.hasWithoutDepartment && (
                <option value={NO_DEPARTMENT_VALUE}>No Department</option>
              )}
            </select>

            <select
              aria-label="Filter by UG or PG"
              value={programFilter}
              onChange={(e) => setProgramFilter(e.target.value as ProgramFilter)}
              className="h-10 px-3 rounded-full md:rounded-md glass-input font-label text-[12.5px] md:text-label-md text-on-surface focus:outline-none focus:border-primary"
            >
              <option value="all">All Levels (UG/PG)</option>
              <option value="UG">UG Only</option>
              <option value="PG">PG Only</option>
            </select>

            <select
              aria-label="Filter by study year"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value as YearFilter)}
              className="h-10 px-3 rounded-full md:rounded-md glass-input font-label text-[12.5px] md:text-label-md text-on-surface focus:outline-none focus:border-primary"
            >
              <option value="all">All Years</option>
              <option value="1">1st Year</option>
              <option value="2">2nd Year</option>
              <option value="3">3rd Year</option>
              <option value="4">4th Year</option>
            </select>
          </div>
        </div>

        <div className="w-full overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 md:mx-0 md:px-0">
          <SlidingTabs
            options={STATUS_TABS}
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="Filter guests by registration status"
            className="!rounded-full md:!rounded-md"
            buttonClassName="px-3.5 py-1.5 min-h-[34px] !rounded-full md:!rounded-md font-label text-[12px] md:text-label-sm shrink-0 whitespace-nowrap"
            pillClassName="bg-[#1D4ED8] md:bg-surface/85 md:backdrop-blur-md md:border md:border-white/40 shadow-sm md:shadow-[0_2px_8px_rgba(29,78,216,0.08),inset_0_1px_0_rgba(255,255,255,0.65)] rounded-full md:rounded-md"
            activeTextClassName="text-white md:text-on-surface font-semibold"
            inactiveTextClassName="text-on-surface-secondary hover:text-on-surface"
          />
        </div>
      </section>

      {/* Empty State */}
      {filteredGuests.length === 0 ? (
        <section className="glass-panel rounded-lg p-10 flex flex-col items-center text-center gap-3">
          <div className="w-12 h-12 rounded-full bg-primary-container/80 border border-white/40 text-primary flex items-center justify-center">
            <Users className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="font-headline text-headline-md text-on-surface">
            {eventScopedGuests.length === 0 ? "No guests registered yet" : "No matching guests"}
          </h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            {eventScopedGuests.length === 0
              ? "Registrations for this event will appear here once attendees sign up, or you can add a walk-in guest directly."
              : "Try clearing your search or status filters, or add a walk-in guest directly."}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-1">
            {eventScopedGuests.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setDepartmentFilter("all");
                  setProgramFilter("all");
                  setYearFilter("all");
                }}
                className="btn-glass-secondary min-h-[40px] px-4 py-2 rounded-xl md:rounded-md font-label text-label-md"
              >
                Clear filters
              </button>
            )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="btn-glass-primary min-h-[40px] px-4 py-2 rounded-xl md:rounded-md font-label text-label-md"
              >
                Add Guest
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {/* Desktop Glass Data Table */}
          <section className="hidden lg:block glass-panel rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/40 bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-3.5 px-4">Attendee</th>
                    <th className="py-3.5 px-4">Event</th>
                    <th className="py-3.5 px-4">Department &amp; Year</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Payment / UPI</th>
                    <th className="py-3.5 px-4">Check-In</th>
                    {(allowApprove || !readOnly) && <th className="py-3.5 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/35">
                  {paginatedGuests.map((guest) => {
                    const badge = formatStatusBadge(guest.status);
                    return (
                      <tr
                        key={guest.id}
                        tabIndex={0}
                        onClick={() => openGuestDrawer(guest)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openGuestDrawer(guest);
                          }
                        }}
                        className="cursor-pointer hover:bg-surface/65 focus-visible:outline-none focus-visible:bg-surface/75 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 transition-all duration-300 ease-out"
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-9 h-9 rounded-full bg-primary-container/85 border border-white/50 text-primary font-label text-label-sm font-semibold flex items-center justify-center shrink-0">
                              {getInitials(guest.student_name)}
                            </span>
                            <div className="flex flex-col min-w-0">
                              <span className="font-label text-label-md font-semibold text-on-surface truncate">
                                {guest.student_name}
                              </span>
                              <span className="font-body text-body-sm text-on-surface-muted truncate">
                                {guest.student_email}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 max-w-[200px]">
                          <span className="font-body text-body-sm text-on-surface line-clamp-1">
                            {guest.event_title}
                          </span>
                          {guest.ticket_name && (
                            <span className="font-body text-[11px] text-on-surface-muted block truncate">
                              {guest.ticket_name}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="font-body text-body-sm text-on-surface">
                            {guest.academic_label || guest.department_name}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`whitespace-nowrap inline-flex items-center justify-center h-6 px-2.5 rounded-full border text-[11px] font-label font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          {guest.amount > 0 ? (
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-mono-sm text-on-surface tabular-nums whitespace-nowrap">
                                ₹{guest.amount}
                              </span>
                              {guest.payment_screenshot_url && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPreviewScreenshotUrl(guest.payment_screenshot_url);
                                  }}
                                  className="whitespace-nowrap inline-flex items-center justify-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-label font-medium bg-blue-50/80 text-blue-700 border border-blue-200/70 hover:bg-blue-100/80 transition-colors"
                                >
                                  <Eye className="w-3 h-3 shrink-0" />
                                  <span>Proof</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="whitespace-nowrap inline-flex items-center justify-center h-6 px-2.5 rounded-full text-[11px] font-label font-medium bg-slate-100/80 text-on-surface-muted border border-slate-200/70">
                              Free
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {!isCheckInEligibleStatus(guest.status) ? (
                            <span className="whitespace-nowrap inline-flex items-center justify-center h-6 px-2.5 rounded-full text-[11px] font-label font-medium bg-slate-100/70 text-on-surface-muted border border-slate-200/60">
                              {isPendingApprovalStatus(guest.status)
                                ? "Awaiting approval"
                                : "Cancelled"}
                            </span>
                          ) : guest.attendance_mode === "dual" ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={!allowScan || busyGuestId === guest.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleCheckIn(guest, "morning");
                                }}
                                className={`whitespace-nowrap inline-flex items-center justify-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-label font-medium border transition-all duration-300 disabled:cursor-default disabled:opacity-60 ${
                                  !allowScan ? "pointer-events-none " : ""
                                }${
                                  guest.morning_scanned_at
                                    ? "bg-emerald-50/90 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100/80"
                                    : "glass-input border-slate-200/80 text-on-surface-muted hover:text-primary hover:border-blue-200/70"
                                }`}
                              >
                                <span>AM</span>
                                {guest.morning_scanned_at && <Check className="w-3 h-3 shrink-0" />}
                              </button>
                              <button
                                type="button"
                                disabled={!allowScan || busyGuestId === guest.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleCheckIn(guest, "afternoon");
                                }}
                                className={`whitespace-nowrap inline-flex items-center justify-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-label font-medium border transition-all duration-300 disabled:cursor-default disabled:opacity-60 ${
                                  !allowScan ? "pointer-events-none " : ""
                                }${
                                  guest.afternoon_scanned_at
                                    ? "bg-emerald-50/90 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100/80"
                                    : "glass-input border-slate-200/80 text-on-surface-muted hover:text-primary hover:border-blue-200/70"
                                }`}
                              >
                                <span>PM</span>
                                {guest.afternoon_scanned_at && <Check className="w-3 h-3 shrink-0" />}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!allowScan || busyGuestId === guest.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleCheckIn(guest, "auto");
                              }}
                              className={`whitespace-nowrap inline-flex items-center justify-center gap-1 h-6 px-2.5 rounded-full text-[11px] font-label font-medium border transition-all duration-300 disabled:cursor-default disabled:opacity-60 ${
                                !allowScan ? "pointer-events-none " : ""
                              }${
                                guest.status === "attended"
                                  ? "bg-emerald-50/90 text-emerald-700 border-emerald-200/70 hover:bg-emerald-100/80"
                                  : "glass-input border-slate-200/80 text-on-surface-secondary hover:text-primary hover:border-blue-200/70"
                              }`}
                            >
                              {guest.status === "attended" ? (
                                <>
                                  <span>Checked In</span>
                                  <Check className="w-3 h-3 shrink-0" />
                                </>
                              ) : !allowScan ? (
                                "Pending"
                              ) : (
                                "Mark In"
                              )}
                            </button>
                          )}
                        </td>
                        {(allowApprove || !readOnly) && (
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {allowApprove && isPendingApprovalStatus(guest.status) && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyGuestId === guest.id}
                                  title="Approve"
                                  aria-label={`Approve ${guest.student_name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleApprove(guest);
                                  }}
                                  className="p-1.5 rounded-md glass-input text-status-live hover:border-status-live/50 disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyGuestId === guest.id}
                                  title="Reject / Cancel"
                                  aria-label={`Reject ${guest.student_name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRejectPayment(guest);
                                  }}
                                  className="p-1.5 rounded-md glass-input text-status-danger hover:border-status-danger/50 disabled:opacity-50"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {!readOnly && guest.status === "registered" && (
                              <button
                                type="button"
                                disabled={busyGuestId === guest.id}
                                title="Move to Waitlist"
                                aria-label={`Move ${guest.student_name} to waitlist`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMoveToWaitlist(guest);
                                }}
                                className="p-1.5 rounded-md glass-input text-status-warning hover:border-status-warning/50 disabled:opacity-50"
                              >
                                <Clock className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={busyGuestId === guest.id}
                                title="Remove"
                                aria-label={`Remove ${guest.student_name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveGuest(guest);
                                }}
                                className="p-1.5 rounded-md glass-input text-status-danger hover:border-status-danger/50 disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Mobile Stacked Glass Cards */}
          <section className="lg:hidden flex flex-col gap-2.5">
            {paginatedGuests.map((guest) => {
              const badge = formatStatusBadge(guest.status);
              return (
                <article
                  key={guest.id}
                  tabIndex={0}
                  onClick={() => openGuestDrawer(guest)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openGuestDrawer(guest);
                    }
                  }}
                  className="glass-panel rounded-[18px] p-3.5 flex flex-col gap-2.5 cursor-pointer active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 transition-transform"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-full font-headline font-bold text-[13px] flex items-center justify-center shrink-0 ${
                          guest.status === "payment_pending" || guest.status === "waitlisted"
                            ? "bg-amber-500/15 text-amber-800"
                            : guest.status === "attended"
                              ? "bg-emerald-500/15 text-emerald-700"
                              : "bg-[#1D4ED8]/12 text-primary"
                        }`}
                      >
                        {getInitials(guest.student_name)}
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-[14px] font-bold text-on-surface truncate">
                          {guest.student_name}
                        </span>
                        <span className="text-[12px] text-on-surface-muted truncate">
                          {guest.academic_label || guest.department_name}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 whitespace-nowrap inline-flex items-center justify-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/75">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {guest.amount > 0 ? (
                        guest.payment_screenshot_url ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewScreenshotUrl(guest.payment_screenshot_url);
                            }}
                            className={`whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                              guest.status === "payment_pending"
                                ? "bg-amber-50 text-amber-800 border-amber-200/70"
                                : "bg-slate-100 text-on-surface-secondary border-slate-200/70"
                            }`}
                          >
                            <Eye className="w-3 h-3 shrink-0" />
                            <span>UPI Proof · ₹{guest.amount}</span>
                          </button>
                        ) : (
                          <span className="font-mono text-[11.5px] font-semibold text-on-surface px-2 py-0.5 rounded-full bg-slate-100">
                            ₹{guest.amount}
                          </span>
                        )
                      ) : (
                        <span className="whitespace-nowrap inline-flex items-center justify-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 text-on-surface-muted">
                          Free
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isPendingApprovalStatus(guest.status) ? (
                        allowApprove || !readOnly ? (
                          <>
                            {allowApprove && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyGuestId === guest.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleApprove(guest);
                                  }}
                                  aria-label={`Approve ${guest.student_name}`}
                                  className="btn-glass-success min-h-[34px] px-2.5 rounded-xl text-[11.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                                >
                                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span>Approve</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyGuestId === guest.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRejectPayment(guest);
                                  }}
                                  aria-label={`Reject ${guest.student_name}`}
                                  title="Reject / Cancel"
                                  className="btn-glass-danger min-h-[34px] px-2 rounded-xl inline-flex items-center justify-center disabled:opacity-60"
                                >
                                  <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                </button>
                              </>
                            )}
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={busyGuestId === guest.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveGuest(guest);
                                }}
                                aria-label={`Remove ${guest.student_name}`}
                                title="Remove"
                                className="min-h-[34px] px-2 rounded-xl glass-input text-status-danger inline-flex items-center justify-center disabled:opacity-60"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-[11px] font-medium text-on-surface-muted whitespace-nowrap">
                            Awaiting approval
                          </span>
                        )
                      ) : guest.status === "rejected" ? (
                        !readOnly ? (
                          <button
                            type="button"
                            disabled={busyGuestId === guest.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveGuest(guest);
                            }}
                            aria-label={`Remove ${guest.student_name}`}
                            title="Remove"
                            className="min-h-[34px] px-2 rounded-xl glass-input text-status-danger inline-flex items-center justify-center disabled:opacity-60"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          </button>
                        ) : null
                      ) : (
                        <>
                          {guest.attendance_mode === "dual" ? (
                            <>
                              <button
                                type="button"
                                disabled={!allowScan || busyGuestId === guest.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleCheckIn(guest, "morning");
                                }}
                                className={`min-h-[34px] px-2.5 rounded-xl text-[11.5px] font-semibold whitespace-nowrap ${
                                  !allowScan ? "pointer-events-none " : ""
                                }${
                                  guest.morning_scanned_at
                                    ? "btn-glass-primary"
                                    : "btn-glass-secondary"
                                }`}
                              >
                                {guest.morning_scanned_at ? "AM ✓" : "AM"}
                              </button>
                              <button
                                type="button"
                                disabled={!allowScan || busyGuestId === guest.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleCheckIn(guest, "afternoon");
                                }}
                                className={`min-h-[34px] px-2.5 rounded-xl text-[11.5px] font-semibold whitespace-nowrap ${
                                  !allowScan ? "pointer-events-none " : ""
                                }${
                                  guest.afternoon_scanned_at
                                    ? "btn-glass-primary"
                                    : "btn-glass-secondary"
                                }`}
                              >
                                {guest.afternoon_scanned_at ? "PM ✓" : "PM"}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!allowScan || busyGuestId === guest.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleCheckIn(guest, "auto");
                              }}
                              className={`min-h-[34px] px-3 rounded-xl text-[11.5px] font-semibold whitespace-nowrap ${
                                !allowScan ? "pointer-events-none " : ""
                              }${
                                guest.status === "attended"
                                  ? "btn-glass-primary"
                                  : "btn-glass-tint"
                              }`}
                            >
                              {guest.status === "attended"
                                ? "Checked In ✓"
                                : !allowScan
                                  ? "Pending"
                                  : "Mark In"}
                            </button>
                          )}
                          {!readOnly && (
                            <button
                              type="button"
                              disabled={busyGuestId === guest.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveGuest(guest);
                              }}
                              aria-label={`Remove ${guest.student_name}`}
                              title="Remove"
                              className="min-h-[34px] px-2 rounded-xl glass-input text-status-danger inline-flex items-center justify-center disabled:opacity-60"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </section>

          <PaginationBar
            page={currentGuestPage}
            pageSize={pageSize}
            totalItems={filteredGuests.length}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
            className="glass-panel rounded-lg border-t-0"
          />
        </>
      )}

      {/* Guest Detail Bottom Sheet (mobile) / Slide-Over Drawer (desktop) */}
      {guestSheet.shouldRender &&
        displayGuest &&
        (() => {
          const activeBadge = formatStatusBadge(displayGuest.status);
          const isPending = isPendingApprovalStatus(displayGuest.status);
          const isEligible = isCheckInEligibleStatus(displayGuest.status);
          const isBusy = busyGuestId === displayGuest.id;
          const morningCheckedIn = Boolean(displayGuest.morning_scanned_at);
          const afternoonCheckedIn = Boolean(displayGuest.afternoon_scanned_at);

          return createPortal(
            <div
              className={`fixed inset-0 z-[100] flex items-end md:items-stretch justify-center md:justify-end overflow-hidden overscroll-contain ${
                guestSheet.isClosing || !activeGuest ? "pointer-events-none" : ""
              }`}
            >
              <div
                ref={guestSheet.backdropRef}
                aria-hidden="true"
                onClick={guestSheet.handleBackdropClick}
                className={`absolute inset-0 bg-[#0F172A]/40 md:bg-on-surface/25 md:backdrop-blur-sm overscroll-contain touch-none will-change-[opacity] transition-opacity duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  guestSheet.isShown ? "opacity-100" : "opacity-0"
                }`}
              />
              <aside
                ref={guestSheet.panelRef}
                role="dialog"
                aria-modal="true"
                aria-label={`Details for ${displayGuest.student_name}`}
                tabIndex={-1}
                onTransitionEnd={guestSheet.handlePanelTransitionEnd}
                className={`relative w-full md:max-w-md max-h-[min(85dvh,calc(100dvh-env(safe-area-inset-top)-4rem))] md:max-h-none md:h-full overflow-hidden bg-white/[0.98] md:glass-modal md:backdrop-blur-2xl rounded-t-[28px] md:rounded-none border-t border-white md:border-t-0 md:border-l md:border-white/50 flex flex-col shadow-2xl outline-none focus:outline-none transform-gpu [backface-visibility:hidden] [contain:layout_style] will-change-transform transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  guestSheet.isShown
                    ? "translate-y-0 md:translate-x-0"
                    : "translate-y-full md:translate-y-0 md:translate-x-full"
                }`}
              >
                {/* Mobile sheet handle */}
                <div
                  ref={guestSheet.dragHandleRef}
                  className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 touch-none"
                >
                  <span className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
                </div>

                {/* Sticky Header */}
                <div
                  ref={guestSheet.dragHeaderRef}
                  className="shrink-0 px-5 pt-2 pb-3.5 md:px-6 md:pt-5 md:pb-4 border-b border-slate-200/70 md:border-white/40 flex items-start justify-between gap-3 touch-none md:touch-auto"
                >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-11 h-11 rounded-full bg-primary-container border border-white/50 text-primary font-headline font-bold flex items-center justify-center shrink-0">
                        {getInitials(displayGuest.student_name)}
                      </span>
                      <div className="min-w-0">
                        <h2 className="font-headline text-headline-md text-on-surface truncate">
                          {displayGuest.student_name}
                        </h2>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          <p className="font-body text-body-sm text-on-surface-secondary truncate">
                            {displayGuest.academic_label}
                          </p>
                          <span
                            className={`whitespace-nowrap inline-flex items-center justify-center px-2 py-0.5 rounded-full border text-[10.5px] font-label font-semibold ${activeBadge.className}`}
                          >
                            {activeBadge.label}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveGuest(null)}
                      aria-label="Close drawer"
                      className="p-1.5 rounded-full glass-input text-on-surface-secondary hover:text-on-surface shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                </div>

                {/* Scrollable Body */}
                <div
                  ref={guestSheet.scrollBodyRef}
                  className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-5 py-4 md:px-6 md:py-5 flex flex-col gap-4"
                >
                  {/* Contact & Registration Info */}
                  <div className="glass-subtle rounded-lg p-4 flex flex-col gap-2.5 text-body-sm">
                    <div className="flex items-center gap-2 text-on-surface">
                      <Mail className="w-4 h-4 text-primary shrink-0" />
                      <span className="truncate">{displayGuest.student_email}</span>
                    </div>
                    <div className="flex items-center gap-2 text-on-surface">
                      <Phone className="w-4 h-4 text-primary shrink-0" />
                      <span>{displayGuest.student_phone || "No phone provided"}</span>
                    </div>
                    {displayGuest.student_roll_number && (
                      <div className="flex items-center justify-between pt-1 border-t border-white/35">
                        <span className="text-on-surface-secondary">Roll Number</span>
                        <span className="font-mono text-mono-sm text-on-surface">
                          {displayGuest.student_roll_number}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-1 border-t border-white/35">
                      <span className="text-on-surface-secondary">Event</span>
                      <span className="font-label text-label-sm text-on-surface text-right">
                        {displayGuest.event_title}
                      </span>
                    </div>
                  </div>

                  {/* QR Ticket Preview */}
                  <div className="glass-panel rounded-lg p-4 flex flex-col items-center gap-3">
                    <div className="w-full flex items-center justify-between">
                      <span className="font-label text-label-md text-on-surface">
                        QR Ticket Preview
                      </span>
                      <span className="font-mono text-[11px] text-on-surface-muted">
                        {displayGuest.qr_token || "Pending confirmation"}
                      </span>
                    </div>
                    {displayGuest.qr_token ? (
                      <div className="p-3 rounded-lg bg-white border border-border-subtle shadow-sm">
                        <QRCodeSVG value={displayGuest.qr_token} size={136} level="M" />
                      </div>
                    ) : (
                      <div className="py-6 text-center font-body text-body-sm text-on-surface-muted">
                        QR code is generated once payment or waitlist is approved.
                      </div>
                    )}
                    <p className="w-full text-center font-body text-[11.5px] text-on-surface-muted leading-relaxed pt-2 border-t border-white/35">
                      Attendees access their QR ticket in{" "}
                      <strong className="font-semibold text-on-surface-secondary">
                        My Tickets
                      </strong>{" "}
                      and certificates in{" "}
                      <strong className="font-semibold text-on-surface-secondary">
                        Certificates
                      </strong>
                      .
                    </p>
                  </div>

                  {/* UPI Payment Proof */}
                  {displayGuest.amount > 0 && (
                    <div className="glass-panel rounded-lg p-4 flex flex-col gap-3">
                      <div className="flex items-center justify-between">
                        <span className="font-label text-label-md text-on-surface">
                          UPI Payment Proof
                        </span>
                        <span className="font-mono text-mono-sm font-semibold text-on-surface">
                          ₹{displayGuest.amount}
                        </span>
                      </div>
                      {displayGuest.utr_number && (
                        <div className="flex items-center justify-between text-body-sm">
                          <span className="text-on-surface-secondary">UTR</span>
                          <span className="font-mono text-mono-sm text-on-surface">
                            {displayGuest.utr_number}
                          </span>
                        </div>
                      )}
                      {displayGuest.payment_screenshot_url && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewScreenshotUrl(displayGuest.payment_screenshot_url)
                          }
                          className="btn-glass-tint w-full min-h-[40px] py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Open Payment Screenshot
                        </button>
                      )}
                    </div>
                  )}

                  {/* Check-in Timestamps */}
                  <div className="glass-panel rounded-lg p-4 flex flex-col gap-2.5 text-body-sm">
                    <span className="font-label text-label-md text-on-surface">
                      Check-In Timestamps
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="text-on-surface-secondary">
                        {displayGuest.attendance_mode === "dual"
                          ? "Morning Session"
                          : "Check-In"}
                      </span>
                      <span className="font-mono text-mono-sm text-on-surface">
                        {formatTime(displayGuest.morning_scanned_at)}
                      </span>
                    </div>
                    {displayGuest.attendance_mode === "dual" && (
                      <div className="flex items-center justify-between">
                        <span className="text-on-surface-secondary">Afternoon Session</span>
                        <span className="font-mono text-mono-sm text-on-surface">
                          {formatTime(displayGuest.afternoon_scanned_at)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Sticky Footer Actions */}
                {(allowScan || allowApprove || !readOnly) && (
                  <div className="shrink-0 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] md:px-6 md:py-4 border-t border-slate-200/70 md:border-white/40 bg-white/95 md:bg-transparent flex flex-col gap-2.5">
                    {isPending ? (
                      allowApprove || !readOnly ? (
                        <>
                          {allowApprove && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprove(displayGuest)}
                              className="btn-glass-success w-full min-h-[44px] md:min-h-[40px] py-2.5 rounded-xl md:rounded-md font-label text-label-md font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                            >
                              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>
                                {displayGuest.status === "payment_pending"
                                  ? "Approve Payment"
                                  : "Approve Guest"}
                              </span>
                            </button>
                          )}
                          <div className={`grid gap-2.5 ${allowApprove && !readOnly ? "grid-cols-2" : "grid-cols-1"}`}>
                            {allowApprove && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRejectPayment(displayGuest)}
                                className="btn-glass-danger min-h-[40px] py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                              >
                                <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Reject</span>
                              </button>
                            )}
                            {!readOnly && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRemoveGuest(displayGuest)}
                                className="btn-glass-secondary min-h-[40px] py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold text-status-danger inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="text-center font-body text-body-sm text-on-surface-muted py-1">
                          Registration must be approved before check-in.
                        </p>
                      )
                    ) : displayGuest.status === "rejected" ? (
                      !readOnly ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRemoveGuest(displayGuest)}
                          className="btn-glass-danger w-full min-h-[40px] py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Delete Registration</span>
                        </button>
                      ) : (
                        <p className="text-center font-body text-body-sm text-on-surface-muted py-1">
                          This registration was cancelled.
                        </p>
                      )
                    ) : isEligible ? (
                      <>
                        {allowScan &&
                          (displayGuest.attendance_mode === "dual" ? (
                            <div className="grid grid-cols-2 gap-2.5">
                              <button
                                type="button"
                                aria-pressed={morningCheckedIn}
                                disabled={isBusy}
                                onClick={() => handleToggleCheckIn(displayGuest, "morning")}
                                className={`min-h-[44px] md:min-h-[40px] px-3 py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 ${
                                  morningCheckedIn ? "btn-glass-success" : "btn-glass-tint"
                                }`}
                              >
                                {morningCheckedIn && (
                                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                                )}
                                <span>Morning (AM)</span>
                              </button>
                              <button
                                type="button"
                                aria-pressed={afternoonCheckedIn}
                                disabled={isBusy}
                                onClick={() => handleToggleCheckIn(displayGuest, "afternoon")}
                                className={`min-h-[44px] md:min-h-[40px] px-3 py-2 rounded-xl md:rounded-md font-label text-label-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 ${
                                  afternoonCheckedIn ? "btn-glass-success" : "btn-glass-tint"
                                }`}
                              >
                                {afternoonCheckedIn && (
                                  <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                                )}
                                <span>Afternoon (PM)</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleCheckIn(displayGuest, "auto")}
                              className="btn-glass-primary w-full min-h-[44px] md:min-h-[40px] py-2.5 rounded-xl md:rounded-md font-label text-label-md font-semibold disabled:opacity-60"
                            >
                              {displayGuest.status === "attended"
                                ? "Revert Check-In"
                                : "Check In Now"}
                            </button>
                          ))}
                        {!readOnly && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveGuest(displayGuest)}
                            className="btn-glass-danger w-full min-h-[38px] px-2 py-2 rounded-xl md:rounded-md font-label text-[11.5px] font-semibold inline-flex items-center justify-center gap-1 whitespace-nowrap disabled:opacity-60"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Delete</span>
                          </button>
                        )}
                      </>
                    ) : null}
                  </div>
                )}
              </aside>
            </div>,
            document.body
          );
        })()}

      {/* Payment Screenshot Lightbox Modal */}
      {mounted &&
        previewScreenshotUrl &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setPreviewScreenshotUrl(null);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-on-surface/40 backdrop-blur-sm animate-backdrop-fade"
          >
            <div className="glass-modal rounded-xl p-4 max-w-md w-full flex flex-col gap-3 animate-modal-pop">
              <div className="flex items-center justify-between">
                <h3 className="font-headline text-headline-sm text-on-surface">
                  UPI Payment Screenshot
                </h3>
                <button
                  type="button"
                  onClick={() => setPreviewScreenshotUrl(null)}
                  className="p-1.5 rounded-full glass-input text-on-surface-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <Image
                src={previewScreenshotUrl}
                alt="UPI payment proof"
                width={600}
                height={800}
                unoptimized
                className="w-full max-h-[65vh] object-contain rounded-lg border border-white/40 bg-white/60"
              />
            </div>
          </div>,
          document.body
        )}

      {/* Add Guest Modal (bottom sheet on mobile, centered on desktop) */}
      {addGuestSheet.shouldRender &&
        createPortal(
          <div
            className={`fixed inset-0 z-[105] flex items-end md:items-center justify-center p-0 md:p-4 overflow-hidden overscroll-contain ${
              addGuestSheet.isClosing || !addOpen ? "pointer-events-none" : ""
            }`}
          >
            <div
              ref={addGuestSheet.backdropRef}
              aria-hidden="true"
              onClick={addGuestSheet.handleBackdropClick}
              className={`absolute inset-0 bg-[#0F172A]/40 md:bg-on-surface/25 md:backdrop-blur-sm overscroll-contain touch-none will-change-[opacity] transition-opacity duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                addGuestSheet.isShown ? "opacity-100" : "opacity-0"
              }`}
            />
            <div
              ref={addGuestSheet.panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Add Walk-In Guest"
              tabIndex={-1}
              onTransitionEnd={addGuestSheet.handlePanelTransitionEnd}
              className={`relative bg-white/[0.98] md:glass-modal md:backdrop-blur-2xl rounded-t-[28px] md:rounded-xl border-t border-white md:border max-h-[min(88dvh,calc(100dvh-env(safe-area-inset-top)-3.75rem))] md:max-w-lg w-full flex flex-col overflow-hidden shadow-2xl outline-none focus:outline-none transform-gpu [backface-visibility:hidden] [contain:layout_style] will-change-transform transition-[transform,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                addGuestSheet.isShown
                  ? "translate-y-0 md:scale-100 md:opacity-100"
                  : "translate-y-full md:translate-y-0 md:scale-95 md:opacity-0"
              }`}
            >
              {/* Mobile sheet handle */}
              <div
                ref={addGuestSheet.dragHandleRef}
                className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 touch-none"
              >
                <span className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
              </div>

              {/* Sticky Header */}
              <div
                ref={addGuestSheet.dragHeaderRef}
                className="shrink-0 px-5 pt-2 pb-3 md:px-6 md:pt-6 md:pb-3 flex items-center justify-between border-b border-white/40 touch-none md:touch-auto"
              >
                <div>
                  <h2 className="font-headline text-headline-md text-on-surface">
                    Add Walk-In Guest
                  </h2>
                  <p className="font-body text-[12px] text-on-surface-muted mt-0.5">
                    Enter email first to auto-fill and link an existing Passiffy account.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeAddGuestModal}
                  aria-label="Close modal"
                  className="p-1.5 rounded-full glass-input text-on-surface-secondary"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div
                ref={addGuestSheet.scrollBodyRef}
                className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-5 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:px-6 md:pt-4 md:pb-6"
              >
                <form onSubmit={handleAddGuestSubmit} className="flex flex-col gap-3.5">
                {!isEventScoped && (
                  <div className="flex flex-col gap-1">
                    <label className="font-label text-label-sm text-on-surface">Event</label>
                    <select
                      required
                      value={newEventId}
                      onChange={(e) => {
                        setNewEventId(e.target.value);
                        lastLookedUpKeyRef.current = "";
                      }}
                      className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                    >
                      {events.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {addError && (
                  <div
                    role="alert"
                    className="px-3 py-2 rounded-md bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
                  >
                    {addError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <label htmlFor="walkin-email" className="font-label text-label-sm text-on-surface">
                      Email
                    </label>
                    <input
                      id="walkin-email"
                      required
                      type="email"
                      autoFocus
                      value={newEmail}
                      onChange={(e) => {
                        setNewEmail(e.target.value);
                        setAddError(null);
                      }}
                      onBlur={() => {
                        void runEmailLookup(newEmail, newEventId);
                      }}
                      placeholder="student@campus.edu"
                      className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label htmlFor="walkin-status" className="font-label text-label-sm text-on-surface">
                      Status
                    </label>
                    <select
                      id="walkin-status"
                      value={newStatus}
                      onChange={(e) =>
                        setNewStatus(
                          e.target.value as "registered" | "waitlisted" | "attended"
                        )
                      }
                      className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                    >
                      <option value="registered">Confirmed</option>
                      <option value="waitlisted">Waitlisted</option>
                      <option value="attended">Checked In</option>
                    </select>
                  </div>
                </div>

                {lookupStatus !== "idle" && (
                  <div className="flex flex-wrap items-center gap-2 -mt-1">
                    {lookupStatus === "checking" && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-subtle text-on-surface-secondary font-label text-[11px]">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        <span>Checking account...</span>
                      </span>
                    )}
                    {lookupStatus === "found" && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 font-label text-[11px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        <span>Account found · linked</span>
                      </span>
                    )}
                    {lookupStatus === "found" && lookupAlreadyRegistered && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 font-label text-[11px] font-semibold">
                        Already registered for this event
                      </span>
                    )}
                    {lookupStatus === "not_found" && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-200/80 text-on-surface-secondary font-label text-[11px]">
                        No account found · walk-in guest entry
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-col gap-1">
                  <label htmlFor="walkin-name" className="font-label text-label-sm text-on-surface">
                    Full Name
                  </label>
                  <input
                    id="walkin-name"
                    required={lookupStatus !== "found"}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={
                      lookupStatus === "found"
                        ? "Auto-filled from account"
                        : "Enter guest full name"
                    }
                    className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="rounded-md border border-border-subtle/70 bg-white/40">
                  <button
                    type="button"
                    onClick={() => setShowAdditionalDetails((prev) => !prev)}
                    aria-expanded={showAdditionalDetails}
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-2 font-label text-label-sm text-on-surface-secondary hover:text-primary transition-colors"
                  >
                    <span>Additional details (phone, department, program, year)</span>
                    {showAdditionalDetails ? (
                      <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {showAdditionalDetails && (
                    <div className="px-3 pb-3 pt-1 flex flex-col gap-3 border-t border-border-subtle/50">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                          <label className="font-label text-label-sm text-on-surface">Phone</label>
                          <input
                            value={newPhone}
                            onChange={(e) => setNewPhone(e.target.value)}
                            placeholder="+91 98..."
                            className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="font-label text-label-sm text-on-surface">
                            Department
                          </label>
                          <select
                            value={newDept}
                            onChange={(e) => setNewDept(e.target.value)}
                            className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                          >
                            {departmentOptions.map((deptName) => (
                              <option key={deptName} value={deptName}>
                                {deptName}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                          <label className="font-label text-label-sm text-on-surface">
                            Program
                          </label>
                          <select
                            value={newLevel}
                            onChange={(e) => {
                              const lvl = e.target.value as ProgramLevel;
                              setNewLevel(lvl);
                              setNewYear(1);
                            }}
                            className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                          >
                            {PROGRAM_LEVELS.map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {lvl}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="font-label text-label-sm text-on-surface">Year</label>
                          <select
                            value={newYear}
                            onChange={(e) => setNewYear(Number(e.target.value))}
                            className="h-10 px-3 rounded-md glass-input font-body text-body-sm text-on-surface"
                          >
                            {YEAR_OPTIONS_BY_LEVEL[newLevel].map((yr) => (
                              <option key={yr.value} value={yr.value}>
                                {yr.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={addingGuest}
                    onClick={closeAddGuestModal}
                    className="btn-glass-secondary min-h-[42px] md:min-h-[38px] px-4 py-2 rounded-xl md:rounded-md font-label text-label-md font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addingGuest || lookupAlreadyRegistered}
                    className="btn-glass-primary min-h-[42px] md:min-h-[38px] px-4 py-2 rounded-xl md:rounded-md font-label text-label-md font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    {addingGuest ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{addingGuest ? "Adding..." : "Add Guest"}</span>
                  </button>
                </div>
              </form>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
