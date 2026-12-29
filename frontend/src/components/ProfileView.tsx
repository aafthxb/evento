"use client";

import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Award,
  Bug,
  CalendarCheck,
  Camera,
  CheckCircle2,
  ChevronRight,
  History,
  KeyRound,
  LogOut,
  Pencil,
  Settings,
  Shield,
  Ticket,
  User,
  UserPlus,
  X,
} from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthProvider";
import { MobileHeader } from "@/components/MobileHeader";
import { useToast } from "@/components/ToastProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import { useBottomSheet } from "@/hooks/useBottomSheet";
import {
  canCreateAccounts,
  canManageCommunities,
  canViewUserDirectory,
  isAdmin,
} from "@/lib/permissions";
import { deferDuringTabGlide } from "@/lib/navTransition";
import { fileToDataUrl, prepareImageForUpload } from "@/lib/imageCompression";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  AVATAR_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";
import {
  FALLBACK_DEPARTMENTS,
  PROGRAM_LEVELS,
  STAFF_DESIGNATIONS,
  YEAR_OPTIONS_BY_LEVEL,
  type AccountType,
  type ProgramLevel,
  type StaffDesignation,
} from "@/config/brand";
import {
  buildProfileUpdatePayload,
  formatOptionalRollNumber,
  validateAccountFields,
} from "@/lib/accountSignup";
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
import { emitDataSync, useDataSync } from "@/lib/dataSync";

interface DepartmentOption {
  id?: string;
  name: string;
  slug: string;
}

const PROFILE_STATS_GRID_CLASS =
  "grid grid-cols-2 xl:grid-cols-4 gap-2.5 md:gap-4 min-w-0 w-full overflow-x-hidden";

export function ProfileSkeleton() {
  return (
    <div
      className="flex flex-col gap-4 md:gap-6 min-w-0 w-full"
      aria-busy="true"
      aria-label="Loading profile"
    >
      <MobileHeader title="Profile" />

      <div className="flex flex-col gap-4 md:gap-6 min-w-0 w-full overflow-x-hidden">
      {/* Top Profile Hero Card */}
      <section className="glass-panel rounded-3xl md:rounded-md p-4 sm:p-7 flex items-center gap-3.5 sm:gap-4 mt-1 md:mt-0 min-w-0 w-full">
        <Skeleton className="w-[68px] h-[68px] md:w-20 md:h-20 rounded-full shrink-0" />
        <div className="flex flex-col gap-2 flex-1 min-w-0">
          <Skeleton className="h-6 md:h-7 w-44 max-w-full" />
          <Skeleton className="h-3.5 md:h-4 w-56 max-w-full" />
          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
            <Skeleton className="h-5 w-32 rounded-full" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        </div>
      </section>

      {/* 4-Card Stat Grid */}
      <section className={PROFILE_STATS_GRID_CLASS}>
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="glass-panel rounded-2xl md:rounded-md p-3 md:p-4 min-w-0 min-h-[104px] md:min-h-[126px] flex flex-col justify-between md:gap-2"
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <Skeleton className="h-3.5 w-20 md:w-28 max-w-full" />
              <Skeleton className="w-4 h-4 md:w-8 md:h-8 rounded-full md:rounded-md shrink-0" />
            </div>
            <div className="mt-2 md:mt-0 flex flex-col gap-1.5 min-w-0">
              <Skeleton className="h-6 md:h-8 w-10" />
              <Skeleton className="h-3 w-16 md:w-24 max-w-full" />
            </div>
          </div>
        ))}
      </section>

      {/* Read-Only Profile Details Summary */}
      <section className="glass-panel rounded-3xl md:rounded-md p-5 sm:p-8 flex flex-col gap-4 min-w-0 w-full overflow-x-hidden">
        <div className="flex items-center justify-between gap-3 min-w-0">
          <div className="flex flex-col gap-1.5 min-w-0">
            <Skeleton className="h-5 w-32 max-w-full" />
            <Skeleton className="h-3.5 w-52 max-w-full" />
          </div>
          <Skeleton className="h-8 w-16 rounded-full shrink-0" />
        </div>
        <div className="divide-y divide-slate-200/75 min-w-0">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="py-3 flex items-center justify-between gap-3 min-w-0">
              <Skeleton className="h-4 w-28 shrink-0" />
              <Skeleton className="h-4 w-36 max-w-full" />
            </div>
          ))}
        </div>
      </section>
      </div>
    </div>
  );
}

export function ProfileView() {
  const router = useRouter();
  const { user, authLoading, setUser, refreshUser, logout } = useAuth();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [departments, setDepartments] = useState<DepartmentOption[]>([
    ...FALLBACK_DEPARTMENTS,
  ]);
  const [tickets, setTickets] = useState<StudentRegistration[]>([]);
  const [certificates, setCertificates] = useState<MyCertificateItem[]>([]);
  const [managedEvents, setManagedEvents] = useState<EventSummary[]>([]);
  const [loadingStats, setLoadingStats] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const settingsSheet = useBottomSheet({
    open: settingsOpen,
    onClose: () => setSettingsOpen(false),
  });

  // Editable form state
  const [accountType, setAccountType] = useState<AccountType>("student");
  const [designation, setDesignation] = useState<StaffDesignation>("teacher");
  const [staffId, setStaffId] = useState("");
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [programLevel, setProgramLevel] = useState<ProgramLevel>("UG");
  const [department, setDepartment] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [rollNumber, setRollNumber] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yearOptions = useMemo(() => YEAR_OPTIONS_BY_LEVEL[programLevel], [programLevel]);
  const showCommunitiesAdmin = canManageCommunities(user);
  const showRolesAdmin = canViewUserDirectory(user);
  const showCreateAccountAdmin = canCreateAccounts(user);
  const canEditIdentityFields = isAdmin(user);

  const hydrateFromProfile = useCallback((profile: Profile) => {
    setFullName(profile.full_name || "");
    setEmail(profile.email || "");
    setPhone(profile.phone || "");
    const nextType: AccountType =
      profile.account_type === "staff" ? "staff" : "student";
    setAccountType(nextType);
    const nextDesignation: StaffDesignation =
      profile.designation === "hod" ||
      profile.designation === "principal" ||
      profile.designation === "teacher"
        ? profile.designation
        : "teacher";
    setDesignation(nextDesignation);
    setStaffId(profile.staff_id || "");
    const level: ProgramLevel = profile.program_level === "PG" ? "PG" : "UG";
    setProgramLevel(level);
    if (profile.department_name) {
      setDepartment(profile.department_name);
    } else if (nextType === "staff" && nextDesignation === "principal") {
      setDepartment("");
    }
    const maxYear = level === "PG" ? 2 : 4;
    const savedYear =
      profile.year_of_study != null ? Number(profile.year_of_study) : null;
    setYearOfStudy(
      savedYear && Number.isFinite(savedYear) && savedYear >= 1 && savedYear <= maxYear
        ? savedYear
        : 1
    );
    setRollNumber(profile.roll_number || "");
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

    const cancelDeferred = deferDuringTabGlide(() => {
      if (!active) return;
      Promise.all([
        communitiesApi.list({ kind: "department" }).catch(() => [] as Community[]),
        registrationsApi.myTickets().catch(() => [] as StudentRegistration[]),
        certificatesApi.myCertificates().catch(() => [] as MyCertificateItem[]),
        eventsApi.listManaged().catch(() => [] as EventSummary[]),
      ])
        .then(([deptItems, myTickets, myCerts, managed]) => {
          if (!active) return;
          startTransition(() => {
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
          });
        })
        .finally(() => {
          if (active) setLoadingStats(false);
        });
    });

    return () => {
      active = false;
      cancelDeferred();
    };
  }, [authLoading, user]);

  useDataSync(
    ["auth", "users", "roles", "communities", "registrations"],
    (event) => {
      if (authLoading || !user) return;
      if (event.source === "ProfileView" && !event.fromBroadcast) return;

      if (event.topic === "communities") {
        communitiesApi
          .list({ kind: "department" }, { force: true })
          .then((deptItems) => {
            if (deptItems.length > 0) {
              const mapped = deptItems.map((c) => ({
                id: c.id,
                name: c.name,
                slug: c.slug,
              }));
              setDepartments(mapped);
            }
          })
          .catch(() => undefined);
        if (user.department_id && event.communityId === user.department_id) {
          void refreshUser();
        }
        return;
      }

      if (event.topic === "registrations") {
        Promise.all([
          registrationsApi.myTickets(undefined, { force: true }).catch(() => null),
          certificatesApi.myCertificates({ force: true }).catch(() => null),
        ]).then(([nextTickets, nextCerts]) => {
          if (nextTickets) setTickets(nextTickets);
          if (nextCerts) setCertificates(nextCerts);
        });
        return;
      }

      if (
        event.topic === "auth" ||
        event.topic === "roles" ||
        (event.topic === "users" && (!event.userId || event.userId === user.id))
      ) {
        void refreshUser();
      }
    },
    { enabled: !authLoading && Boolean(user) }
  );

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

  const academicSummary = useMemo(() => {
    if (!user) return "";
    if (user.academic_label) return user.academic_label;
    if (user.account_type === "staff") {
      const desigLabel = STAFF_DESIGNATIONS.find(
        (d) => d.value === user.designation
      )?.label;
      return [desigLabel || "Staff", user.department_name].filter(Boolean).join(" · ");
    }
    const yearLabel = user.year_of_study
      ? YEAR_OPTIONS_BY_LEVEL[user.program_level === "PG" ? "PG" : "UG"].find(
          (opt) => opt.value === user.year_of_study
        )?.label
      : undefined;
    return [user.program_level, user.department_name, yearLabel]
      .filter(Boolean)
      .join(" · ");
  }, [user]);

  const handleProgramLevelChange = (nextLevel: ProgramLevel) => {
    setProgramLevel(nextLevel);
    const maxYear = nextLevel === "PG" ? 2 : 4;
    if (yearOfStudy > maxYear) {
      setYearOfStudy(1);
    }
  };

  const handlePhotoSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError(null);

    const prepared = await prepareImageForUpload(file, {
      kind: "avatar",
      maxDimension: 512,
      alwaysCompress: true,
      preferredMimeTypes: ["image/webp", "image/jpeg"],
    });
    if ("error" in prepared) {
      setError(prepared.error);
      return;
    }

    let dataUrl: string;
    try {
      dataUrl = await fileToDataUrl(prepared.file);
    } catch {
      setError("Could not read selected image.");
      return;
    }

    setPhotoPreview(dataUrl);

    if (!isEditing && user) {
      setUploadingPhoto(true);
      try {
        const updated = await authApi.uploadAvatar(prepared.file);
        setUser(updated);
        hydrateFromProfile(updated);
        emitDataSync(["auth", "users"], {
          source: "ProfileView",
          action: "update",
          userId: updated.id,
          departmentId: updated.department_id,
          departmentName: updated.department_name,
          userPatch: {
            fullName: updated.full_name,
            email: updated.email,
            phone: updated.phone,
            avatarUrl: updated.avatar_url,
            accountType: updated.account_type,
            designation: updated.designation,
            staffId: updated.staff_id,
            programLevel: updated.program_level,
            departmentId: updated.department_id,
            departmentName: updated.department_name,
            yearOfStudy: updated.year_of_study,
            rollNumber: updated.roll_number,
            academicLabel: updated.academic_label,
            baseRole: updated.base_role,
          },
        });
        toast.success("Profile photo updated.");
      } catch (err) {
        setPhotoPreview(user.avatar_url || null);
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not update profile photo."
        );
      } finally {
        setUploadingPhoto(false);
      }
    }
  };

  const selectedDeptObj = departments.find((d) => d.name === department);

  const handleCancelEdit = () => {
    if (user) {
      hydrateFromProfile(user);
    }
    setError(null);
    setIsEditing(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) return;
    const isStaffPrincipal =
      accountType === "staff" && designation === "principal";
    const validationError = validateAccountFields({
      accountType,
      fullName,
      phone,
      programLevel: accountType === "student" ? programLevel : null,
      departmentId: isStaffPrincipal && !department ? null : selectedDeptObj?.id || null,
      department: isStaffPrincipal && !department ? null : department,
      yearOfStudy: accountType === "student" ? yearOfStudy : null,
      rollNumber: accountType === "student" ? rollNumber : null,
      designation: accountType === "staff" ? designation : null,
      staffId: accountType === "staff" ? staffId : null,
    });
    if (validationError) {
      setError(validationError);
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const fullPayload = buildProfileUpdatePayload(
        {
          accountType,
          fullName,
          phone,
          avatarUrl: photoPreview,
          programLevel: accountType === "student" ? programLevel : null,
          departmentId: isStaffPrincipal && !department ? null : selectedDeptObj?.id || null,
          department: isStaffPrincipal && !department ? null : department,
          yearOfStudy: accountType === "student" ? yearOfStudy : null,
          rollNumber: accountType === "student" ? rollNumber : null,
          designation: accountType === "staff" ? designation : null,
          staffId: accountType === "staff" ? staffId : null,
        },
        user.avatar_url
      );
      const submitPayload = canEditIdentityFields
        ? fullPayload
        : {
            full_name: fullPayload.full_name,
            phone: fullPayload.phone,
            ...(fullPayload.avatar_url ? { avatar_url: fullPayload.avatar_url } : {}),
            ...(accountType === "student"
              ? {
                  program_level: fullPayload.program_level,
                  year_of_study: fullPayload.year_of_study,
                  roll_number: fullPayload.roll_number,
                }
              : {}),
          };
      const updated = await authApi.updateMe(submitPayload);
      setUser(updated);
      hydrateFromProfile(updated);
      emitDataSync(["auth", "users"], {
        source: "ProfileView",
        action: "update",
        userId: updated.id,
        departmentId: updated.department_id,
        departmentName: updated.department_name,
        userPatch: {
          fullName: updated.full_name,
          email: updated.email,
          phone: updated.phone,
          avatarUrl: updated.avatar_url,
          accountType: updated.account_type,
          designation: updated.designation,
          staffId: updated.staff_id,
          programLevel: updated.program_level,
          departmentId: updated.department_id,
          departmentName: updated.department_name,
          yearOfStudy: updated.year_of_study,
          rollNumber: updated.roll_number,
          academicLabel: updated.academic_label,
          baseRole: updated.base_role,
        },
      });
      toast.success("Profile updated.");
      setIsEditing(false);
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
    setSettingsOpen(false);
    logout();
    router.push("/register?mode=login");
  };

  if (authLoading) {
    return (
      <AppShell hideMobileTopBar>
        <ProfileSkeleton />
      </AppShell>
    );
  }

  if (!user) {
    return (
      <AppShell hideMobileTopBar>
        <div className="flex flex-col gap-4">
          <MobileHeader title="Profile" />
          <section className="glass-panel rounded-3xl md:rounded-md p-6 md:p-8 flex flex-col items-center text-center gap-3 mt-1 md:mt-0">
            <span className="w-12 h-12 rounded-full md:rounded-md bg-primary-container text-primary flex items-center justify-center">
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
                className="btn-glass-primary inline-flex items-center min-h-[44px] px-5 py-2.5 rounded-xl md:rounded font-label text-label-lg"
              >
                Sign In
              </Link>
              <Link
                href="/report-bug"
                className="btn-glass-secondary inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl md:rounded font-label text-label-lg"
              >
                <Bug className="w-4 h-4 text-primary" aria-hidden="true" />
                <span>Report a Bug</span>
              </Link>
            </div>
          </section>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell hideMobileTopBar>
      <div className="flex flex-col gap-4 md:gap-6 min-w-0 w-full">
        <MobileHeader
          title="Profile"
          rightAction={
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Account settings"
              className="glass-mobile-pill-btn w-9 h-9 rounded-full flex items-center justify-center text-on-surface shrink-0 active:scale-95 transition-transform"
            >
              <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          }
        />

        <div className="flex flex-col gap-4 md:gap-6 min-w-0 w-full overflow-x-hidden">
        {/* 1. Compact Profile Hero Card */}
        <section className="glass-panel rounded-3xl md:rounded-md p-4 sm:p-7 flex items-center gap-3.5 sm:gap-4 mt-1 md:mt-0 min-w-0 w-full">
          <div className="relative shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_UPLOAD_ACCEPT}
              className="hidden"
              onChange={handlePhotoSelect}
            />
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload profile photo"
              title={`Upload photo (${ALLOWED_IMAGE_FORMAT_LABEL} · max ${AVATAR_IMAGE_MAX_LABEL})`}
              className="relative block rounded-full group focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60"
            >
              <div className="w-[68px] h-[68px] md:w-20 md:h-20 rounded-full bg-surface-subtle border-[2.5px] border-white md:border md:border-border-strong group-hover:border-primary shadow-md md:shadow-none flex items-center justify-center overflow-hidden transition-colors">
                {photoPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoPreview}
                    alt={user.full_name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-7 h-7 md:w-8 md:h-8 text-on-surface-muted" aria-hidden="true" />
                )}
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 md:-bottom-1 md:-right-1 w-6 h-6 md:w-8 md:h-8 rounded-full bg-primary text-on-primary group-hover:bg-primary-hover border-2 border-white md:border-0 flex items-center justify-center shadow-sm transition-colors">
                <Camera className="w-3 h-3 md:w-4 md:h-4" aria-hidden="true" />
              </span>
            </button>
          </div>

          <div className="flex flex-col gap-0.5 md:gap-1.5 min-w-0 flex-1">
            <h2 className="font-headline text-[18px] font-bold md:text-headline-lg text-on-surface leading-tight truncate">
              {user.full_name}
            </h2>
            <p className="font-body text-[12px] md:text-body-md text-on-surface-secondary truncate">
              {user.email}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 md:gap-2 mt-1.5 md:mt-0.5 min-w-0">
              <span className="inline-block max-w-full truncate px-2.5 py-0.5 rounded-full bg-[#1D4ED8]/10 md:bg-primary-container text-primary border border-[#1D4ED8]/15 md:border-transparent text-[11px] font-semibold">
                {academicSummary}
              </span>
              {isAdmin(user) && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#0F172A] text-white text-[11px] md:text-xs font-semibold whitespace-nowrap">
                  Admin
                </span>
              )}
              {user.roles
                ?.filter(
                  (role) =>
                    !(
                      isAdmin(user) &&
                      (role.role_slug === "admin" || role.role_slug === "super_admin")
                    )
                )
                .map((role) => {
                  const roleName =
                    role.role_name === "Super Admin" ? "Admin" : role.role_name;
                  const communityName =
                    role.role_slug === "community_lead"
                      ? (
                          role as typeof role & { community_name?: string | null }
                        ).community_name?.trim()
                      : "";
                  return (
                    <span
                      key={role.id}
                      className="inline-block max-w-full truncate px-2.5 py-0.5 rounded-full bg-white/90 md:bg-surface-subtle border border-slate-200/80 md:border-border-subtle text-on-surface-secondary text-[11px] md:text-xs font-medium"
                    >
                      {communityName ? `${roleName} · ${communityName}` : roleName}
                    </span>
                  );
                })}
            </div>
          </div>
        </section>

        {/* 2. 4-Card Activity Stat Grid */}
        <section
          aria-label="Personal activity statistics"
          className={PROFILE_STATS_GRID_CLASS}
        >
          <Link
            href="/tickets"
            className="glass-panel rounded-2xl md:rounded-md p-3 md:p-4 min-w-0 min-h-[104px] md:min-h-[126px] flex flex-col justify-between md:gap-2 hover:border-primary/40 active:scale-[0.98] md:active:scale-100 transition-all"
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-on-surface-secondary leading-tight md:font-label md:text-label-md min-w-0">
                Events Attended
              </span>
              <span className="md:w-8 md:h-8 md:rounded-md md:bg-primary-container md:text-primary flex items-center justify-center shrink-0 text-on-surface-secondary">
                <History className="w-3.5 h-3.5 md:hidden" aria-hidden="true" />
                <CheckCircle2 className="hidden md:block w-4 h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 md:mt-0 min-w-0">
              <div className="font-headline text-[22px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                {loadingStats ? "—" : attendedCount}
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold md:font-label md:text-label-sm text-primary mt-1.5 whitespace-nowrap">
                <span>View passes</span>
                <span className="md:hidden" aria-hidden="true">→</span>
                <ArrowRight className="hidden md:inline w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </div>
          </Link>

          <Link
            href="/tickets"
            className="glass-panel rounded-2xl md:rounded-md p-3 md:p-4 min-w-0 min-h-[104px] md:min-h-[126px] flex flex-col justify-between md:gap-2 hover:border-primary/40 active:scale-[0.98] md:active:scale-100 transition-all"
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-on-surface-secondary leading-tight md:font-label md:text-label-md min-w-0">
                <span className="md:hidden">Upcoming</span>
                <span className="hidden md:inline">Upcoming / Registered</span>
              </span>
              <span className="md:w-8 md:h-8 md:rounded-md md:bg-primary-container text-primary flex items-center justify-center shrink-0">
                <Ticket className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 md:mt-0 min-w-0">
              <div className="font-headline text-[22px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                {loadingStats ? "—" : upcomingCount}
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold md:font-label md:text-label-sm text-primary mt-1.5 whitespace-nowrap">
                <span>Open wallet</span>
                <span className="md:hidden" aria-hidden="true">→</span>
                <ArrowRight className="hidden md:inline w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </div>
          </Link>

          <Link
            href="/certificates"
            className="glass-panel rounded-2xl md:rounded-md p-3 md:p-4 min-w-0 min-h-[104px] md:min-h-[126px] flex flex-col justify-between md:gap-2 hover:border-primary/40 active:scale-[0.98] md:active:scale-100 transition-all"
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-on-surface-secondary leading-tight md:font-label md:text-label-md min-w-0">
                <span className="md:hidden">Certificates</span>
                <span className="hidden md:inline">Certificates Earned</span>
              </span>
              <span className="md:w-8 md:h-8 md:rounded-md md:bg-primary-container text-amber-600 md:text-primary flex items-center justify-center shrink-0">
                <Award className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 md:mt-0 min-w-0">
              <div className="font-headline text-[22px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                {loadingStats ? "—" : certificatesCount}
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold md:font-label md:text-label-sm text-primary mt-1.5 whitespace-nowrap">
                <span className="md:hidden">View PDFs →</span>
                <span className="hidden md:inline">View certificates</span>
                <ArrowRight className="hidden md:inline w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </div>
          </Link>

          <Link
            href="/manage"
            className="glass-panel rounded-2xl md:rounded-md p-3 md:p-4 min-w-0 min-h-[104px] md:min-h-[126px] flex flex-col justify-between md:gap-2 hover:border-primary/40 active:scale-[0.98] md:active:scale-100 transition-all"
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <span className="text-[11px] font-medium text-on-surface-secondary leading-tight md:font-label md:text-label-md min-w-0">
                Events Managed
              </span>
              <span className="md:w-8 md:h-8 md:rounded-md md:bg-primary-container text-primary flex items-center justify-center shrink-0">
                <CalendarCheck className="w-3.5 h-3.5 md:w-4 md:h-4" aria-hidden="true" />
              </span>
            </div>
            <div className="mt-2 md:mt-0 min-w-0">
              <div className="font-headline text-[22px] font-bold md:text-headline-lg text-on-surface tabular-nums leading-none">
                {loadingStats ? "—" : managedCount}
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold md:font-label md:text-label-sm text-primary mt-1.5 whitespace-nowrap">
                <span>Manage events</span>
                <span className="md:hidden" aria-hidden="true">→</span>
                <ArrowRight className="hidden md:inline w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </div>
          </Link>
        </section>

        {/* 3. Read-Only-First Profile Details Card */}
        <section className="glass-panel rounded-3xl md:rounded-md p-5 sm:p-8 flex flex-col min-w-0 w-full overflow-x-hidden">
          <div className="flex items-center justify-between gap-3 mb-3.5 md:mb-0 md:border-b md:border-border-subtle md:pb-4 min-w-0">
            <div className="min-w-0">
              <h2 className="font-headline text-[16px] font-bold md:text-headline-md md:font-semibold text-on-surface leading-snug">
                Profile Details
              </h2>
              <p className="text-[11.5px] md:font-body md:text-body-sm text-on-surface-muted mt-0.5 leading-snug">
                Contact &amp; academic info for passes and certificates
              </p>
            </div>
            {!isEditing && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setIsEditing(true);
                }}
                className="btn-glass-tint shrink-0 min-h-[38px] md:h-9 px-3.5 rounded-xl md:rounded-full text-[12.5px] md:text-label-sm font-semibold inline-flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Edit</span>
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-2 md:mt-4 px-3.5 py-2.5 rounded-xl md:rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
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

          {!isEditing ? (
            <dl className="divide-y divide-slate-200/75 mt-1 md:mt-3">
              <div className="py-2.5 md:py-3.5 first:pt-1 flex items-center justify-between gap-3">
                <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                  Account Type
                </dt>
                <dd className="text-[13px] md:text-body-md font-semibold text-on-surface capitalize text-right truncate">
                  {user.account_type === "staff" ? "Staff" : "Student"}
                </dd>
              </div>
              <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                  Phone Number
                </dt>
                <dd className="font-mono text-[13px] md:text-mono-md font-medium text-on-surface tabular-nums text-right truncate">
                  {user.phone || "Not added"}
                </dd>
              </div>
              {user.account_type === "staff" ? (
                <>
                  <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                    <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                      Designation
                    </dt>
                    <dd className="text-[13px] md:text-body-md font-semibold text-on-surface text-right truncate">
                      {STAFF_DESIGNATIONS.find((d) => d.value === user.designation)?.label ||
                        academicSummary ||
                        "Staff"}
                    </dd>
                  </div>
                  {user.department_name && (
                    <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                      <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                        Department
                      </dt>
                      <dd className="text-[13px] md:text-body-md font-semibold text-on-surface text-right truncate">
                        {user.department_name}
                      </dd>
                    </div>
                  )}
                  {user.staff_id && (
                    <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                      <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                        Staff ID
                      </dt>
                      <dd className="font-mono text-[13px] md:text-mono-md font-semibold text-on-surface tracking-wide text-right truncate">
                        {user.staff_id}
                      </dd>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                    <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                      Academic Info
                    </dt>
                    <dd className="text-[13px] md:text-body-md font-semibold text-on-surface text-right truncate">
                      {academicSummary || "Not set"}
                    </dd>
                  </div>
                  {formatOptionalRollNumber(user.roll_number) && (
                    <div className="py-2.5 md:py-3.5 flex items-center justify-between gap-3">
                      <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                        Roll Number
                      </dt>
                      <dd className="font-mono text-[13px] md:text-mono-md font-semibold text-on-surface tracking-wide text-right truncate">
                        {formatOptionalRollNumber(user.roll_number)}
                      </dd>
                    </div>
                  )}
                </>
              )}
              {(showCommunitiesAdmin || showRolesAdmin || showCreateAccountAdmin) && (
                <div className="py-2.5 md:py-3.5 last:pb-0.5 flex items-center justify-between gap-3">
                  <dt className="text-[12.5px] md:text-body-sm font-medium text-on-surface-secondary shrink-0">
                    Administration
                  </dt>
                  <dd className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                    {showCreateAccountAdmin && (
                      <Link
                        href="/accounts"
                        className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary hover:underline whitespace-nowrap"
                      >
                        <span>Create Account</span>
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}
                    {showCommunitiesAdmin && (
                      <Link
                        href="/communities"
                        className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary hover:underline whitespace-nowrap"
                      >
                        <span>Communities</span>
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}
                    {showRolesAdmin && (
                      <Link
                        href="/roles"
                        className="inline-flex items-center gap-1 text-[13px] font-semibold text-primary hover:underline whitespace-nowrap"
                      >
                        <span>Roles &amp; Access</span>
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <form
              className="flex flex-col gap-4 md:gap-5 mt-4 pt-4 border-t border-slate-200/75"
              onSubmit={handleSubmit}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 md:gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="full-name"
                    className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                  >
                    Full Name <span className="text-primary">*</span>
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="h-11 px-3.5 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-body text-[13px] md:text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="email-address"
                    className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                  >
                    Email Address <span className="text-primary">*</span>
                  </label>
                  <input
                    id="email-address"
                    type="email"
                    required
                    readOnly
                    value={email}
                    className="h-11 px-3.5 rounded-xl md:rounded bg-slate-100/70 md:glass-input border border-slate-200/80 md:border-border-subtle font-body text-[13px] md:text-body-sm text-on-surface-secondary opacity-85 focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="phone-number"
                    className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                  >
                    Phone Number <span className="text-primary">*</span>
                  </label>
                  <input
                    id="phone-number"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98470 00000"
                    className="h-11 px-3.5 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-mono text-[13px] md:text-mono-sm text-on-surface tabular-nums focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface">
                    Account Type {!canEditIdentityFields && <span className="text-on-surface-muted font-normal">(Managed by Admin)</span>}
                  </span>
                  {canEditIdentityFields ? (
                    <SlidingTabs
                      role="radiogroup"
                      ariaLabel="Account Type"
                      fullWidth
                      value={accountType}
                      onChange={(nextType) => {
                        setAccountType(nextType);
                        setError(null);
                      }}
                      className="h-11 bg-slate-200/65 border border-white/80 p-1 !rounded-xl"
                      buttonClassName="h-full font-label text-label-md !rounded-[10px]"
                      pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-[10px]"
                      activeTextClassName="text-[#1D4ED8] font-semibold"
                      inactiveTextClassName="text-slate-600 hover:text-slate-900"
                      options={[
                        { value: "student", label: "Student" },
                        { value: "staff", label: "Staff" },
                      ]}
                    />
                  ) : (
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={accountType === "staff" ? "Staff" : "Student"}
                      className="h-11 px-3.5 rounded-xl md:rounded bg-slate-100/70 md:glass-input border border-slate-200/80 md:border-border-subtle font-body text-[13px] md:text-body-sm text-on-surface-secondary opacity-85"
                    />
                  )}
                </div>

                {accountType === "student" ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface">
                        Program Level <span className="text-primary">*</span>
                      </span>
                      <SlidingTabs
                        role="radiogroup"
                        ariaLabel="Program Level"
                        fullWidth
                        value={programLevel}
                        onChange={handleProgramLevelChange}
                        className="h-11 bg-slate-200/65 border border-white/80 p-1 !rounded-xl"
                        buttonClassName="h-full font-label text-label-md !rounded-[10px]"
                        pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-[10px]"
                        activeTextClassName="text-[#1D4ED8] font-semibold"
                        inactiveTextClassName="text-slate-600 hover:text-slate-900"
                        options={PROGRAM_LEVELS.map((level) => ({
                          value: level,
                          label: level,
                        }))}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3 md:contents">
                      <div className="flex flex-col gap-1.5">
                        <label
                          htmlFor="department-select"
                          className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                        >
                          Department <span className="text-primary">*</span>
                        </label>
                        <select
                          id="department-select"
                          required
                          disabled={!canEditIdentityFields}
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                          className="h-11 px-3 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-body text-[13px] md:text-body-md font-medium text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:opacity-75 disabled:cursor-not-allowed"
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
                          className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                        >
                          Year of Study <span className="text-primary">*</span>
                        </label>
                        <select
                          id="year-select"
                          required
                          value={String(yearOfStudy)}
                          onChange={(e) => setYearOfStudy(Number(e.target.value))}
                          className="h-11 px-3 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-body text-[13px] md:text-body-md font-medium text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15"
                        >
                          {yearOptions.map((opt) => (
                            <option key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5 md:col-span-2">
                      <label
                        htmlFor="roll-number"
                        className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                      >
                        Roll Number <span className="text-primary">*</span>
                      </label>
                      <input
                        id="roll-number"
                        type="text"
                        required
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                        placeholder="e.g. 12"
                        className="h-11 px-3.5 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-mono text-[13px] md:text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="designation-select"
                        className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                      >
                        Designation <span className="text-primary">*</span>
                      </label>
                      <select
                        id="designation-select"
                        required
                        disabled={!canEditIdentityFields}
                        value={designation}
                        onChange={(e) =>
                          setDesignation(e.target.value as StaffDesignation)
                        }
                        className="h-11 px-3 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-body text-[13px] md:text-body-md font-medium text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:opacity-75 disabled:cursor-not-allowed"
                      >
                        {STAFF_DESIGNATIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="department-select"
                        className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                      >
                        Department{" "}
                        {designation !== "principal" && (
                          <span className="text-primary">*</span>
                        )}
                      </label>
                      <select
                        id="department-select"
                        required={designation !== "principal"}
                        disabled={!canEditIdentityFields}
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className="h-11 px-3 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-body text-[13px] md:text-body-md font-medium text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:opacity-75 disabled:cursor-not-allowed"
                      >
                        {designation === "principal" && (
                          <option value="">All Departments (Optional)</option>
                        )}
                        {departments.map((dept) => (
                          <option key={dept.slug} value={dept.name}>
                            {dept.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="staff-id"
                        className="text-[12px] font-semibold md:font-label md:text-label-md md:font-medium text-on-surface"
                      >
                        Staff ID{" "}
                        <span className="text-on-surface-muted font-normal">
                          (Optional)
                        </span>
                      </label>
                      <input
                        id="staff-id"
                        type="text"
                        readOnly={!canEditIdentityFields}
                        disabled={!canEditIdentityFields}
                        value={staffId}
                        onChange={(e) => setStaffId(e.target.value.toUpperCase())}
                        placeholder="Optional, e.g. EMP-042"
                        className="h-11 px-3.5 rounded-xl md:rounded bg-white/90 md:glass-input border border-slate-200/90 md:border-border-subtle font-mono text-[13px] md:text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-2 focus:ring-[#1D4ED8]/15 disabled:opacity-75 disabled:cursor-not-allowed"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 md:flex md:items-center md:justify-end gap-2.5 md:gap-3 pt-2 md:border-t md:border-border-subtle">
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  disabled={submitting}
                  className="btn-glass-secondary h-11 px-5 rounded-xl md:rounded font-semibold md:font-label text-[13.5px] md:text-label-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-glass-primary h-11 px-6 rounded-xl md:rounded font-semibold md:font-label text-[13.5px] md:text-label-lg"
                >
                  {submitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Mobile Support & Bug Reporting Card */}
        <Link
          href="/report-bug"
          className="md:hidden glass-panel rounded-2xl px-4 py-3.5 flex items-center justify-between gap-3 active:scale-[0.99] transition-transform"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-full bg-[#1D4ED8]/10 border border-[#1D4ED8]/15 text-primary flex items-center justify-center shrink-0">
              <Bug className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="flex flex-col min-w-0">
              <span className="text-[13.5px] font-semibold text-on-surface leading-tight">
                Report a Bug
              </span>
              <span className="text-[11.5px] text-on-surface-muted leading-tight mt-0.5 truncate">
                Found an issue? Let us know
              </span>
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-on-surface-muted shrink-0" aria-hidden="true" />
        </Link>

        {/* 4. Account & Sign Out Footer Card */}
        <section
          aria-label="Account session"
          className="glass-panel rounded-2xl md:rounded-md px-4 py-3.5 sm:px-8 sm:py-5 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[11px] md:text-body-sm text-on-surface-muted leading-tight">
              Signed in as
            </p>
            <p className="text-[12.5px] md:text-body-sm font-medium text-on-surface truncate mt-0.5">
              {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="btn-glass-danger shrink-0 min-h-[40px] md:h-10 px-3.5 rounded-xl md:rounded font-semibold md:font-label text-[12.5px] md:text-label-sm inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </section>
        </div>
      </div>

      {/* Mobile Account Settings Bottom Sheet */}
      {settingsSheet.shouldRender &&
        createPortal(
          <div
            className={`md:hidden fixed inset-0 z-[100] flex items-end justify-center overflow-hidden overscroll-contain ${
              settingsSheet.isClosing || !settingsOpen ? "pointer-events-none" : ""
            }`}
          >
            <div
              ref={settingsSheet.backdropRef}
              aria-hidden="true"
              onClick={settingsSheet.handleBackdropClick}
              className={`absolute inset-0 bg-[#0F172A]/40 overscroll-contain touch-none will-change-[opacity] transition-opacity duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                settingsSheet.isShown ? "opacity-100" : "opacity-0"
              }`}
            />
            <div
              ref={settingsSheet.panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Account settings"
              tabIndex={-1}
              onTransitionEnd={settingsSheet.handlePanelTransitionEnd}
              className={`relative w-full max-w-[420px] max-h-[min(85dvh,calc(100dvh-env(safe-area-inset-top)-4rem))] bg-white/[0.98] rounded-t-[28px] border-t border-white pb-[env(safe-area-inset-bottom)] shadow-2xl flex flex-col overflow-hidden outline-none focus:outline-none transform-gpu [backface-visibility:hidden] [contain:layout_style] will-change-transform transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                settingsSheet.isShown ? "translate-y-0" : "translate-y-full"
              }`}
            >
              {/* Mobile sheet handle */}
              <div
                ref={settingsSheet.dragHandleRef}
                className="flex justify-center pt-2.5 pb-1 shrink-0 touch-none"
              >
                <span className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
              </div>

              {/* Sticky Header */}
              <div
                ref={settingsSheet.dragHeaderRef}
                className="shrink-0 px-5 pt-1.5 pb-3 flex items-center justify-between touch-none md:touch-auto"
              >
                <h2 className="font-headline text-[18px] font-bold text-on-surface">
                  Account Settings
                </h2>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close"
                  className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-on-surface"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div
                ref={settingsSheet.scrollBodyRef}
                className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-5 pb-6 flex flex-col gap-2"
              >

              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  setIsEditing(true);
                }}
                className="min-h-[48px] px-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-3 text-left text-[14px] font-semibold text-on-surface"
              >
                <span className="inline-flex items-center gap-3">
                  <Pencil className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span>Edit Profile Details</span>
                </span>
                <ChevronRight className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
              </button>

              <Link
                href="/certificates"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[48px] px-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-3 text-[14px] font-semibold text-on-surface"
              >
                <span className="inline-flex items-center gap-3">
                  <Award className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span>Certificates</span>
                </span>
                <ChevronRight className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
              </Link>

              {showCreateAccountAdmin && (
                <Link
                  href="/accounts"
                  onClick={() => setSettingsOpen(false)}
                  className="min-h-[48px] px-3.5 rounded-2xl bg-[#1D4ED8]/8 hover:bg-[#1D4ED8]/12 border border-[#1D4ED8]/15 flex items-center justify-between gap-3 text-[14px] font-semibold text-primary"
                >
                  <span className="inline-flex items-center gap-3">
                    <UserPlus className="w-4 h-4 text-primary" aria-hidden="true" />
                    <span>Create Account</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-primary" aria-hidden="true" />
                </Link>
              )}

              {showCommunitiesAdmin && (
                <Link
                  href="/communities"
                  onClick={() => setSettingsOpen(false)}
                  className="min-h-[48px] px-3.5 rounded-2xl bg-[#1D4ED8]/8 hover:bg-[#1D4ED8]/12 border border-[#1D4ED8]/15 flex items-center justify-between gap-3 text-[14px] font-semibold text-primary"
                >
                  <span className="inline-flex items-center gap-3">
                    <Settings className="w-4 h-4 text-primary" aria-hidden="true" />
                    <span>Manage Communities</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-primary" aria-hidden="true" />
                </Link>
              )}

              {showRolesAdmin && (
                <Link
                  href="/roles"
                  onClick={() => setSettingsOpen(false)}
                  className="min-h-[48px] px-3.5 rounded-2xl bg-[#1D4ED8]/8 hover:bg-[#1D4ED8]/12 border border-[#1D4ED8]/15 flex items-center justify-between gap-3 text-[14px] font-semibold text-primary"
                >
                  <span className="inline-flex items-center gap-3">
                    <Shield className="w-4 h-4 text-primary" aria-hidden="true" />
                    <span>Roles &amp; Access</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-primary" aria-hidden="true" />
                </Link>
              )}

              <Link
                href="/report-bug"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[48px] px-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-3 text-[14px] font-semibold text-on-surface"
              >
                <span className="inline-flex items-center gap-3">
                  <Bug className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span>Report a Bug</span>
                </span>
                <ChevronRight className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
              </Link>

              <Link
                href="/reset-password"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[48px] px-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-3 text-[14px] font-semibold text-on-surface"
              >
                <span className="inline-flex items-center gap-3">
                  <KeyRound className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span>Reset Password</span>
                </span>
                <ChevronRight className="w-4 h-4 text-on-surface-muted" aria-hidden="true" />
              </Link>

              <button
                type="button"
                onClick={handleLogout}
                className="btn-glass-danger mt-1 min-h-[48px] px-3.5 rounded-2xl flex items-center justify-center gap-2 text-[14px] font-semibold"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Sign out</span>
              </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </AppShell>
  );
}
