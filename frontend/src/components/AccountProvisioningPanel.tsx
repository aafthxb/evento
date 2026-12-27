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
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  ShieldAlert,
  Upload,
  User,
  X,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { AccountProvisioningSkeleton } from "@/components/PageSkeletons";
import { useToast } from "@/components/ToastProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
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
  CSV_SAMPLE_HEADERS,
  buildAccountCreatePayload,
  buildSampleAccountsRows,
  formatCsvString,
  validateAccountFields,
} from "@/lib/accountSignup";
import {
  ApiError,
  accountsApi,
  communitiesApi,
  triggerBlobDownload,
  type AccountCreateResponse,
  type BulkImportResponse,
  type Community,
} from "@/lib/api";
import { emitDataSync, useDataSync } from "@/lib/dataSync";
import { fileToDataUrl, prepareImageForUpload } from "@/lib/imageCompression";
import {
  canCreateAccounts,
  getAccountCreationDepartmentIds,
  getCreatableAccountRoles,
  isAdmin,
  isPrincipal,
} from "@/lib/permissions";
import {
  ALLOWED_IMAGE_FORMAT_LABEL,
  AVATAR_IMAGE_MAX_LABEL,
  IMAGE_UPLOAD_ACCEPT,
} from "@/lib/uploadPolicy";
import {
  getEmailError,
  getPhoneError,
  normalizeEmail,
  normalizePhone,
  validateBulkImportCsv,
  type CsvValidationPreview,
} from "@/lib/validation";

type ProvisionTab = "single" | "bulk";
type ResultFilter = "all" | "created" | "failed";
type PreviewFilter = "all" | "invalid" | "valid";

interface DepartmentOption {
  id?: string;
  name: string;
  slug: string;
}

const ROLE_LABELS: Record<string, string> = {
  student: "Student",
  teacher: "Teacher / Faculty",
  hod: "HOD",
  principal: "Principal",
};

export function AccountProvisioningPanel() {
  const { user, authLoading } = useAuth();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const hasAccess = canCreateAccounts(user);
  const isAdminUser = isAdmin(user);
  const isPrincipalUser = isPrincipal(user);
  const allowedRoles = useMemo(() => getCreatableAccountRoles(user), [user]);
  const allowedDeptIds = useMemo(
    () => getAccountCreationDepartmentIds(user),
    [user]
  );
  const isDepartmentScoped =
    allowedDeptIds.length > 0 && !isAdminUser && !isPrincipalUser;

  const allowedStaffDesignations = useMemo(
    () =>
      STAFF_DESIGNATIONS.filter((opt) => allowedRoles.includes(opt.value)),
    [allowedRoles]
  );

  const [tab, setTab] = useState<ProvisionTab>("single");
  const [departments, setDepartments] = useState<DepartmentOption[]>([
    ...FALLBACK_DEPARTMENTS,
  ]);

  // Single account form state
  const [accountType, setAccountType] = useState<AccountType>("student");
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [programLevel, setProgramLevel] = useState<ProgramLevel>("UG");
  const [department, setDepartment] = useState<string>(FALLBACK_DEPARTMENTS[0].name);
  const [yearOfStudy, setYearOfStudy] = useState<number>(1);
  const [rollNumber, setRollNumber] = useState("");
  const [designation, setDesignation] = useState<StaffDesignation>("teacher");
  const [staffId, setStaffId] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<AccountCreateResponse | null>(null);
  const [copiedPassword, setCopiedPassword] = useState(false);

  // Bulk import state
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvValidationPreview | null>(null);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>("all");
  const [importing, setImporting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkImportResponse | null>(null);
  const [resultFilter, setResultFilter] = useState<ResultFilter>("all");

  const yearOptions = useMemo(
    () => YEAR_OPTIONS_BY_LEVEL[programLevel],
    [programLevel]
  );

  // Load departments from API
  useEffect(() => {
    let active = true;
    communitiesApi
      .list({ kind: "department" })
      .then((items: Community[]) => {
        if (!active || items.length === 0) return;
        const mapped = items.map((c) => ({ id: c.id, name: c.name, slug: c.slug }));
        setDepartments(mapped);
      })
      .catch(() => {
        // Retain fallback department list
      });
    return () => {
      active = false;
    };
  }, []);

  useDataSync("communities", () => {
    communitiesApi
      .list({ kind: "department" }, { force: true })
      .then((items: Community[]) => {
        if (items.length === 0) return;
        setDepartments(items.map((c) => ({ id: c.id, name: c.name, slug: c.slug })));
      })
      .catch(() => undefined);
  });

  const scopedDepartments = useMemo(() => {
    if (!isDepartmentScoped) return departments;
    const idSet = new Set(allowedDeptIds);
    const filtered = departments.filter((d) => d.id && idSet.has(d.id));
    if (filtered.length > 0) return filtered;
    if (user?.department_name) {
      return [
        {
          id: user.department_id || allowedDeptIds[0],
          name: user.department_name,
          slug: user.department_name.toLowerCase().replace(/\s+/g, "-"),
        },
      ];
    }
    return departments;
  }, [isDepartmentScoped, allowedDeptIds, departments, user?.department_id, user?.department_name]);

  const isDepartmentLocked = isDepartmentScoped && scopedDepartments.length === 1;
  const lockedDepartmentName = isDepartmentLocked ? scopedDepartments[0].name : null;

  // Keep selected department synced with scoped options
  useEffect(() => {
    if (scopedDepartments.length === 0) return;
    if (isDepartmentLocked) {
      setDepartment(scopedDepartments[0].name);
      return;
    }
    setDepartment((prev) => {
      if (accountType === "staff" && designation === "principal" && prev === "") {
        return "";
      }
      return scopedDepartments.some((d) => d.name === prev)
        ? prev
        : scopedDepartments[0].name;
    });
  }, [scopedDepartments, isDepartmentLocked, accountType, designation]);

  // Keep designation synced with caller's allowed staff designations
  useEffect(() => {
    if (
      allowedStaffDesignations.length > 0 &&
      !allowedStaffDesignations.some((opt) => opt.value === designation)
    ) {
      setDesignation(allowedStaffDesignations[0].value);
    }
  }, [allowedStaffDesignations, designation]);

  const sampleRows = useMemo(
    () =>
      buildSampleAccountsRows({
        allowedRoles,
        lockedDepartmentName,
      }),
    [allowedRoles, lockedDepartmentName]
  );

  const filteredBulkRows = useMemo(() => {
    if (!bulkResult) return [];
    if (resultFilter === "all") return bulkResult.results;
    return bulkResult.results.filter((r) => r.status === resultFilter);
  }, [bulkResult, resultFilter]);

  const filteredPreviewRows = useMemo(() => {
    if (!csvPreview) return [];
    if (previewFilter === "all") return csvPreview.rows;
    if (previewFilter === "invalid") return csvPreview.rows.filter((r) => !r.isValid);
    return csvPreview.rows.filter((r) => r.isValid);
  }, [csvPreview, previewFilter]);

  if (authLoading) {
    return <AccountProvisioningSkeleton />;
  }

  if (!user || !hasAccess) {
    return (
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Create Account
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Provision student and staff accounts individually or in bulk via CSV.
          </p>
        </header>

        <section className="glass-panel rounded-md p-8 flex flex-col items-center text-center gap-3">
          <span className="w-12 h-12 rounded-full bg-status-danger-bg text-status-danger flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </span>
          <h2 className="font-headline text-headline-md text-on-surface">
            Access Restricted
          </h2>
          <p className="font-body text-body-md text-on-surface-secondary max-w-md">
            {!user
              ? "Sign in with an HOD, Principal, Admin, or authorized account to create user accounts."
              : "Account provisioning requires HOD, Principal, Admin, or accounts.create permission."}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {!user ? (
              <Link
                href="/register?mode=login&next=/accounts"
                className="inline-flex items-center min-h-[40px] px-5 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors"
              >
                Sign In
              </Link>
            ) : (
              <Link
                href="/dashboard"
                className="inline-flex items-center min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface hover:border-primary hover:text-primary transition-colors"
              >
                Back to Dashboard
              </Link>
            )}
          </div>
        </section>
      </div>
    );
  }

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
    try {
      const dataUrl = await fileToDataUrl(prepared.file);
      setPhotoPreview(dataUrl);
    } catch {
      setError("Could not read selected image.");
    }
  };

  const handleSingleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setCreatedResult(null);
    setCopiedPassword(false);

    const nextEmailError = getEmailError(email);
    const nextPhoneError = getPhoneError(phone);
    setEmailError(nextEmailError);
    setPhoneError(nextPhoneError);
    if (nextEmailError || nextPhoneError) {
      return;
    }

    const selectedDeptObj = scopedDepartments.find((d) => d.name === department);
    const isStaffPrincipal =
      accountType === "staff" && designation === "principal";
    const hasCustomPassword = password.trim().length > 0;
    const normalizedEmail = normalizeEmail(email);
    const normalizedPhone = normalizePhone(phone);

    const validationError = validateAccountFields(
      {
        accountType,
        fullName,
        email: normalizedEmail,
        phone: normalizedPhone,
        password: hasCustomPassword ? password : "",
        programLevel: accountType === "student" ? programLevel : null,
        departmentId:
          isStaffPrincipal && !department ? null : selectedDeptObj?.id || null,
        department: isStaffPrincipal && !department ? null : department,
        yearOfStudy: accountType === "student" ? yearOfStudy : null,
        rollNumber: accountType === "student" ? rollNumber : null,
        designation: accountType === "staff" ? designation : null,
        staffId: accountType === "staff" ? staffId : null,
      },
      { requireEmail: true, requirePassword: hasCustomPassword }
    );
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const payload = buildAccountCreatePayload({
        accountType,
        fullName,
        email: normalizedEmail,
        phone: normalizedPhone,
        password: hasCustomPassword ? password : undefined,
        avatarUrl: photoPreview,
        programLevel: accountType === "student" ? programLevel : null,
        departmentId:
          isStaffPrincipal && !department ? null : selectedDeptObj?.id || null,
        department: isStaffPrincipal && !department ? null : department,
        yearOfStudy: accountType === "student" ? yearOfStudy : null,
        rollNumber: accountType === "student" ? rollNumber : null,
        designation: accountType === "staff" ? designation : null,
        staffId: accountType === "staff" ? staffId : null,
      });

      const res = await accountsApi.create(payload);
      const roleLabel = ROLE_LABELS[res.user.base_role] || res.user.base_role;
      const deptSuffix = res.user.department_name
        ? ` · ${res.user.department_name}`
        : "";
      toast.success(
        `Created account for ${res.user.full_name} (${res.user.email}) — ${roleLabel}${deptSuffix}.`
      );
      setCreatedResult(res.generated_password ? res : null);
      emitDataSync(["users", "roles"], {
        source: "AccountProvisioningPanel",
        action: "create",
        userId: res.user.id,
        departmentId: res.user.department_id,
        departmentName: res.user.department_name,
        userPatch: {
          fullName: res.user.full_name,
          email: res.user.email,
          phone: res.user.phone,
          avatarUrl: res.user.avatar_url,
          accountType: res.user.account_type,
          designation: res.user.designation,
          staffId: res.user.staff_id,
          programLevel: res.user.program_level,
          departmentId: res.user.department_id,
          departmentName: res.user.department_name,
          yearOfStudy: res.user.year_of_study,
          rollNumber: res.user.roll_number,
          academicLabel: res.user.academic_label,
          baseRole: res.user.base_role,
        },
      });
      // Reset identity fields for rapid sequential provisioning
      setFullName("");
      setEmail("");
      setPhone("");
      setEmailError(null);
      setPhoneError(null);
      setPassword("");
      setRollNumber("");
      setStaffId("");
      setPhotoPreview(null);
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

  const handleCopyTempPassword = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPassword(true);
      setTimeout(() => setCopiedPassword(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadSampleCsv = () => {
    const csv = formatCsvString(CSV_SAMPLE_HEADERS, sampleRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(blob, "passiffy-accounts-sample.csv");
  };

  const handleCsvFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    setCsvFile(file);
    setBulkError(null);
    setBulkResult(null);
    setCsvPreview(null);
    setPreviewFilter("all");

    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setBulkError("CSV file must be 2 MB or smaller.");
      return;
    }

    try {
      const text = await file.text();
      const preview = validateBulkImportCsv(text);
      setCsvPreview(preview);
      if (preview.error) {
        setBulkError(preview.error);
      }
    } catch {
      setBulkError("Could not read selected CSV file.");
    }
  };

  const handleBulkSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!csvFile) {
      setBulkError("Select a CSV file before starting the import.");
      return;
    }
    if (csvPreview?.error) {
      setBulkError(csvPreview.error);
      return;
    }
    if (csvPreview && csvPreview.validCount === 0) {
      setBulkError(
        "No valid rows found. Fix the flagged email or phone errors before uploading."
      );
      return;
    }
    setImporting(true);
    setBulkError(null);
    setBulkResult(null);
    setResultFilter("all");
    try {
      const res = await accountsApi.bulkImport(csvFile);
      setBulkResult(res);
      if (res.created_count > 0) {
        emitDataSync(["users", "roles"], {
          source: "AccountProvisioningPanel",
          action: "bulk",
        });
      }
    } catch (err) {
      setBulkError(
        err instanceof ApiError
          ? err.message
          : "Bulk import failed. Please verify the CSV format and try again."
      );
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadReportCsv = () => {
    if (!bulkResult) return;
    const headers = [
      "row_number",
      "full_name",
      "email",
      "role",
      "department",
      "status",
      "reason",
      "generated_password",
    ];
    const rows = bulkResult.results.map((r) => [
      String(r.row_number),
      r.full_name,
      r.email,
      r.role,
      r.department,
      r.status,
      r.reason,
      r.generated_password || "",
    ]);
    const csv = formatCsvString(headers, rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(blob, "passiffy-bulk-import-report.csv");
  };

  return (
    <div className="flex flex-col gap-6 w-full">
      <header className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-on-surface">
          Create Account
        </h1>
        <p className="font-body text-body-md text-on-surface-secondary">
          Provision student and staff accounts individually or upload a CSV batch.
        </p>
      </header>

      <SlidingTabs
        ariaLabel="Account creation mode"
        value={tab}
        onChange={(next) => {
          setTab(next);
          setError(null);
          setEmailError(null);
          setPhoneError(null);
          setBulkError(null);
        }}
        className="self-start"
        buttonClassName="px-3.5 py-1.5 min-h-[36px] font-label text-label-md shrink-0 whitespace-nowrap"
        options={[
          { value: "single", label: "Single Account" },
          { value: "bulk", label: "Bulk Import (CSV)" },
        ]}
      />

      {tab === "single" ? (
        <section className="glass-panel rounded-md p-6 flex flex-col gap-5 w-full">
          {createdResult && (
            <div
              role="status"
              className="p-4 rounded-md bg-status-live-bg border border-status-live/25 flex flex-col gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-status-live font-label text-label-md min-w-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 break-words">
                    Created account for {createdResult.user.full_name} (
                    {createdResult.user.email}) —{" "}
                    {ROLE_LABELS[createdResult.user.base_role] ||
                      createdResult.user.base_role}
                    {createdResult.user.department_name
                      ? ` · ${createdResult.user.department_name}`
                      : ""}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss temporary password notice"
                  onClick={() => setCreatedResult(null)}
                  className="p-0.5 rounded text-status-live hover:bg-status-live/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {createdResult.generated_password && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="font-body text-body-sm text-on-surface-secondary">
                    Temporary password:
                  </span>
                  <code className="px-2 py-0.5 rounded bg-white border border-border-subtle font-mono text-mono-sm text-on-surface select-all">
                    {createdResult.generated_password}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyTempPassword(createdResult.generated_password!)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                  >
                    {copiedPassword ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                  <span className="font-body text-[12px] text-on-surface-muted">
                    Share this securely — it will not be shown again.
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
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

          {/* Optional photo */}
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
                accept={IMAGE_UPLOAD_ACCEPT}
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
                {ALLOWED_IMAGE_FORMAT_LABEL} · max {AVATAR_IMAGE_MAX_LABEL}
              </span>
            </div>
          </div>

          <form className="flex flex-col gap-4" noValidate onSubmit={handleSingleSubmit}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-md text-on-surface">
                  Account Type <span className="text-status-danger">*</span>
                </span>
                <SlidingTabs
                  role="radiogroup"
                  ariaLabel="Account Type"
                  fullWidth
                  value={accountType}
                  onChange={(nextType) => {
                    setAccountType(nextType);
                    setError(null);
                    setEmailError(null);
                    setPhoneError(null);
                  }}
                  className="h-11 bg-slate-200/60 border border-slate-300/60 p-1 !rounded-xl"
                  buttonClassName="h-full font-label text-label-md !rounded-lg"
                  pillClassName="bg-white shadow-sm ring-1 ring-slate-200/80 rounded-lg"
                  activeTextClassName="text-[#1D4ED8] font-semibold"
                  inactiveTextClassName="text-slate-600 hover:text-slate-900"
                  options={[
                    { value: "student", label: "Student" },
                    { value: "staff", label: "Staff" },
                  ]}
                />
              </div>

              {accountType === "student" ? (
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
              ) : (
                <div className="hidden md:block" aria-hidden="true" />
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="provision-full-name" className="font-label text-label-md text-on-surface">
                  Full Name <span className="text-status-danger">*</span>
                </label>
                <input
                  id="provision-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter full name"
                  className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>

              {accountType === "student" ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="provision-roll-number" className="font-label text-label-md text-on-surface">
                    Roll Number <span className="text-status-danger">*</span>
                  </label>
                  <input
                    id="provision-roll-number"
                    type="text"
                    required
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. 7"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="provision-staff-id" className="font-label text-label-md text-on-surface">
                    Staff ID{" "}
                    <span className="text-on-surface-muted font-normal">(Optional)</span>
                  </label>
                  <input
                    id="provision-staff-id"
                    type="text"
                    value={staffId}
                    onChange={(e) => setStaffId(e.target.value.toUpperCase())}
                    placeholder="Optional, e.g. EMP-042"
                    className="h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface placeholder:text-on-surface-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="provision-email" className="font-label text-label-md text-on-surface">
                  Email Address <span className="text-status-danger">*</span>
                </label>
                <input
                  id="provision-email"
                  type="email"
                  required
                  autoComplete="email"
                  aria-invalid={Boolean(emailError)}
                  aria-describedby={emailError ? "provision-email-error" : undefined}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (emailError) setEmailError(null);
                  }}
                  placeholder="user@campus.edu"
                  className={`h-11 px-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:ring-1 ${
                    emailError
                      ? "border-status-danger focus:border-status-danger focus:ring-status-danger"
                      : "focus:border-primary focus:ring-primary"
                  }`}
                />
                {emailError && (
                  <p
                    id="provision-email-error"
                    role="alert"
                    className="font-body text-[12px] text-status-danger"
                  >
                    {emailError}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="provision-phone" className="font-label text-label-md text-on-surface">
                  Phone Number <span className="text-status-danger">*</span>
                </label>
                <input
                  id="provision-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? "provision-phone-error" : undefined}
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    if (phoneError) setPhoneError(null);
                  }}
                  placeholder="+91 98470 00000"
                  className={`h-11 px-3 rounded glass-input font-mono text-mono-sm text-on-surface tabular-nums focus:outline-none focus:ring-1 ${
                    phoneError
                      ? "border-status-danger focus:border-status-danger focus:ring-status-danger"
                      : "focus:border-primary focus:ring-primary"
                  }`}
                />
                {phoneError && (
                  <p
                    id="provision-phone-error"
                    role="alert"
                    className="font-body text-[12px] text-status-danger"
                  >
                    {phoneError}
                  </p>
                )}
              </div>
            </div>

            {accountType === "student" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="provision-department"
                    className="font-label text-label-md text-on-surface inline-flex items-center gap-1"
                  >
                    <span>Department</span>
                    <span className="text-status-danger">*</span>
                    {isDepartmentLocked && (
                      <Lock
                        className="w-3.5 h-3.5 text-on-surface-muted"
                        aria-label="Locked to your department"
                      />
                    )}
                  </label>
                  <select
                    id="provision-department"
                    required
                    disabled={isDepartmentLocked}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface disabled:opacity-75 disabled:cursor-not-allowed focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  >
                    {scopedDepartments.map((dept) => (
                      <option key={dept.slug} value={dept.name}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                  {isDepartmentLocked && (
                    <span className="font-body text-[12px] text-on-surface-muted">
                      Locked to your department.
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="provision-year"
                    className="font-label text-label-md text-on-surface"
                  >
                    Year of Study <span className="text-status-danger">*</span>
                  </label>
                  <select
                    id="provision-year"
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
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="provision-designation"
                    className="font-label text-label-md text-on-surface"
                  >
                    Designation <span className="text-status-danger">*</span>
                  </label>
                  <select
                    id="provision-designation"
                    required
                    value={designation}
                    onChange={(e) =>
                      setDesignation(e.target.value as StaffDesignation)
                    }
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  >
                    {allowedStaffDesignations.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="provision-staff-department"
                    className="font-label text-label-md text-on-surface inline-flex items-center gap-1"
                  >
                    <span>Department</span>
                    {designation !== "principal" && (
                      <span className="text-status-danger">*</span>
                    )}
                    {isDepartmentLocked && (
                      <Lock
                        className="w-3.5 h-3.5 text-on-surface-muted"
                        aria-label="Locked to your department"
                      />
                    )}
                  </label>
                  <select
                    id="provision-staff-department"
                    required={designation !== "principal"}
                    disabled={isDepartmentLocked}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface disabled:opacity-75 disabled:cursor-not-allowed focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  >
                    {designation === "principal" && !isDepartmentScoped && (
                      <option value="">All Departments (Optional)</option>
                    )}
                    {scopedDepartments.map((dept) => (
                      <option key={dept.slug} value={dept.name}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                  {isDepartmentLocked && (
                    <span className="font-body text-[12px] text-on-surface-muted">
                      Locked to your department.
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="provision-password" className="font-label text-label-md text-on-surface">
                  Password{" "}
                  <span className="text-on-surface-muted font-normal">
                    (Optional — leave blank to auto-generate)
                  </span>
                </label>
                <input
                  id="provision-password"
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters, or blank for temp password"
                  className="h-11 px-3 rounded glass-input font-body text-body-md text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="flex md:justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-lg transition-colors"
                >
                  {submitting ? "Creating account..." : "Create Account"}
                </button>
              </div>
            </div>
          </form>
        </section>
      ) : (
        <div className="flex flex-col gap-6 w-full">
          {/* Example format table + download */}
          <section className="glass-panel rounded-md overflow-hidden">
            <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-headline text-headline-sm text-on-surface">
                  Expected CSV Format
                </h2>
                <p className="font-body text-body-sm text-on-surface-muted">
                  Leave <code>password</code> blank to auto-generate a secure temporary password.
                  Student rows require <code>program</code> (UG/PG), <code>year</code>, and{" "}
                  <code>roll_number</code>; staff rows require <code>designation</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded glass-input font-label text-label-sm text-primary hover:border-primary transition-colors shrink-0"
              >
                <Download className="w-4 h-4" aria-hidden="true" />
                <span>Download Sample CSV</span>
              </button>
            </div>

            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[920px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/50 font-mono text-[11px] text-on-surface-secondary">
                    {CSV_SAMPLE_HEADERS.map((col) => (
                      <th key={col} className="py-2.5 px-3 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-[12px] text-on-surface-secondary">
                  {sampleRows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={`py-2 px-3 whitespace-nowrap ${
                            cIdx === 1 || cIdx >= 8 ? "font-mono text-[11px]" : ""
                          }`}
                        >
                          {cell || <span className="text-on-surface-muted italic">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Upload form */}
          <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-headline text-headline-sm text-on-surface">
                Upload CSV File
              </h2>
              <p className="font-body text-body-sm text-on-surface-muted">
                Invalid rows are skipped and reported without stopping valid rows.
              </p>
            </div>

            {bulkError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
              >
                <span className="min-w-0">{bulkError}</span>
                <button
                  type="button"
                  aria-label="Dismiss bulk import error"
                  onClick={() => setBulkError(null)}
                  className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <form
              onSubmit={handleBulkSubmit}
              className="flex flex-col sm:flex-row sm:items-center gap-3"
            >
              <input
                ref={csvInputRef}
                id="bulk-csv-input"
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={handleCsvFileChange}
              />
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="flex-1 min-h-[48px] px-4 py-2.5 rounded border border-dashed border-border-strong bg-surface/60 hover:border-primary hover:bg-primary-container/20 flex items-center justify-between gap-3 text-left transition-colors"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <FileSpreadsheet
                    className="w-5 h-5 text-primary shrink-0"
                    aria-hidden="true"
                  />
                  <span className="font-body text-body-sm text-on-surface truncate">
                    {csvFile ? csvFile.name : "Choose a .csv file (UTF-8, max 2 MB, 1,000 rows)"}
                  </span>
                </span>
                <span className="font-label text-label-sm text-primary shrink-0">
                  Browse
                </span>
              </button>

              <button
                type="submit"
                disabled={
                  importing ||
                  !csvFile ||
                  !csvPreview ||
                  Boolean(csvPreview.error) ||
                  csvPreview.validCount === 0
                }
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-2.5 rounded bg-primary text-on-primary hover:bg-primary-hover disabled:opacity-60 font-label text-label-md transition-colors shrink-0"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>{importing ? "Importing..." : "Import Accounts"}</span>
              </button>
            </form>
          </section>

          {/* Pre-upload CSV preview & email/phone validation */}
          {csvFile && csvPreview && !csvPreview.error && !bulkResult && (
            <section className="glass-panel rounded-md overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    CSV Preview &amp; Validation
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 font-label text-label-sm tabular-nums">
                    <span className="px-2.5 py-0.5 rounded-full bg-surface-subtle text-on-surface-secondary">
                      Total: {csvPreview.totalRows}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-status-live-bg text-status-live">
                      Valid: {csvPreview.validCount}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-status-danger-bg text-status-danger">
                      Invalid: {csvPreview.invalidCount}
                    </span>
                  </div>
                </div>
                {csvPreview.invalidCount > 0 && (
                  <SlidingTabs
                    ariaLabel="Filter preview rows"
                    value={previewFilter}
                    onChange={setPreviewFilter}
                    buttonClassName="px-3 py-1.5 min-h-[34px] font-label text-label-sm"
                    options={[
                      { value: "all", label: `All (${csvPreview.totalRows})` },
                      { value: "invalid", label: `Invalid (${csvPreview.invalidCount})` },
                      { value: "valid", label: `Valid (${csvPreview.validCount})` },
                    ]}
                  />
                )}
              </div>

              {csvPreview.invalidCount > 0 && (
                <div
                  role="alert"
                  className="mx-5 mt-4 px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
                >
                  {csvPreview.validCount === 0
                    ? "All rows contain invalid email or phone values. Fix the CSV before importing."
                    : `${csvPreview.invalidCount} row(s) have invalid email or phone values and are flagged below. Invalid rows will be skipped during import.`}
                </div>
              )}

              <div className="overflow-x-auto [scrollbar-gutter:stable] mt-2">
                <table className="w-full min-w-[760px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-4 w-16">Row</th>
                      <th className="py-2.5 px-4">User</th>
                      <th className="py-2.5 px-4">Phone</th>
                      <th className="py-2.5 px-4 w-28">Role</th>
                      <th className="py-2.5 px-4 w-28">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-footer font-body text-body-sm">
                    {filteredPreviewRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-6 px-4 text-center text-on-surface-muted"
                        >
                          No rows match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredPreviewRows.map((row) => (
                        <tr
                          key={`preview-${row.rowNumber}`}
                          className={!row.isValid ? "bg-status-danger-bg/30" : undefined}
                        >
                          <td className="py-2.5 px-4 font-mono text-mono-sm text-on-surface-muted tabular-nums">
                            #{row.rowNumber}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-on-surface truncate">
                              {row.fullName || "—"}
                            </div>
                            <div
                              className={`font-mono text-[11px] truncate ${
                                row.emailError ? "text-status-danger" : "text-on-surface-muted"
                              }`}
                            >
                              {row.email || "—"}
                            </div>
                            {row.emailError && (
                              <div className="font-body text-[11px] text-status-danger mt-0.5">
                                {row.emailError}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <div
                              className={`font-mono text-[11px] tabular-nums ${
                                row.phoneError ? "text-status-danger" : "text-on-surface-secondary"
                              }`}
                            >
                              {row.phone || "—"}
                            </div>
                            {row.phoneError && (
                              <div className="font-body text-[11px] text-status-danger mt-0.5">
                                {row.phoneError}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 capitalize text-on-surface-secondary">
                            {row.role || "—"}
                          </td>
                          <td className="py-2.5 px-4">
                            {row.isValid ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                <span>Valid</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-danger-bg text-status-danger font-label text-label-sm">
                                <AlertCircle className="w-3 h-3" aria-hidden="true" />
                                <span>Invalid</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Per-row import summary report */}
          {bulkResult && (
            <section className="glass-panel rounded-md overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-headline text-headline-sm text-on-surface">
                    Import Summary Report
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 font-label text-label-sm tabular-nums">
                    <span className="px-2.5 py-0.5 rounded-full bg-surface-subtle text-on-surface-secondary">
                      Total: {bulkResult.total_rows}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-status-live-bg text-status-live">
                      Created: {bulkResult.created_count}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-status-danger-bg text-status-danger">
                      Failed: {bulkResult.failed_count}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SlidingTabs
                    ariaLabel="Filter import results"
                    value={resultFilter}
                    onChange={setResultFilter}
                    buttonClassName="px-3 py-1.5 min-h-[34px] font-label text-label-sm"
                    options={[
                      { value: "all", label: `All (${bulkResult.total_rows})` },
                      { value: "created", label: `Created (${bulkResult.created_count})` },
                      { value: "failed", label: `Failed (${bulkResult.failed_count})` },
                    ]}
                  />
                  <button
                    type="button"
                    onClick={handleDownloadReportCsv}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download Report</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto [scrollbar-gutter:stable]">
                <table className="w-full min-w-[760px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-4 w-16">Row</th>
                      <th className="py-2.5 px-4">User</th>
                      <th className="py-2.5 px-4 w-28">Role</th>
                      <th className="py-2.5 px-4 w-36">Department</th>
                      <th className="py-2.5 px-4 w-24">Status</th>
                      <th className="py-2.5 px-4">Reason / Temp Password</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-footer font-body text-body-sm">
                    {filteredBulkRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-6 px-4 text-center text-on-surface-muted"
                        >
                          No rows match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredBulkRows.map((row) => (
                        <tr key={`${row.row_number}-${row.email}`}>
                          <td className="py-2.5 px-4 font-mono text-mono-sm text-on-surface-muted tabular-nums">
                            #{row.row_number}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-on-surface truncate">
                              {row.full_name || "—"}
                            </div>
                            <div className="font-mono text-[11px] text-on-surface-muted truncate">
                              {row.email || "—"}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 capitalize text-on-surface-secondary">
                            {row.role || "—"}
                          </td>
                          <td className="py-2.5 px-4 text-on-surface-secondary truncate">
                            {row.department || "—"}
                          </td>
                          <td className="py-2.5 px-4">
                            {row.status === "created" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                <span>Created</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-danger-bg text-status-danger font-label text-label-sm">
                                <AlertCircle className="w-3 h-3" aria-hidden="true" />
                                <span>Failed</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={
                                  row.status === "failed"
                                    ? "text-status-danger"
                                    : "text-on-surface-secondary"
                                }
                              >
                                {row.reason}
                              </span>
                              {row.generated_password && (
                                <code className="px-1.5 py-0.5 rounded bg-surface-subtle border border-border-subtle font-mono text-[11px] text-on-surface select-all">
                                  {row.generated_password}
                                </code>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
