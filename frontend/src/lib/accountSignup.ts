/**
 * Pure validation & payload helpers for Student vs. Staff signup and profile updates.
 * Zero DOM/Next imports so this module can be unit-tested directly with Node.
 */

export type AccountTypeValue = "student" | "staff";
export type StaffDesignationValue = "teacher" | "hod" | "principal";
export type ProgramLevelValue = "UG" | "PG";

export const ALLOWED_STAFF_DESIGNATIONS: readonly StaffDesignationValue[] = [
  "teacher",
  "hod",
  "principal",
] as const;

export const FORBIDDEN_SIGNUP_ROLES: readonly string[] = [
  "admin",
  "super_admin",
] as const;

export interface AccountFormFields {
  accountType: string;
  fullName: string;
  email?: string;
  phone: string;
  password?: string;
  avatarUrl?: string | null;
  programLevel?: ProgramLevelValue | null;
  departmentId?: string | null;
  department?: string | null;
  yearOfStudy?: number | null;
  rollNumber?: string | null;
  designation?: string | null;
  staffId?: string | null;
}

export function isForbiddenRoleValue(value: string | null | undefined): boolean {
  if (!value) return false;
  const norm = value.trim().toLowerCase();
  return (
    norm === "admin" ||
    norm === "super_admin" ||
    norm === "superadmin" ||
    norm === "administrator"
  );
}

export function isValidStaffDesignation(
  value: string | null | undefined
): value is StaffDesignationValue {
  if (!value) return false;
  const norm = value.trim().toLowerCase();
  return (ALLOWED_STAFF_DESIGNATIONS as readonly string[]).includes(norm);
}

export function validateAccountFields(
  fields: AccountFormFields,
  options: { requireEmail?: boolean; requirePassword?: boolean } = {}
): string | null {
  const normType = (fields.accountType || "").trim().toLowerCase();
  const normDesignation = (fields.designation || "").trim().toLowerCase();

  if (isForbiddenRoleValue(normType) || isForbiddenRoleValue(normDesignation)) {
    return "Self-registration as Admin or Super Admin is not allowed.";
  }

  if (normType !== "student" && normType !== "staff") {
    return "Account type must be either Student or Staff.";
  }

  if (!fields.fullName.trim()) {
    return "Full Name is required.";
  }
  if (options.requireEmail && !fields.email?.trim()) {
    return "Email Address is required.";
  }
  if (!fields.phone.trim()) {
    return "Phone Number is required.";
  }
  if (options.requirePassword && (!fields.password || fields.password.length < 8)) {
    return "Password must be at least 8 characters long.";
  }

  if (normType === "staff") {
    if (!normDesignation) {
      return "Designation is required for staff accounts.";
    }
    if (!isValidStaffDesignation(normDesignation)) {
      return "Designation must be Teacher / Faculty, HOD, or Principal.";
    }
    if (
      (normDesignation === "teacher" || normDesignation === "hod") &&
      !fields.departmentId &&
      !fields.department?.trim()
    ) {
      return "Department is required for Faculty and HOD accounts.";
    }
    return null;
  }

  // Student account
  if (!fields.programLevel || (fields.programLevel !== "UG" && fields.programLevel !== "PG")) {
    return "Program Level (UG or PG) is required for student accounts.";
  }
  if (!fields.departmentId && !fields.department?.trim()) {
    return "Department is required for student accounts.";
  }
  const year = fields.yearOfStudy;
  if (year == null || !Number.isInteger(year) || year < 1) {
    return "Year of Study is required for student accounts.";
  }
  if (fields.programLevel === "PG" && year > 2) {
    return "PG students must select 1st Year or 2nd Year.";
  }
  if (fields.programLevel === "UG" && year > 4) {
    return "UG students must select 1st through 4th Year.";
  }
  if (!fields.rollNumber?.trim()) {
    return "Roll Number is required for student accounts.";
  }
  return null;
}

export function buildSignupPayload(fields: AccountFormFields) {
  const normType: AccountTypeValue =
    (fields.accountType || "").trim().toLowerCase() === "staff" ? "staff" : "student";
  const base = {
    full_name: fields.fullName.trim(),
    email: (fields.email || "").trim(),
    phone: fields.phone.trim(),
    password: fields.password || "",
    ...(fields.avatarUrl ? { avatar_url: fields.avatarUrl } : {}),
    account_type: normType,
    department_id: fields.departmentId || null,
    department: fields.department?.trim() || null,
  };

  if (normType === "staff") {
    return {
      ...base,
      designation: (fields.designation || "").trim().toLowerCase() as StaffDesignationValue,
      staff_id: fields.staffId?.trim() ? fields.staffId.trim().toUpperCase() : null,
      program_level: null,
      year_of_study: null,
      roll_number: null,
    };
  }

  return {
    ...base,
    designation: null,
    staff_id: null,
    program_level: fields.programLevel ?? "UG",
    year_of_study: fields.yearOfStudy ?? 1,
    roll_number: fields.rollNumber?.trim() ? fields.rollNumber.trim().toUpperCase() : null,
  };
}

export function buildProfileUpdatePayload(
  fields: AccountFormFields,
  currentAvatarUrl?: string | null
) {
  const normType: AccountTypeValue =
    (fields.accountType || "").trim().toLowerCase() === "staff" ? "staff" : "student";
  const base = {
    full_name: fields.fullName.trim(),
    phone: fields.phone.trim(),
    ...(fields.avatarUrl && fields.avatarUrl !== currentAvatarUrl
      ? { avatar_url: fields.avatarUrl }
      : {}),
    account_type: normType,
    department_id: fields.departmentId || null,
    department: fields.department?.trim() || null,
  };

  if (normType === "staff") {
    return {
      ...base,
      designation: (fields.designation || "").trim().toLowerCase() as StaffDesignationValue,
      staff_id: fields.staffId?.trim() ? fields.staffId.trim().toUpperCase() : null,
      program_level: null,
      year_of_study: null,
      roll_number: null,
    };
  }

  return {
    ...base,
    designation: null,
    staff_id: null,
    program_level: fields.programLevel ?? "UG",
    year_of_study: fields.yearOfStudy ?? 1,
    roll_number: fields.rollNumber?.trim() ? fields.rollNumber.trim().toUpperCase() : null,
  };
}

/**
 * Returns a trimmed roll number, or "" when empty/missing so tickets, certificates,
 * and OD previews/exports auto-hide empty roll numbers instead of rendering placeholders.
 */
export function formatOptionalRollNumber(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "(no roll number)" || lower === "no roll number" || lower === "n/a") {
    return "";
  }
  return trimmed;
}

export function buildAccountCreatePayload(fields: AccountFormFields) {
  const normType: AccountTypeValue =
    (fields.accountType || "").trim().toLowerCase() === "staff" ? "staff" : "student";
  const trimmedPassword = fields.password?.trim() ? fields.password : null;
  const base = {
    full_name: fields.fullName.trim(),
    email: (fields.email || "").trim().toLowerCase(),
    phone: fields.phone.trim(),
    ...(trimmedPassword ? { password: trimmedPassword } : { password: null }),
    ...(fields.avatarUrl ? { avatar_url: fields.avatarUrl } : {}),
    account_type: normType,
    department_id: fields.departmentId || null,
    department: fields.department?.trim() || null,
  };

  if (normType === "staff") {
    return {
      ...base,
      designation: (fields.designation || "").trim().toLowerCase() as StaffDesignationValue,
      staff_id: fields.staffId?.trim() ? fields.staffId.trim().toUpperCase() : null,
      program_level: null,
      year_of_study: null,
      roll_number: null,
    };
  }

  return {
    ...base,
    designation: null,
    staff_id: null,
    program_level: fields.programLevel ?? "UG",
    year_of_study: fields.yearOfStudy ?? 1,
    roll_number: fields.rollNumber?.trim() ? fields.rollNumber.trim().toUpperCase() : null,
  };
}

export const CSV_SAMPLE_HEADERS: readonly string[] = [
  "full_name",
  "email",
  "phone",
  "account_type",
  "designation",
  "department",
  "program",
  "year",
  "roll_number",
  "staff_id",
  "password",
] as const;

export function buildSampleAccountsRows(options: {
  allowedRoles?: readonly string[];
  lockedDepartmentName?: string | null;
} = {}): string[][] {
  const allowed = new Set(
    options.allowedRoles && options.allowedRoles.length > 0
      ? options.allowedRoles
      : ["student", "teacher"]
  );
  const dept = options.lockedDepartmentName?.trim() || "BCA";
  const secondaryDept = options.lockedDepartmentName?.trim() || "Commerce";

  const rows: string[][] = [
    [
      "Ananya Nair",
      "ananya.nair@campus.edu",
      "+919847000101",
      "student",
      "",
      dept,
      "UG",
      "2",
      "7",
      "",
      "",
    ],
  ];

  if (allowed.has("teacher")) {
    rows.push([
      "Prof. Rahul Menon",
      "rahul.menon@campus.edu",
      "+919847000102",
      "staff",
      "teacher",
      dept,
      "",
      "",
      "",
      "EMP-102",
      "TempPass@123",
    ]);
  }

  if (allowed.has("hod")) {
    rows.push([
      "Dr. Meera Thomas",
      "meera.thomas@campus.edu",
      "+919847000103",
      "staff",
      "hod",
      secondaryDept,
      "",
      "",
      "",
      "HOD-201",
      "",
    ]);
  }

  if (allowed.has("principal")) {
    rows.push([
      "Dr. Arvind Kumar",
      "arvind.kumar@campus.edu",
      "+919847000104",
      "staff",
      "principal",
      "",
      "",
      "",
      "",
      "PRN-001",
      "",
    ]);
  }

  return rows;
}

export function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatCsvString(
  headers: readonly string[],
  rows: readonly (readonly string[])[]
): string {
  const lines = [headers.map((h) => escapeCsvCell(String(h))).join(",")];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvCell(String(cell ?? ""))).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
