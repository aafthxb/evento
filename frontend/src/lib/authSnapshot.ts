import type { ProgramLevel } from "@/config/brand";
import type { Profile } from "@/lib/api";

export const AUTH_SNAPSHOT_KEY = "evento_auth_snapshot";

/**
 * Lightweight, strictly non-sensitive display metadata cached in localStorage
 * to avoid a "Sign In" flash while Django verifies `/api/auth/me` on refresh.
 * Never store tokens, secrets, IDs, phone, roll numbers, roles, or permissions.
 */
export interface AuthSessionSnapshot {
  hasSession: true;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  programLevel: ProgramLevel | null;
  year: number | null;
  academicLabel: string;
}

export function toAuthSnapshot(profile: Profile): AuthSessionSnapshot {
  return {
    hasSession: true,
    displayName: profile.full_name || "",
    email: profile.email || "",
    avatarUrl: profile.avatar_url ?? null,
    programLevel:
      profile.program_level === "UG" || profile.program_level === "PG"
        ? profile.program_level
        : null,
    year:
      typeof profile.year_of_study === "number" && Number.isFinite(profile.year_of_study)
        ? profile.year_of_study
        : null,
    academicLabel: profile.academic_label || "",
  };
}

export function readAuthSnapshot(): AuthSessionSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      window.localStorage.removeItem(AUTH_SNAPSHOT_KEY);
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const validProgram =
      obj.programLevel === null ||
      obj.programLevel === "UG" ||
      obj.programLevel === "PG";
    const validYear =
      obj.year === null ||
      (typeof obj.year === "number" && Number.isFinite(obj.year));
    const validAvatar =
      obj.avatarUrl === null || typeof obj.avatarUrl === "string";

    if (
      obj.hasSession !== true ||
      typeof obj.displayName !== "string" ||
      typeof obj.email !== "string" ||
      !validAvatar ||
      !validProgram ||
      !validYear ||
      typeof obj.academicLabel !== "string"
    ) {
      window.localStorage.removeItem(AUTH_SNAPSHOT_KEY);
      return null;
    }

    return {
      hasSession: true,
      displayName: obj.displayName,
      email: obj.email,
      avatarUrl: obj.avatarUrl as string | null,
      programLevel: obj.programLevel as ProgramLevel | null,
      year: obj.year as number | null,
      academicLabel: obj.academicLabel,
    };
  } catch {
    try {
      window.localStorage.removeItem(AUTH_SNAPSHOT_KEY);
    } catch {
      // ignore storage errors
    }
    return null;
  }
}

export function writeAuthSnapshot(profile: Profile): AuthSessionSnapshot {
  const snapshot = toAuthSnapshot(profile);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(AUTH_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch {
      // Retry without avatarUrl if a data-URI avatar exceeds localStorage quota.
      try {
        window.localStorage.setItem(
          AUTH_SNAPSHOT_KEY,
          JSON.stringify({ ...snapshot, avatarUrl: null })
        );
      } catch {
        // ignore quota / private-mode storage errors
      }
    }
  }
  return snapshot;
}

export function clearAuthSnapshot(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(AUTH_SNAPSHOT_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Build a strictly unprivileged display-only Profile shell from a cached snapshot.
 * All RBAC flags, roles, permissions, and IDs remain empty until `/api/auth/me` resolves.
 */
export function snapshotToDisplayProfile(snapshot: AuthSessionSnapshot): Profile {
  return {
    id: "",
    full_name: snapshot.displayName,
    email: snapshot.email,
    phone: "",
    avatar_url: snapshot.avatarUrl,
    account_type: "student",
    designation: null,
    staff_id: null,
    program_level: snapshot.programLevel,
    department_id: null,
    department_name: "",
    year_of_study: snapshot.year,
    register_no: null,
    base_role: "",
    is_superuser: false,
    can_manage_roles: false,
    can_manage_roles_globally: false,
    manageable_role_community_ids: [],
    can_create_accounts: false,
    creatable_account_roles: [],
    account_creation_department_ids: [],
    max_role_rank: 0,
    academic_label: snapshot.academicLabel,
    roles: [],
    permissions: [],
    linked_collaborations_count: 0,
    created_at: "",
  };
}
