"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Award,
  CalendarCheck,
  Camera,
  CheckCircle2,
  LogOut,
  Ticket,
  User,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { BrandMark } from "@/components/BrandMark";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  BRAND,
  FALLBACK_DEPARTMENTS,
  PROGRAM_LEVELS,
  YEAR_OPTIONS_BY_LEVEL,
  type ProgramLevel,
} from "@/config/brand";
import {
  ApiError,
  authApi,
  certificatesApi,
  communitiesApi,
  eventsApi,
  getAccessToken,
  registrationsApi,
  type Community,
  type EventSummary,
  type MyCertificateItem,
  type Profile,
  type StudentRegistration,
} from "@/lib/api";

type AuthMode = "signup" | "login";

interface DepartmentOption {
  id?: string;
  name: string;
  slug: string;
}

export function StudentRegistrationForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const modeParam = searchParams.get("mode");
  const requestedMode: AuthMode =
    modeParam === "signup" || modeParam === "register" ? "signup" : "login";
  const rawNext = searchParams.get("next")?.trim();
  const nextPath =
    rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
      ? rawNext
      : "/dashboard";
  const [mode, setMode] = useState<AuthMode>(requestedMode);

  useEffect(() => {
    setMode(requestedMode);
  }, [requestedMode]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([
    ...FALLBACK_DEPARTMENTS,
  ]);
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  const [mounted, setMounted] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(true);

  // Personal activity statistics (signed-in view)
  const [tickets, setTickets] = useState<StudentRegistration[]>([]);
  const [certificates, setCertificates] = useState<MyCertificateItem[]>([]);
  const [managedEvents, setManagedEvents] = useState<EventSummary[]>([]);
  const [loadingStats, setLoadingStats] = useState(false);

  // Form fields
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [programLevel, setProgramLevel] = useState<ProgramLevel>("UG");
  const [department, setDepartment] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [registerNo, setRegisterNo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const yearOptions = useMemo(() => YEAR_OPTIONS_BY_LEVEL[programLevel], [programLevel]);

  // Load department communities from API (graceful fallback if backend isn't running yet)
  useEffect(() => {
    let active = true;
    communitiesApi
      .list({ kind: "department" })
      .then((items: Community[]) => {
        if (!active || items.length === 0) return;
        const mapped = items.map((c) => ({ id: c.id, name: c.name, slug: c.slug }));
        setDepartments(mapped);
        setDepartment((prev) =>
          mapped.some((m) => m.name === prev) ? prev : mapped[0].name
        );
      })
      .catch(() => {
        // Keep FALLBACK_DEPARTMENTS
      });
    return () => {
      active = false;
    };
  }, []);

  // Load authenticated profile & activity stats if token exists
  useEffect(() => {
    let active = true;
    setMounted(true);
    if (!getAccessToken()) {
      setLoadingProfile(false);
      return;
    }
    setLoadingStats(true);
    authApi
      .me()
      .then((profile) => {
        if (!active) return;
        hydrateFromProfile(profile);
        return Promise.all([
          registrationsApi.myTickets().catch(() => [] as StudentRegistration[]),
          certificatesApi.myCertificates().catch(() => [] as MyCertificateItem[]),
          eventsApi.listManaged().catch(() => [] as EventSummary[]),
        ]).then(([myTickets, myCerts, managed]) => {
          if (!active) return;
          setTickets(myTickets);
          setCertificates(myCerts);
          setManagedEvents(managed);
        });
      })
      .catch(() => {
        if (active) setCurrentUser(null);
      })
      .finally(() => {
        if (active) {
          setLoadingProfile(false);
          setLoadingStats(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const attendedCount = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.status === "attended" ||
          Boolean(t.morning_scanned_at || t.afternoon_scanned_at)
      ).length,
    [tickets]
  );

  const upcomingCount = useMemo(
    () =>
      tickets.filter(
        (t) =>
          t.timeline_bucket !== "past" &&
          (t.status === "registered" ||
            t.status === "partial" ||
            t.status === "waitlisted")
      ).length,
    [tickets]
  );

  const certificatesCount = certificates.length;
  const managedCount = managedEvents.length;

  const hydrateFromProfile = (profile: Profile) => {
    setCurrentUser(profile);
    setFullName(profile.full_name || "");
    setEmail(profile.email || "");
    setPhone(profile.phone || "");
    const level: ProgramLevel = profile.program_level === "PG" ? "PG" : "UG";
    setProgramLevel(level);
    if (profile.department_name) {
      setDepartment(profile.department_name);
    }
    const maxYear = level === "PG" ? 2 : 4;
    const savedYear =
      profile.year_of_study != null ? Number(profile.year_of_study) : null;
    setYearOfStudy(
      savedYear && Number.isFinite(savedYear) && savedYear >= 1 && savedYear <= maxYear
        ? savedYear
        : 1
    );
    setRegisterNo(profile.register_no || "");
    if (profile.avatar_url) {
      setPhotoPreview(profile.avatar_url);
    }
  };

  useEffect(() => {
    if (!currentUser) return;
    const level: ProgramLevel = currentUser.program_level === "PG" ? "PG" : "UG";
    const maxYear = level === "PG" ? 2 : 4;
    const savedYear =
      currentUser.year_of_study != null ? Number(currentUser.year_of_study) : null;
    if (
      savedYear &&
      Number.isFinite(savedYear) &&
      savedYear >= 1 &&
      savedYear <= maxYear
    ) {
      setYearOfStudy(savedYear);
    }
  }, [currentUser]);

  const handleProgramLevelChange = (nextLevel: ProgramLevel) => {
    setProgramLevel(nextLevel);
    const maxYear = nextLevel === "PG" ? 2 : 4;
    if (yearOfStudy > maxYear) {
      setYearOfStudy(1);
    }
  };

  const handlePhotoSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Profile photo must be 2 MB or smaller.");
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPhotoPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const selectedDeptObj = departments.find((d) => d.name === department);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);

    try {
      if (currentUser) {
        const updated = await authApi.updateMe({
          full_name: fullName.trim(),
          phone: phone.trim(),
          ...(photoPreview && photoPreview !== currentUser.avatar_url
            ? { avatar_url: photoPreview }
            : {}),
          program_level: programLevel,
          department_id: selectedDeptObj?.id || null,
          department: department,
          year_of_study: yearOfStudy,
          register_no: registerNo.trim() || null,
        });
        hydrateFromProfile(updated);
        setSuccessMessage("Profile updated.");
        return;
      }

      if (mode === "login") {
        await authApi.login({ email: email.trim(), password });
        router.push(nextPath);
        router.refresh();
        return;
      }

      await authApi.signup({
        full_name: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        password,
        program_level: programLevel,
        department_id: selectedDeptObj?.id || null,
        department: department,
        year_of_study: yearOfStudy,
        register_no: registerNo.trim() || null,
      });
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to reach the server. Check that the backend API is running.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    authApi.logout();
    setCurrentUser(null);
    setTickets([]);
    setCertificates([]);
    setManagedEvents([]);
    setPassword("");
    setSuccessMessage(null);
    setError(null);
    setMode("login");
  };

  if (!mounted || loadingProfile) {
    return (
      <AppShell>
        <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading profile">
          {/* Top Profile Hero Card */}
          <section className="glass-panel rounded-md p-6 sm:p-7 flex items-center gap-4">
            <Skeleton className="w-20 h-20 rounded-md shrink-0" />
            <div className="flex flex-col gap-2 flex-1 min-w-0">
              <Skeleton className="h-7 w-48 max-w-full" />
              <Skeleton className="h-4 w-60 max-w-full" />
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                <Skeleton className="h-5 w-36 rounded-sm" />
                <Skeleton className="h-5 w-24 rounded-sm" />
              </div>
            </div>
          </section>

          {/* 3-Column Stat Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="glass-panel rounded-md p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="w-8 h-8 rounded-md shrink-0" />
                </div>
                <Skeleton className="h-8 w-12" />
                <Skeleton className="h-3.5 w-24" />
              </div>
            ))}
          </section>

          {/* 2-Column Profile Details Form Grid */}
          <section className="glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6">
            <div className="flex flex-col gap-1.5 border-b border-border-subtle pb-4">
              <Skeleton className="h-6 w-36" />
              <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="flex flex-col gap-1.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-11 w-full rounded" />
                </div>
              ))}
              <div className="flex flex-col gap-1.5 md:col-span-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-11 w-full rounded" />
              </div>
            </div>
            <div className="flex items-center justify-end pt-2 border-t border-border-subtle">
              <Skeleton className="h-11 w-32 rounded" />
            </div>
          </section>
        </div>
      </AppShell>
    );
  }

  if (currentUser) {
    return (
      <AppShell>
        <div className="flex flex-col gap-6">
          {/* Profile Hero Card */}
          <section className="glass-panel rounded-md p-6 sm:p-7 flex items-center gap-4">
            <div className="relative shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={handlePhotoSelect}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload profile photo"
                title="Upload photo (JPG or PNG, max 2MB)"
                className="relative block rounded-full group focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2"
              >
                <div className="w-20 h-20 rounded-full bg-surface-subtle border border-border-strong group-hover:border-primary flex items-center justify-center overflow-hidden transition-colors">
                  {photoPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoPreview}
                      alt={currentUser.full_name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-8 h-8 text-on-surface-muted" aria-hidden="true" />
                  )}
                </div>
                <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-primary text-on-primary group-hover:bg-primary-hover flex items-center justify-center shadow-sm transition-colors">
                  <Camera className="w-4 h-4" aria-hidden="true" />
                </span>
              </button>
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <h1 className="font-headline text-headline-lg text-on-surface truncate">
                {currentUser.full_name}
              </h1>
              <p className="font-body text-body-md text-on-surface-secondary truncate">
                {currentUser.email}
              </p>
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-medium">
                  {currentUser.academic_label ||
                    `${currentUser.program_level || "UG"} · ${currentUser.department_name || "Student"}`}
                </span>
                {currentUser.is_superuser && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-semibold">
                    Super Admin
                  </span>
                )}
                {currentUser.roles?.map((role) => (
                  <span
                    key={role.id}
                    className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-subtle border border-border-subtle text-on-surface-secondary text-xs font-medium"
                  >
                    {role.role_name}
                    {role.scope_type === "community" ? " (Community)" : ""}
                  </span>
                ))}
                {currentUser.register_no && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-sm glass-subtle border border-border-subtle font-mono text-mono-sm text-on-surface-secondary">
                    {currentUser.register_no}
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Compact Activity Stat Strip */}
          <section
            aria-label="Personal activity statistics"
            className={`grid grid-cols-1 sm:grid-cols-3 ${
              managedCount > 0 ? "lg:grid-cols-4" : ""
            } gap-4`}
          >
            <Link
              href="/tickets"
              className="glass-panel rounded-md p-4 flex flex-col gap-2 hover:border-primary/40 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-md text-on-surface-secondary">
                  Events Attended
                </span>
                <span className="w-8 h-8 rounded-md bg-primary-container text-primary flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                </span>
              </div>
              <div className="font-headline text-headline-lg text-on-surface tabular-nums">
                {loadingStats ? "—" : attendedCount}
              </div>
              <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                View passes
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>

            <Link
              href="/tickets"
              className="glass-panel rounded-md p-4 flex flex-col gap-2 hover:border-primary/40 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-md text-on-surface-secondary">
                  Upcoming / Registered
                </span>
                <span className="w-8 h-8 rounded-md bg-primary-container text-primary flex items-center justify-center shrink-0">
                  <Ticket className="w-4 h-4" aria-hidden="true" />
                </span>
              </div>
              <div className="font-headline text-headline-lg text-on-surface tabular-nums">
                {loadingStats ? "—" : upcomingCount}
              </div>
              <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                Open ticket wallet
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>

            <Link
              href="/certificates"
              className="glass-panel rounded-md p-4 flex flex-col gap-2 hover:border-primary/40 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-md text-on-surface-secondary">
                  Certificates Earned
                </span>
                <span className="w-8 h-8 rounded-md bg-primary-container text-primary flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4" aria-hidden="true" />
                </span>
              </div>
              <div className="font-headline text-headline-lg text-on-surface tabular-nums">
                {loadingStats ? "—" : certificatesCount}
              </div>
              <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                View certificates
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </Link>

            {managedCount > 0 && (
              <Link
                href="/manage"
                className="glass-panel rounded-md p-4 flex flex-col gap-2 hover:border-primary/40 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-md text-on-surface-secondary">
                    Events Managed
                  </span>
                  <span className="w-8 h-8 rounded-md bg-primary-container text-primary flex items-center justify-center shrink-0">
                    <CalendarCheck className="w-4 h-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {managedCount}
                </div>
                <span className="inline-flex items-center gap-1 font-label text-label-sm text-primary">
                  Manage events
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </Link>
            )}
          </section>

          {/* Editable Profile Form */}
          <section className="glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6">
            <div className="flex flex-col gap-1 border-b border-border-subtle pb-4">
              <h2 className="font-headline text-headline-md text-on-surface">
                Profile Details
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted">
                Keep your academic details and contact information up to date for event passes and
                certificates.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
              >
                {error}
              </div>
            )}
            {successMessage && (
              <div
                role="status"
                className="px-3.5 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{successMessage}</span>
              </div>
            )}

            <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="full-name" className="font-label text-label-md text-on-surface">
                    Full Name <span className="text-status-danger">*</span>
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="email-address" className="font-label text-label-md text-on-surface">
                    Email Address <span className="text-status-danger">*</span>
                  </label>
                  <input
                    id="email-address"
                    type="email"
                    required
                    readOnly
                    value={email}
                    className="h-11 px-3 rounded glass-input font-body text-body-sm text-on-surface-secondary opacity-80 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="phone-number" className="font-label text-label-md text-on-surface">
                    Phone Number <span className="text-status-danger">*</span>
                  </label>
                  <input
                    id="phone-number"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98470 00000"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md text-on-surface">
                    Program Level <span className="text-status-danger">*</span>
                  </span>
                  <SlidingTabs
                    role="radiogroup"
                    ariaLabel="Program Level"
                    fullWidth
                    value={programLevel}
                    onChange={handleProgramLevelChange}
                    className="h-11 bg-slate-200/60 border border-slate-300/60 p-1 !rounded-xl"
                    buttonClassName="h-full font-label text-label-md !rounded-lg"
                    pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-lg"
                    activeTextClassName="text-[#1D4ED8] font-semibold"
                    inactiveTextClassName="text-slate-600 hover:text-slate-900"
                    options={PROGRAM_LEVELS.map((level) => ({
                      value: level,
                      label: level,
                    }))}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="department-select"
                    className="font-label text-label-md text-on-surface"
                  >
                    Department <span className="text-status-danger">*</span>
                  </label>
                  <select
                    id="department-select"
                    required
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  >
                    {departments.map((dept) => (
                      <option key={dept.slug} value={dept.name}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="year-select"
                    className="font-label text-label-md text-on-surface"
                  >
                    Year of Study <span className="text-status-danger">*</span>
                  </label>
                  <select
                    id="year-select"
                    required
                    value={String(yearOfStudy)}
                    onChange={(e) => setYearOfStudy(Number(e.target.value))}
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  >
                    {yearOptions.map((opt) => (
                      <option key={opt.value} value={String(opt.value)}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5 md:col-span-2">
                  <label htmlFor="register-no" className="font-label text-label-md text-on-surface">
                    Register Number{" "}
                    <span className="font-body text-label-sm text-on-surface-muted">(Optional)</span>
                  </label>
                  <input
                    id="register-no"
                    type="text"
                    value={registerNo}
                    onChange={(e) => setRegisterNo(e.target.value.toUpperCase())}
                    placeholder="e.g. WMAYBCA007"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-border-subtle">
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] py-2.5 px-6 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
                >
                  {submitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </section>

          {/* Account Session Card */}
          <section
            aria-label="Account session"
            className="glass-panel rounded-md px-6 py-4 sm:px-8 sm:py-5 flex flex-wrap items-center justify-between gap-4"
          >
            <p className="font-body text-body-sm text-on-surface-muted">
              Signed in as{" "}
              <span className="text-on-surface-secondary font-medium">{currentUser.email}</span>
            </p>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded border border-border-subtle bg-transparent font-label text-label-sm text-on-surface-secondary hover:bg-status-danger-bg hover:text-status-danger hover:border-status-danger/30 transition-colors min-h-[40px] shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </section>
        </div>
      </AppShell>
    );
  }

  const isLogin = mode === "login";

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set("mode", nextMode === "signup" ? "register" : "login");
    window.history.replaceState(null, "", `?${params.toString()}`);
  };

  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <section
        className={`w-full max-w-lg mx-auto glass-panel rounded-md p-6 sm:p-8 flex flex-col gap-6 overflow-hidden transition-[max-height,opacity] duration-300 ease-out ${
          isLogin ? "max-h-[760px]" : "max-h-[1600px]"
        }`}
      >
      {/* Header */}
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <BrandMark showLocation={false} />
        </div>
        <div key={mode} className="flex flex-col gap-2 animate-fade-in-up">
          <h1 className="font-headline text-headline-lg text-on-surface mt-1">
            {isLogin ? `Sign in to ${BRAND.name}` : BRAND.copy.registerHeading}
          </h1>
          <p className="font-body text-body-md text-on-surface-muted">
            {isLogin
              ? "Access your QR passes, certificates, and event roles."
              : BRAND.copy.registerSubheading}
          </p>
        </div>
      </header>

      {/* Mode Switch */}
      <SlidingTabs
        ariaLabel="Account mode"
        fullWidth
        value={mode}
        onChange={switchMode}
        buttonClassName="min-h-[40px] font-label text-label-md"
        pillClassName="bg-primary-container shadow-sm border border-white/70 rounded-md"
        activeTextClassName="text-primary font-semibold"
        options={[
          { value: "login", label: "Sign In" },
          { value: "signup", label: "Create Account" },
        ]}
      />

      <div key={mode} className="flex flex-col gap-6 animate-fade-in-up">

      {/* Optional Photo Upload Row */}
      {!isLogin && (
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-full bg-surface-subtle border border-border-strong flex items-center justify-center shrink-0 overflow-hidden">
            {photoPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photoPreview}
                alt="Profile preview"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-6 h-6 text-on-surface-muted" aria-hidden="true" />
            )}
          </div>
          <div className="flex flex-col items-start gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={handlePhotoSelect}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 min-h-[36px] rounded glass-input text-on-surface hover:border-primary hover:text-primary font-label text-label-sm transition-colors"
            >
              Upload Photo (Optional)
            </button>
            <span className="font-body text-label-sm text-on-surface-muted">
              JPG or PNG · max 2MB
            </span>
          </div>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div
          role="alert"
          className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}
      {successMessage && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Form */}
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        {!isLogin && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="full-name" className="font-label text-label-md text-on-surface">
              Full Name <span className="text-status-danger">*</span>
            </label>
            <input
              id="full-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Enter your full name"
              className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>
        )}

        {/* Email & Phone */}
        <div className={`grid grid-cols-1 ${!isLogin ? "sm:grid-cols-2" : ""} gap-4`}>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email-address" className="font-label text-label-md text-on-surface">
              Email Address <span className="text-status-danger">*</span>
            </label>
            <input
              id="email-address"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="h-11 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            />
          </div>
          {!isLogin && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="phone-number" className="font-label text-label-md text-on-surface">
                Phone Number <span className="text-status-danger">*</span>
              </label>
              <input
                id="phone-number"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98470 00000"
                className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          )}
        </div>

        {/* Password */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="account-password" className="font-label text-label-md text-on-surface">
              Password <span className="text-status-danger">*</span>
            </label>
            {isLogin && (
              <Link
                href="/reset-password"
                className="font-label text-label-sm text-primary hover:text-primary-hover transition-colors"
              >
                Forgot password?
              </Link>
            )}
          </div>
          <input
            id="account-password"
            type="password"
            required
            minLength={isLogin ? 1 : 8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={isLogin ? "Enter your password" : "At least 8 characters"}
            className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
          />
        </div>

        {!isLogin && (
          <>
            {/* Program Level Segmented Selector (UG / PG) */}
            <div className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-on-surface">
                Program Level <span className="text-status-danger">*</span>
              </span>
              <SlidingTabs
                role="radiogroup"
                ariaLabel="Program Level"
                fullWidth
                value={programLevel}
                onChange={handleProgramLevelChange}
                className="h-11 bg-slate-200/60 border border-slate-300/60 p-1 !rounded-xl"
                buttonClassName="h-full font-label text-label-md !rounded-lg"
                pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-lg"
                activeTextClassName="text-[#1D4ED8] font-semibold"
                inactiveTextClassName="text-slate-600 hover:text-slate-900"
                options={PROGRAM_LEVELS.map((level) => ({
                  value: level,
                  label: level,
                }))}
              />
            </div>

            {/* Department & Dynamic Year of Study */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="department-select"
                  className="font-label text-label-md text-on-surface"
                >
                  Department <span className="text-status-danger">*</span>
                </label>
                <select
                  id="department-select"
                  required
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                >
                  {departments.map((dept) => (
                    <option key={dept.slug} value={dept.name}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="year-select"
                  className="font-label text-label-md text-on-surface"
                >
                  Year of Study <span className="text-status-danger">*</span>
                </label>
                <select
                  id="year-select"
                  required
                  value={yearOfStudy}
                  onChange={(e) => setYearOfStudy(Number(e.target.value))}
                  className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                >
                  {yearOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Optional Register Number */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="register-no" className="font-label text-label-md text-on-surface">
                Register Number{" "}
                <span className="font-body text-label-sm text-on-surface-muted">(Optional)</span>
              </label>
              <input
                id="register-no"
                type="text"
                value={registerNo}
                onChange={(e) => setRegisterNo(e.target.value.toUpperCase())}
                placeholder="e.g. WMAYBCA007"
                className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
            </div>
          </>
        )}

        {/* Submit */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] py-2.5 px-4 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors duration-state-change ease-state-change"
          >
            {submitting
              ? "Please wait..."
              : isLogin
                ? "Sign In →"
                : "Save & Continue →"}
          </button>
        </div>
      </form>

      {/* Footnote */}
      {!isLogin && (
        <p className="font-body text-body-sm text-on-surface-muted text-center border-t border-border-footer pt-4">
          {BRAND.copy.registerFootnote}
        </p>
      )}
      </div>
    </section>
    </main>
  );
}
