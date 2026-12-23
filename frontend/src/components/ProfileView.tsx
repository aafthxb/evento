"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { useAuth } from "@/components/AuthProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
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
  registrationsApi,
  type Community,
  type EventSummary,
  type MyCertificateItem,
  type Profile,
  type StudentRegistration,
} from "@/lib/api";

interface DepartmentOption {
  id?: string;
  name: string;
  slug: string;
}

export function ProfileSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading profile">
      {/* Top Profile Hero Card */}
      <section className="glass-panel rounded-md p-6 sm:p-7 flex items-center gap-4">
        <Skeleton className="w-20 h-20 rounded-full shrink-0" />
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
  );
}

export function ProfileView() {
  const router = useRouter();
  const { user, authLoading, setUser, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [departments, setDepartments] = useState<DepartmentOption[]>([
    ...FALLBACK_DEPARTMENTS,
  ]);
  const [tickets, setTickets] = useState<StudentRegistration[]>([]);
  const [certificates, setCertificates] = useState<MyCertificateItem[]>([]);
  const [managedEvents, setManagedEvents] = useState<EventSummary[]>([]);
  const [loadingStats, setLoadingStats] = useState(false);

  // Editable form state
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [programLevel, setProgramLevel] = useState<ProgramLevel>("UG");
  const [department, setDepartment] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [registerNo, setRegisterNo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const yearOptions = useMemo(() => YEAR_OPTIONS_BY_LEVEL[programLevel], [programLevel]);

  const hydrateFromProfile = useCallback((profile: Profile) => {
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
    setPhotoPreview(profile.avatar_url || null);
  }, []);

  useEffect(() => {
    if (user) {
      hydrateFromProfile(user);
    }
  }, [user, hydrateFromProfile]);

  // Reuse cached user from AuthProvider; fetch independent data in parallel.
  useEffect(() => {
    if (authLoading || !user) return;
    let active = true;
    setLoadingStats(true);

    Promise.all([
      communitiesApi.list({ kind: "department" }).catch(() => [] as Community[]),
      registrationsApi.myTickets().catch(() => [] as StudentRegistration[]),
      certificatesApi.myCertificates().catch(() => [] as MyCertificateItem[]),
      eventsApi.listManaged().catch(() => [] as EventSummary[]),
    ])
      .then(([deptItems, myTickets, myCerts, managed]) => {
        if (!active) return;
        if (deptItems.length > 0) {
          const mapped = deptItems.map((c) => ({
            id: c.id,
            name: c.name,
            slug: c.slug,
          }));
          setDepartments(mapped);
          setDepartment((prev) =>
            mapped.some((m) => m.name === prev) ? prev : mapped[0].name
          );
        }
        setTickets(myTickets);
        setCertificates(myCerts);
        setManagedEvents(managed);
      })
      .finally(() => {
        if (active) setLoadingStats(false);
      });

    return () => {
      active = false;
    };
  }, [authLoading, user]);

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
    if (!user) return;
    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const updated = await authApi.updateMe({
        full_name: fullName.trim(),
        phone: phone.trim(),
        ...(photoPreview && photoPreview !== user.avatar_url
          ? { avatar_url: photoPreview }
          : {}),
        program_level: programLevel,
        department_id: selectedDeptObj?.id || null,
        department,
        year_of_study: yearOfStudy,
        register_no: registerNo.trim() || null,
      });
      setUser(updated);
      hydrateFromProfile(updated);
      setSuccessMessage("Profile updated.");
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
    logout();
    router.push("/register?mode=login");
  };

  if (authLoading) {
    return (
      <AppShell>
        <ProfileSkeleton />
      </AppShell>
    );
  }

  if (!user) {
    return (
      <AppShell>
        <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
          <span className="w-12 h-12 rounded-md bg-primary-container text-primary flex items-center justify-center">
            <User className="w-6 h-6" aria-hidden="true" />
          </span>
          <h1 className="font-headline text-headline-md text-on-surface">
            Sign in to view your profile
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            Manage your academic details, profile photo, assigned roles, event passes, and
            certificates in one place.
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/register?mode=login&next=/profile"
              className="inline-flex items-center min-h-[44px] px-5 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              Sign In
            </Link>
            <Link
              href="/register?mode=signup"
              className="inline-flex items-center min-h-[44px] px-5 py-2.5 rounded glass-input text-on-surface hover:border-primary/40 hover:text-primary font-label text-label-lg transition-all duration-150 active:scale-[0.98] hover:-translate-y-px"
            >
              Create Account
            </Link>
          </div>
        </section>
      </AppShell>
    );
  }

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
                    alt={user.full_name}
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
              {user.full_name}
            </h1>
            <p className="font-body text-body-md text-on-surface-secondary truncate">
              {user.email}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-sm bg-primary-container text-primary font-label text-label-sm font-medium">
                {user.academic_label ||
                  `${user.program_level || "UG"} · ${user.department_name || "Student"}`}
              </span>
              {user.is_superuser && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-semibold">
                  Super Admin
                </span>
              )}
              {user.roles?.map((role) => (
                <span
                  key={role.id}
                  className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-subtle border border-border-subtle text-on-surface-secondary text-xs font-medium"
                >
                  {role.role_name}
                  {role.scope_type === "community" ? " (Community)" : ""}
                </span>
              ))}
              {user.register_no && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-sm glass-subtle border border-border-subtle font-mono text-mono-sm text-on-surface-secondary">
                  {user.register_no}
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
            <span className="text-on-surface-secondary font-medium">{user.email}</span>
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
