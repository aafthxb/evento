/**
 * Typed Django Ninja API client with automatic single-flight JWT refresh.
 */
import type {
  AccountType,
  ProgramLevel,
  StaffDesignation,
} from "@/config/brand";
import { clearAuthSnapshot } from "@/lib/authSnapshot";
import {
  ACCESS_TOKEN_KEY,
  AUTH_CLEARED_EVENT,
  clearMemoryCache,
  invalidateMemoryCache,
  swrFetch,
} from "@/lib/memoryCache";
import { validateImageFile } from "@/lib/uploadPolicy";

export { ACCESS_TOKEN_KEY, AUTH_CLEARED_EVENT };

const DEFAULT_API_BASE_URL =
  process.env.NODE_ENV === "production"
    ? "https://evento-qpyi.onrender.com/api"
    : "http://127.0.0.1:8000/api";

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || DEFAULT_API_BASE_URL
).replace(/\/+$/, "");

const REFRESH_TOKEN_KEY = "evento_refresh_token";

export interface SwrOptions {
  force?: boolean;
  freshMs?: number;
}

export const CACHE_KEYS = {
  publicEvents: (suffix = "") => `/events/${suffix}`,
  communities: (suffix = "") => `/communities/${suffix}`,
  myTickets: (eventId?: string) =>
    `/registrations/me${eventId ? `?event_id=${encodeURIComponent(eventId)}` : ""}`,
  myCertificates: () => "/certificates/me",
  managedEvents: (status?: string, approvableOnly?: boolean) => {
    const query = new URLSearchParams();
    if (status) query.set("status", status);
    if (approvableOnly) query.set("approvable_only", "true");
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return `/events/managed${suffix}`;
  },
  eligibleCommunities: () => "/events/eligible-communities",
  notifications: () => "/notifications",
};

export interface UserRoleInfo {
  id: string;
  role_id: string;
  role_slug: string;
  role_name: string;
  role_rank?: number;
  scope_type: string;
  scope_id: string | null;
}

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  avatar_url: string | null;
  account_type: AccountType;
  designation: StaffDesignation | null;
  staff_id: string | null;
  program_level: ProgramLevel | null;
  department_id: string | null;
  department_name: string;
  year_of_study: number | null;
  roll_number: string | null;
  base_role: string;
  is_superuser?: boolean;
  can_manage_roles?: boolean;
  can_manage_roles_globally?: boolean;
  manageable_role_community_ids?: string[];
  can_create_accounts?: boolean;
  creatable_account_roles?: string[];
  account_creation_department_ids?: string[];
  max_role_rank?: number;
  academic_label: string;
  roles: UserRoleInfo[];
  permissions: string[];
  linked_collaborations_count: number;
  created_at: string;
}

export interface AuthTokenResponse {
  access: string;
  refresh: string;
  user: Profile;
}

export interface AccountCreatePayload {
  full_name: string;
  email: string;
  phone: string;
  password?: string | null;
  avatar_url?: string | null;
  account_type: AccountType;
  designation?: StaffDesignation | null;
  staff_id?: string | null;
  program_level?: ProgramLevel | null;
  department_id?: string | null;
  department?: string | null;
  year_of_study?: number | null;
  roll_number?: string | null;
  role_id?: string | null;
  role_scope_id?: string | null;
}

export interface AccountCreateResponse {
  user: Profile;
  generated_password: string | null;
}

export interface BulkImportRowResult {
  row_number: number;
  email: string;
  full_name: string;
  role: string;
  department: string;
  status: "created" | "failed";
  reason: string;
  generated_password: string | null;
}

export interface BulkImportResponse {
  total_rows: number;
  created_count: number;
  failed_count: number;
  results: BulkImportRowResult[];
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface ProfileUpdatePayload {
  full_name?: string;
  phone?: string;
  avatar_url?: string | null;
  account_type?: AccountType;
  designation?: StaffDesignation | null;
  staff_id?: string | null;
  program_level?: ProgramLevel | null;
  department_id?: string | null;
  department?: string | null;
  year_of_study?: number | null;
  roll_number?: string | null;
}

export interface AdminProfileUpdatePayload {
  full_name?: string;
  phone?: string;
  account_type?: AccountType;
  designation?: StaffDesignation | null;
  staff_id?: string | null;
  program_level?: ProgramLevel | null;
  department_id?: string | null;
  department?: string | null;
  year_of_study?: number | null;
  roll_number?: string | null;
}

export type CommunityKind = "department" | "club";

export interface Community {
  id: string;
  name: string;
  slug: string;
  kind: CommunityKind;
  description: string;
  logo_url: string | null;
  is_active: boolean;
  coordinator_id: string | null;
  coordinator_name: string | null;
  lead_user_ids: string[];
  created_at: string;
  updated_at: string;
}

export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setTokens(access: string, refresh?: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ACCESS_TOKEN_KEY, access);
  if (refresh) {
    window.localStorage.setItem(REFRESH_TOKEN_KEY, refresh);
  }
}

export function clearTokens(): void {
  clearMemoryCache();
  clearAuthSnapshot();
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
  import("@/lib/offline-qr")
    .then((mod) => mod.clearOfflineTickets())
    .catch(() => undefined);
  window.dispatchEvent(new Event(AUTH_CLEARED_EVENT));
}

let inFlightRefresh: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    const refresh = getRefreshToken();
    if (!refresh) return null;

    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh }),
      });
      if (!response.ok) {
        clearTokens();
        return null;
      }
      const data = (await response.json()) as { access: string };
      setTokens(data.access);
      return data.access;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const record = data as Record<string, unknown>;
  if (typeof record.detail === "string") return record.detail;
  if (Array.isArray(record.detail) && record.detail.length > 0) {
    const first = record.detail[0] as Record<string, unknown>;
    if (typeof first?.msg === "string") {
      return first.msg.replace(/^Value error,\s*/i, "");
    }
  }
  return fallback;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  auth?: boolean;
  retryOnUnauthorized?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, auth = false, retryOnUnauthorized = true, headers, ...rest } = options;

  const requestHeaders = new Headers(headers);
  if (body !== undefined && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  if (auth) {
    const token = getAccessToken();
    if (token) {
      requestHeaders.set("Authorization", `Bearer ${token}`);
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    cache:
      rest.cache ?? (auth || path.startsWith("/auth/") ? "no-store" : undefined),
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 && auth && retryOnUnauthorized) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      return apiRequest<T>(path, {
        ...options,
        retryOnUnauthorized: false,
      });
    }
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      extractErrorMessage(parsed, `Request failed (${response.status})`),
      response.status,
      parsed
    );
  }

  return parsed as T;
}

export const authApi = {
  async login(payload: LoginPayload): Promise<AuthTokenResponse> {
    const res = await apiRequest<AuthTokenResponse>("/auth/login", {
      method: "POST",
      body: payload,
    });
    clearMemoryCache();
    if (typeof window !== "undefined") {
      try {
        const mod = await import("@/lib/offline-qr");
        await mod.clearOfflineTickets();
      } catch {
        // ignore offline cache cleanup errors
      }
    }
    setTokens(res.access, res.refresh);
    return res;
  },

  async me(): Promise<Profile> {
    return apiRequest<Profile>("/auth/me", {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async updateMe(payload: ProfileUpdatePayload): Promise<Profile> {
    const updated = await apiRequest<Profile>("/auth/me", {
      method: "PATCH",
      body: payload,
      auth: true,
      cache: "no-store",
    });
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/certificates/me");
    return updated;
  },

  async uploadAvatar(file: File): Promise<Profile> {
    const check = validateImageFile(file, "avatar");
    if (!check.valid) {
      throw new ApiError(check.error, 400);
    }
    const formData = new FormData();
    formData.append("file", file);
    const updated = await uploadMultipart<Profile>("/auth/me/avatar", formData);
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/certificates/me");
    return updated;
  },

  async forgotPassword(email: string): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>("/auth/forgot-password", {
      method: "POST",
      body: { email },
    });
  },

  async resetPassword(payload: {
    uid: string;
    token: string;
    new_password: string;
  }): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>("/auth/reset-password", {
      method: "POST",
      body: payload,
    });
  },

  logout(): void {
    const token = getAccessToken();
    if (token && typeof window !== "undefined") {
      fetch(`${API_BASE_URL}/auth/logout`, {
        method: "POST",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined);
    }
    clearTokens();
    if (typeof window !== "undefined" && "caches" in window) {
      const cacheNames = [
        "evento-api-tickets",
        "passiffy-pages-offline",
        "pages",
        "pages-rsc",
        "pages-rsc-prefetch",
        "apis",
        "cross-origin",
        "others",
      ];
      for (const name of cacheNames) {
        window.caches.delete(name).catch(() => undefined);
      }
    }
  },
};

export const communitiesApi = {
  async list(
    params?: {
      kind?: CommunityKind;
      activeOnly?: boolean;
      search?: string;
    },
    swr?: SwrOptions
  ): Promise<Community[]> {
    const query = new URLSearchParams();
    if (params?.kind) query.set("kind", params.kind);
    if (params?.activeOnly !== undefined) {
      query.set("active_only", String(params.activeOnly));
    }
    if (params?.search) query.set("search", params.search);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return swrFetch(
      CACHE_KEYS.communities(suffix),
      () =>
        apiRequest<Community[]>(`/communities/${suffix}`, {
          method: "GET",
          cache: "no-store",
        }),
      swr
    );
  },

  async get(slugOrId: string): Promise<Community> {
    return apiRequest<Community>(`/communities/${encodeURIComponent(slugOrId)}`, {
      method: "GET",
      cache: "no-store",
    });
  },

  async create(payload: CommunityCreatePayload): Promise<Community> {
    const created = await apiRequest<Community>("/communities/", {
      method: "POST",
      body: payload,
      auth: true,
      cache: "no-store",
    });
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return created;
  },

  async update(id: string, payload: CommunityUpdatePayload): Promise<Community> {
    const updated = await apiRequest<Community>(`/communities/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: payload,
      auth: true,
      cache: "no-store",
    });
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return updated;
  },

  async delete(id: string): Promise<{ detail: string }> {
    const res = await apiRequest<{ detail: string }>(
      `/communities/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        auth: true,
        cache: "no-store",
      }
    );
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return res;
  },

  async assignLeadership(
    id: string,
    payload: CommunityLeadershipPayload
  ): Promise<Community> {
    const updated = await apiRequest<Community>(
      `/communities/${encodeURIComponent(id)}/leadership`,
      {
        method: "POST",
        body: payload,
        auth: true,
        cache: "no-store",
      }
    );
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return updated;
  },

  async listUsers(search?: string): Promise<UserDirectoryEntry[]> {
    const suffix = search ? `?search=${encodeURIComponent(search)}` : "";
    return apiRequest<UserDirectoryEntry[]>(`/communities/directory/users${suffix}`, {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },
};

export interface CommunityCreatePayload {
  name: string;
  slug?: string;
  kind: CommunityKind;
  description?: string;
  logo_url?: string | null;
  is_active?: boolean;
}

export interface CommunityUpdatePayload {
  name?: string;
  slug?: string;
  kind?: CommunityKind;
  description?: string;
  logo_url?: string | null;
  is_active?: boolean;
}

export interface CommunityLeadershipPayload {
  coordinator_id?: string | null;
  coordinator_email?: string | null;
  lead_user_ids?: string[];
  lead_emails?: string[];
}

export interface UserDirectoryEntry {
  id: string;
  full_name: string;
  email: string;
  base_role: string;
  department_name: string;
}

export interface Role {
  id: string;
  name: string;
  slug: string;
  rank: number;
  is_custom: boolean;
  permissions_json: Record<string, boolean>;
}

export interface RoleCreatePayload {
  name: string;
  slug?: string;
  rank?: number;
  permissions_json: Record<string, boolean>;
}

export interface RoleUpdatePayload {
  name?: string;
  slug?: string;
  rank?: number;
  permissions_json?: Record<string, boolean>;
}

export interface RoleAssignPayload {
  role_id: string;
  user_email?: string;
  user_id?: string;
  scope_type: "global" | "community";
  scope_id?: string | null;
}

export interface RoleAssignment {
  id: string | null;
  user_id: string;
  user_full_name: string;
  user_email: string;
  user_base_role?: string;
  user_account_type?: string;
  user_is_superuser?: boolean;
  user_department_id?: string | null;
  user_department_name?: string;
  user_avatar_url?: string | null;
  user_program_level?: string | null;
  user_year_of_study?: number | null;
  user_roll_number?: string | null;
  user_designation?: string | null;
  user_staff_id?: string | null;
  user_phone?: string;
  has_role: boolean;
  role_id: string | null;
  role_slug: string | null;
  role_name: string | null;
  role_rank: number | null;
  scope_type: string | null;
  scope_id: string | null;
  community_name: string | null;
}

export interface RoleAssignmentUpdatePayload {
  role_id: string;
  scope_type: "global" | "community";
  scope_id?: string | null;
}

export type RoleAssignmentBulkAction =
  | "add_role"
  | "change_role"
  | "unassign"
  | "delete_accounts";

export interface RoleAssignmentBulkPayload {
  action: RoleAssignmentBulkAction;
  assignment_ids?: string[];
  user_ids?: string[];
  role_id?: string | null;
  scope_type?: "global" | "community";
  scope_id?: string | null;
}

export interface RoleAssignmentBulkItemResult {
  id: string;
  label: string;
  status: "succeeded" | "skipped" | "failed";
  reason: string;
}

export interface RoleAssignmentBulkResponse {
  action: RoleAssignmentBulkAction;
  processed_count: number;
  succeeded_count: number;
  failed_count: number;
  detail: string;
  results: RoleAssignmentBulkItemResult[];
}

export const rolesApi = {
  async list(): Promise<Role[]> {
    return apiRequest<Role[]>("/roles/", {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async listPermissions(): Promise<string[]> {
    return apiRequest<string[]>("/roles/permissions", {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async create(payload: RoleCreatePayload): Promise<Role> {
    return apiRequest<Role>("/roles/", {
      method: "POST",
      body: payload,
      auth: true,
      cache: "no-store",
    });
  },

  async update(id: string, payload: RoleUpdatePayload): Promise<Role> {
    return apiRequest<Role>(`/roles/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: payload,
      auth: true,
      cache: "no-store",
    });
  },

  async delete(id: string): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>(`/roles/${encodeURIComponent(id)}`, {
      method: "DELETE",
      auth: true,
      cache: "no-store",
    });
  },

  async listAssignments(roleId?: string): Promise<RoleAssignment[]> {
    const suffix = roleId ? `?role_id=${encodeURIComponent(roleId)}` : "";
    return apiRequest<RoleAssignment[]>(`/roles/assignments${suffix}`, {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async assign(payload: RoleAssignPayload): Promise<RoleAssignment> {
    return apiRequest<RoleAssignment>("/roles/assignments", {
      method: "POST",
      body: payload,
      auth: true,
      cache: "no-store",
    });
  },

  async updateAssignment(
    assignmentId: string,
    payload: RoleAssignmentUpdatePayload
  ): Promise<RoleAssignment> {
    return apiRequest<RoleAssignment>(
      `/roles/assignments/${encodeURIComponent(assignmentId)}`,
      {
        method: "PATCH",
        body: payload,
        auth: true,
        cache: "no-store",
      }
    );
  },

  async bulkAction(
    payload: RoleAssignmentBulkPayload
  ): Promise<RoleAssignmentBulkResponse> {
    const res = await apiRequest<RoleAssignmentBulkResponse>(
      "/roles/assignments/bulk",
      {
        method: "POST",
        body: payload,
        auth: true,
        cache: "no-store",
      }
    );
    if (payload.action === "delete_accounts") {
      invalidateMemoryCache("/communities");
      invalidateMemoryCache("/events");
    }
    return res;
  },

  async revoke(assignmentId: string): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>(
      `/roles/assignments/${encodeURIComponent(assignmentId)}`,
      {
        method: "DELETE",
        auth: true,
        cache: "no-store",
      }
    );
  },
};

export type TimelineBucket = "ongoing" | "upcoming" | "past";
export type EventStatus =
  | "draft"
  | "pending_approval"
  | "published"
  | "completed"
  | "rejected";
export type EventMode = "in_person" | "online";
export type AttendanceMode = "single" | "dual";
export type CollaboratorRole = "editor" | "scanner" | "verifier" | "co_organizer";

export interface MediaLinkItem {
  label: string;
  url: string;
  type?: string;
}

export interface EventCreatorSummary {
  id: string;
  full_name: string;
  email: string;
  role: string;
}

export interface EventSummary {
  id: string;
  slug: string;
  title: string;
  logo_url: string | null;
  banner_url: string | null;
  event_mode: EventMode;
  venue: string;
  venue_details: string;
  start_at: string;
  end_at: string;
  timezone: string;
  reg_open_at: string | null;
  reg_close_at: string | null;
  is_registration_closed: boolean;
  community_id: string;
  community_name: string;
  community_slug: string;
  community_kind: CommunityKind;
  status: EventStatus;
  enable_waitlist: boolean;
  is_paid: boolean;
  has_multiple_tickets: boolean;
  registration_fee: string | number;
  max_seats: number | null;
  registered_count: number;
  timeline_bucket: TimelineBucket;
  can_approve?: boolean;
  created_by?: EventCreatorSummary | null;
  created_at?: string | null;
  updated_at?: string | null;
  submitted_at?: string | null;
}

export type EventStatusAction =
  | "submit"
  | "approve"
  | "reject"
  | "complete"
  | "publish"
  | "unpublish"
  | "withdraw"
  | "reopen";

export interface EventDetail extends EventSummary {
  description_rich_html: string;
  meeting_url: string | null;
  social_links_json: Record<string, string>;
  approver_id: string | null;
  approver_name: string | null;
  approved_by_id?: string | null;
  approved_by_name?: string | null;
  approval_notes: string;
  attendance_mode: AttendanceMode;
  media_links_json: MediaLinkItem[];
  ticket_template_url: string | null;
  ticket_config_json?: TemplateConfig | null;
  cert_template_url: string | null;
  created_by_id: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_publish_direct?: boolean;
  can_manage_collaborators: boolean;
  can_view_manage?: boolean;
  can_customize_templates?: boolean;
  can_scan?: boolean;
  can_verify?: boolean;
  can_manage_certificates?: boolean;
  can_generate_od?: boolean;
  can_create_report?: boolean;
  tickets?: EventTicket[];
}

export interface EventCreatePayload {
  title: string;
  slug?: string;
  community_id: string;
  description_rich_html?: string;
  logo_url?: string | null;
  banner_url?: string | null;
  event_mode?: EventMode;
  venue?: string;
  venue_details?: string;
  meeting_url?: string | null;
  start_at: string;
  end_at: string;
  timezone?: string;
  reg_open_at?: string | null;
  reg_close_at?: string | null;
  is_registration_closed?: boolean;
  social_links_json?: Record<string, string>;
  enable_waitlist?: boolean;
  is_paid?: boolean;
  has_multiple_tickets?: boolean;
  registration_fee?: number;
  attendance_mode?: AttendanceMode;
  media_links_json?: MediaLinkItem[];
  max_seats?: number | null;
  publish?: boolean;
}

export type EventUpdatePayload = Partial<Omit<EventCreatePayload, "publish">>;

export interface EventCollaborator {
  id: string;
  event_id: string;
  email: string;
  user_id: string | null;
  user_name: string | null;
  event_role: CollaboratorRole;
  is_pending: boolean;
  added_by_id: string | null;
  created_at: string;
}

export interface PastParticipant {
  registration_id: string;
  student_id: string;
  full_name: string;
  email: string;
  phone: string;
  program_level: string | null;
  department_name: string;
  year_of_study: number | null;
  roll_number: string | null;
  ticket_name: string | null;
  status: string;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  certificate_sent_at: string | null;
}

export async function serverApiFetch<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export const eventsApi = {
  async listPublic(
    params?: {
      timeline?: "all" | TimelineBucket;
      community?: string;
      freeOnly?: boolean;
      search?: string;
    },
    swr?: SwrOptions
  ): Promise<EventSummary[]> {
    const query = new URLSearchParams();
    if (params?.timeline) query.set("timeline", params.timeline);
    if (params?.community) query.set("community", params.community);
    if (params?.freeOnly) query.set("free_only", "true");
    if (params?.search) query.set("search", params.search);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return swrFetch(
      CACHE_KEYS.publicEvents(suffix),
      () => apiRequest<EventSummary[]>(`/events/${suffix}`, { method: "GET" }),
      swr
    );
  },

  async listManaged(
    status?: string,
    swr?: SwrOptions,
    options?: { approvableOnly?: boolean }
  ): Promise<EventSummary[]> {
    const key = CACHE_KEYS.managedEvents(status, options?.approvableOnly);
    return swrFetch(
      key,
      () =>
        apiRequest<EventSummary[]>(key, {
          method: "GET",
          auth: true,
        }),
      swr
    );
  },

  async listEligibleCommunities(swr?: SwrOptions): Promise<Community[]> {
    return swrFetch(
      CACHE_KEYS.eligibleCommunities(),
      () =>
        apiRequest<Community[]>("/events/eligible-communities", {
          method: "GET",
          auth: true,
        }),
      swr
    );
  },

  async getBySlug(slug: string, auth = false): Promise<EventDetail> {
    return apiRequest<EventDetail>(`/events/by-slug/${encodeURIComponent(slug)}`, {
      method: "GET",
      auth,
    });
  },

  async create(payload: EventCreatePayload): Promise<EventDetail> {
    const created = await apiRequest<EventDetail>("/events/", {
      method: "POST",
      body: payload,
      auth: true,
    });
    invalidateMemoryCache("/events");
    return created;
  },

  async update(eventId: string, payload: EventUpdatePayload): Promise<EventDetail> {
    const updated = await apiRequest<EventDetail>(`/events/${encodeURIComponent(eventId)}`, {
      method: "PATCH",
      body: payload,
      auth: true,
    });
    invalidateMemoryCache("/events");
    return updated;
  },

  async uploadMedia(
    eventId: string,
    kind: "banner" | "logo",
    file: File
  ): Promise<{ url: string; storage_backend: string }> {
    const check = validateImageFile(file, "general");
    if (!check.valid) {
      throw new ApiError(check.error, 400);
    }
    const formData = new FormData();
    formData.append("kind", kind);
    formData.append("file", file);
    const res = await uploadMultipart<{ url: string; storage_backend: string }>(
      `/events/${encodeURIComponent(eventId)}/media/upload`,
      formData
    );
    invalidateMemoryCache("/events");
    return res;
  },

  async transitionStatus(
    eventId: string,
    action: EventStatusAction,
    approvalNotes = ""
  ): Promise<EventDetail> {
    const updated = await apiRequest<EventDetail>(
      `/events/${encodeURIComponent(eventId)}/status`,
      {
        method: "POST",
        body: { action, approval_notes: approvalNotes },
        auth: true,
      }
    );
    invalidateMemoryCache("/events");
    return updated;
  },

  async delete(eventId: string): Promise<{ detail: string }> {
    const res = await apiRequest<{ detail: string }>(`/events/${encodeURIComponent(eventId)}`, {
      method: "DELETE",
      auth: true,
    });
    invalidateMemoryCache("/events");
    return res;
  },

  async listCollaborators(eventId: string): Promise<EventCollaborator[]> {
    return apiRequest<EventCollaborator[]>(
      `/events/${encodeURIComponent(eventId)}/collaborators`,
      { method: "GET", auth: true }
    );
  },

  async inviteCollaborator(
    eventId: string,
    email: string,
    eventRole: CollaboratorRole
  ): Promise<EventCollaborator> {
    return apiRequest<EventCollaborator>(
      `/events/${encodeURIComponent(eventId)}/collaborators`,
      {
        method: "POST",
        body: { email, event_role: eventRole },
        auth: true,
      }
    );
  },

  async removeCollaborator(
    eventId: string,
    collaboratorId: string
  ): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>(
      `/events/${encodeURIComponent(eventId)}/collaborators/${encodeURIComponent(collaboratorId)}`,
      { method: "DELETE", auth: true }
    );
  },

  async listParticipants(
    eventId: string,
    params?: {
      search?: string;
      programLevel?: "UG" | "PG";
      department?: string;
      yearOfStudy?: number;
      status?: string;
      ticketId?: string;
      verifiedOnly?: boolean;
    }
  ): Promise<PastParticipant[]> {
    const query = new URLSearchParams();
    if (params?.search) query.set("search", params.search);
    if (params?.programLevel) query.set("program_level", params.programLevel);
    if (params?.department) query.set("department", params.department);
    if (params?.yearOfStudy) query.set("year_of_study", String(params.yearOfStudy));
    if (params?.status) query.set("status", params.status);
    if (params?.ticketId) query.set("ticket_id", params.ticketId);
    if (params?.verifiedOnly) query.set("verified_only", "true");
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<PastParticipant[]>(
      `/events/${encodeURIComponent(eventId)}/participants${suffix}`,
      { method: "GET", auth: true }
    );
  },
};

// ---------------------------------------------------------------------------
// Phase 3: Ticketing, Multi-UPI Pool, Registrations, Verification & Templates
// ---------------------------------------------------------------------------

export interface EventTicket {
  id: string;
  event_id: string;
  name: string;
  description: string;
  price: string | number;
  capacity: number | null;
  is_paid: boolean;
  team_size: number;
  is_active: boolean;
  registered_count: number;
  seats_remaining: number | null;
}

export interface EventTicketInput {
  name: string;
  description?: string;
  price: number;
  capacity?: number | null;
  team_size?: number;
  is_active?: boolean;
}

export interface EventUpiAccount {
  id: string;
  event_id: string;
  label: string;
  upi_id: string;
  qr_image_url: string | null;
  daily_limit: number;
  today_count: number;
  is_active: boolean;
  last_assigned_at: string | null;
}

export interface EventUpiAccountInput {
  label: string;
  upi_id: string;
  daily_limit?: number;
  is_active?: boolean;
}

export interface UpiSubtotal {
  upi_account_id: string;
  label: string;
  upi_id: string;
  daily_limit: number;
  today_count: number;
  is_active: boolean;
  verified_count: number;
  verified_amount: string | number;
  pending_count: number;
  pending_amount: string | number;
}

export type RegistrationStatus =
  | "waitlisted"
  | "payment_pending"
  | "registered"
  | "rejected"
  | "partial"
  | "attended";

export interface StudentRegistration {
  id: string;
  event_id: string;
  event_slug: string;
  event_title: string;
  event_start_at: string;
  event_end_at: string;
  event_venue: string;
  event_mode: EventMode;
  community_name: string;
  attendance_mode: AttendanceMode;
  timeline_bucket: TimelineBucket;
  ticket_id: string | null;
  ticket_name: string | null;
  team_size: number;
  amount: string | number;
  student_id: string;
  student_name: string;
  student_email: string;
  student_phone: string;
  student_roll_number: string | null;
  student_department_name?: string;
  student_program_level?: ProgramLevel | null;
  student_year_of_study?: number | null;
  student_academic_label: string;
  assigned_upi_id: string | null;
  assigned_upi_label: string | null;
  assigned_upi_vpa: string | null;
  assigned_upi_today_count: number | null;
  assigned_upi_daily_limit: number | null;
  upi_deep_link: string | null;
  utr_number: string | null;
  payment_screenshot_url: string | null;
  payment_note: string;
  qr_token: string | null;
  ticket_template_url?: string | null;
  ticket_config_json?: TemplateConfig | null;
  status: RegistrationStatus;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  certificate_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentQueueResponse {
  upi_subtotals: UpiSubtotal[];
  verified_total: string | number;
  pending_total: string | number;
  waitlisted_count: number;
  payment_pending_count: number;
  verified_count: number;
  registrations: StudentRegistration[];
}

export interface TemplateFieldConfig {
  key: string;
  label: string;
  placeholder?: string;
  enabled: boolean;
  x: number;
  y: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  color: string;
  align: "left" | "center" | "right";
  qrSize?: number;
}

export interface TemplateConfig {
  preset: "collegiate" | "minimal" | "classic";
  width: number;
  height: number;
  background_color?: string;
  accent_color?: string;
  showPresetOverlay?: boolean;
  fields: TemplateFieldConfig[];
}

export interface EventTemplatesResponse {
  event_id: string;
  ticket_template_url: string | null;
  ticket_config_json: TemplateConfig;
  cert_template_url: string | null;
  cert_config_json: TemplateConfig;
}

export interface TemplatePreviewResponse {
  kind: "ticket" | "certificate";
  values: Record<string, string>;
  template_url: string | null;
  config: TemplateConfig;
  email_sent: boolean;
  email_detail: string;
}

async function uploadMultipart<T>(
  path: string,
  formData: FormData,
  retryOnUnauthorized = true
): Promise<T> {
  const token = getAccessToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    cache: "no-store",
    headers,
    body: formData,
  });

  if (response.status === 401 && retryOnUnauthorized) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      return uploadMultipart<T>(path, formData, false);
    }
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!response.ok) {
    throw new ApiError(
      extractErrorMessage(parsed, `Upload failed (${response.status})`),
      response.status,
      parsed
    );
  }
  return parsed as T;
}

export const ticketsApi = {
  async list(eventId: string, includeInactive = false): Promise<EventTicket[]> {
    const suffix = includeInactive ? "?include_inactive=true" : "";
    return apiRequest<EventTicket[]>(
      `/events/${encodeURIComponent(eventId)}/tickets${suffix}`,
      { method: "GET", auth: includeInactive }
    );
  },

  async create(eventId: string, payload: EventTicketInput): Promise<EventTicket> {
    return apiRequest<EventTicket>(`/events/${encodeURIComponent(eventId)}/tickets`, {
      method: "POST",
      body: payload,
      auth: true,
    });
  },

  async update(
    eventId: string,
    ticketId: string,
    payload: Partial<EventTicketInput>
  ): Promise<EventTicket> {
    return apiRequest<EventTicket>(
      `/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}`,
      { method: "PATCH", body: payload, auth: true }
    );
  },

  async remove(eventId: string, ticketId: string): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>(
      `/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(ticketId)}`,
      { method: "DELETE", auth: true }
    );
  },
};

export const upiPoolApi = {
  async list(eventId: string): Promise<EventUpiAccount[]> {
    return apiRequest<EventUpiAccount[]>(
      `/events/${encodeURIComponent(eventId)}/upi-accounts`,
      { method: "GET", auth: true }
    );
  },

  async create(eventId: string, payload: EventUpiAccountInput): Promise<EventUpiAccount> {
    return apiRequest<EventUpiAccount>(
      `/events/${encodeURIComponent(eventId)}/upi-accounts`,
      { method: "POST", body: payload, auth: true }
    );
  },

  async update(
    eventId: string,
    upiId: string,
    payload: Partial<EventUpiAccountInput>
  ): Promise<EventUpiAccount> {
    return apiRequest<EventUpiAccount>(
      `/events/${encodeURIComponent(eventId)}/upi-accounts/${encodeURIComponent(upiId)}`,
      { method: "PATCH", body: payload, auth: true }
    );
  },

  async remove(eventId: string, upiId: string): Promise<{ detail: string }> {
    return apiRequest<{ detail: string }>(
      `/events/${encodeURIComponent(eventId)}/upi-accounts/${encodeURIComponent(upiId)}`,
      { method: "DELETE", auth: true }
    );
  },
};

export interface GuestLookupResponse {
  found: boolean;
  already_registered: boolean;
  full_name: string;
  email: string;
  phone: string;
  department_name: string;
  program_level: ProgramLevel | null;
  year_of_study: number | null;
  academic_label: string;
}

export interface ManualGuestPayload {
  email: string;
  status: "registered" | "waitlisted" | "attended";
  full_name?: string;
  phone?: string;
  department?: string | null;
  program_level?: ProgramLevel | null;
  year_of_study?: number | null;
  ticket_id?: string | null;
}

export const registrationsApi = {
  async myTickets(eventId?: string, swr?: SwrOptions): Promise<StudentRegistration[]> {
    const suffix = eventId ? `?event_id=${encodeURIComponent(eventId)}` : "";
    return swrFetch(
      CACHE_KEYS.myTickets(eventId),
      () =>
        apiRequest<StudentRegistration[]>(`/registrations/me${suffix}`, {
          method: "GET",
          auth: true,
        }),
      swr
    );
  },

  async register(
    eventId: string,
    payload: { ticket_ids?: string[]; payment_note?: string; roll_number?: string }
  ): Promise<StudentRegistration[]> {
    const res = await apiRequest<StudentRegistration[]>(
      `/events/${encodeURIComponent(eventId)}/register`,
      { method: "POST", body: payload, auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async uploadScreenshot(
    eventId: string,
    file: File
  ): Promise<{ url: string; storage_backend: string }> {
    const check = validateImageFile(file, "general");
    if (!check.valid) {
      throw new ApiError(check.error, 400);
    }
    const formData = new FormData();
    formData.append("file", file);
    return uploadMultipart<{ url: string; storage_backend: string }>(
      `/events/${encodeURIComponent(eventId)}/payments/upload-screenshot`,
      formData
    );
  },

  async submitPayment(
    eventId: string,
    payload: {
      registration_ids: string[];
      utr_number: string;
      payment_screenshot_url?: string | null;
      payment_note?: string;
    }
  ): Promise<StudentRegistration[]> {
    const res = await apiRequest<StudentRegistration[]>(
      `/events/${encodeURIComponent(eventId)}/payments/submit`,
      { method: "POST", body: payload, auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async verificationQueue(
    eventId: string,
    params?: { ticketId?: string; status?: string; search?: string }
  ): Promise<PaymentQueueResponse> {
    const query = new URLSearchParams();
    if (params?.ticketId) query.set("ticket_id", params.ticketId);
    if (params?.status) query.set("status", params.status);
    if (params?.search) query.set("search", params.search);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<PaymentQueueResponse>(
      `/events/${encodeURIComponent(eventId)}/verification-queue${suffix}`,
      { method: "GET", auth: true }
    );
  },

  async review(
    eventId: string,
    registrationId: string,
    action: "approve_waitlist" | "reject_waitlist" | "verify_payment" | "reject_payment",
    note = ""
  ): Promise<StudentRegistration> {
    const res = await apiRequest<StudentRegistration>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(registrationId)}/review`,
      { method: "POST", body: { action, note }, auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async lookupGuestByEmail(
    eventId: string,
    email: string
  ): Promise<GuestLookupResponse> {
    const query = new URLSearchParams({ email: email.trim().toLowerCase() });
    return apiRequest<GuestLookupResponse>(
      `/events/${encodeURIComponent(eventId)}/guests/lookup?${query.toString()}`,
      { method: "GET", auth: true }
    );
  },

  async addManualGuest(
    eventId: string,
    payload: ManualGuestPayload
  ): Promise<StudentRegistration> {
    const res = await apiRequest<StudentRegistration>(
      `/events/${encodeURIComponent(eventId)}/registrations/manual`,
      { method: "POST", body: payload, auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async remove(
    eventId: string,
    registrationId: string
  ): Promise<{ detail: string }> {
    const res = await apiRequest<{ detail: string }>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(registrationId)}`,
      { method: "DELETE", auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },
};

export const templatesApi = {
  async get(eventId: string): Promise<EventTemplatesResponse> {
    return apiRequest<EventTemplatesResponse>(
      `/events/${encodeURIComponent(eventId)}/templates`,
      { method: "GET", auth: true }
    );
  },

  async update(
    eventId: string,
    payload: Partial<{
      ticket_template_url: string | null;
      ticket_config_json: TemplateConfig;
      cert_template_url: string | null;
      cert_config_json: TemplateConfig;
    }>
  ): Promise<EventTemplatesResponse> {
    const res = await apiRequest<EventTemplatesResponse>(
      `/events/${encodeURIComponent(eventId)}/templates`,
      { method: "PATCH", body: payload, auth: true }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async uploadBackground(
    eventId: string,
    kind: "ticket" | "certificate",
    file: File
  ): Promise<{ url: string; storage_backend: string }> {
    const check = validateImageFile(file, "general");
    if (!check.valid) {
      throw new ApiError(check.error, 400);
    }
    const formData = new FormData();
    formData.append("kind", kind);
    formData.append("file", file);
    const res = await uploadMultipart<{ url: string; storage_backend: string }>(
      `/events/${encodeURIComponent(eventId)}/templates/upload-background`,
      formData
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/events");
    return res;
  },

  async preview(
    eventId: string,
    payload: {
      kind: "ticket" | "certificate";
      student_id?: string | null;
      send_test_email?: boolean;
      test_email?: string | null;
    }
  ): Promise<TemplatePreviewResponse> {
    return apiRequest<TemplatePreviewResponse>(
      `/events/${encodeURIComponent(eventId)}/templates/preview`,
      { method: "POST", body: payload, auth: true }
    );
  },
};

// ---------------------------------------------------------------------------
// Phase 4 & 5: Attendance Scanner, Certificates, OD Letters & Reports
// ---------------------------------------------------------------------------

export async function apiDownloadBlob(
  path: string,
  retryOnUnauthorized = true
): Promise<Blob> {
  const headers = new Headers();
  const token = getAccessToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "GET",
    cache: "no-store",
    headers,
  });
  if (response.status === 401 && retryOnUnauthorized) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      return apiDownloadBlob(path, false);
    }
  }
  if (!response.ok) {
    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    throw new ApiError(
      extractErrorMessage(parsed, `Download failed (${response.status})`),
      response.status,
      parsed
    );
  }
  return response.blob();
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ScanSessionMode = "auto" | "morning" | "afternoon";

export interface AttendanceScanResponse {
  registration_id: string;
  student_name: string;
  student_email: string;
  student_phone: string;
  student_roll_number: string | null;
  student_department_name?: string;
  student_program_level?: ProgramLevel | null;
  student_year_of_study?: number | null;
  student_academic_label: string;
  ticket_id: string | null;
  ticket_name: string | null;
  qr_token: string | null;
  attendance_mode: AttendanceMode;
  recorded_session: "single" | "morning" | "afternoon";
  status: RegistrationStatus;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  already_scanned: boolean;
  outcome: "attended" | "partial" | "already_attended" | "already_scanned_session";
  message: string;
}

export interface AttendanceEntry {
  registration_id: string;
  student_id: string;
  full_name: string;
  email: string;
  phone: string;
  roll_number: string | null;
  academic_label: string;
  program_level: string | null;
  department_name: string;
  year_of_study: number | null;
  ticket_id: string | null;
  ticket_name: string | null;
  qr_token: string | null;
  ticket_template_url?: string | null;
  ticket_config_json?: TemplateConfig | null;
  status: RegistrationStatus;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  certificate_sent_at: string | null;
}

export interface AttendanceRosterResponse {
  event_id: string;
  attendance_mode: AttendanceMode;
  total_confirmed: number;
  attended_count: number;
  partial_count: number;
  pending_scan_count: number;
  morning_count: number;
  afternoon_count: number;
  tickets: EventTicket[];
  entries: AttendanceEntry[];
}

export const attendanceApi = {
  async roster(
    eventId: string,
    params?: { search?: string; ticketId?: string; status?: string }
  ): Promise<AttendanceRosterResponse> {
    const query = new URLSearchParams();
    if (params?.search) query.set("search", params.search);
    if (params?.ticketId) query.set("ticket_id", params.ticketId);
    if (params?.status) query.set("status", params.status);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<AttendanceRosterResponse>(
      `/events/${encodeURIComponent(eventId)}/attendance/roster${suffix}`,
      { method: "GET", auth: true }
    );
  },

  async scan(
    eventId: string,
    payload: {
      qr_token?: string | null;
      registration_id?: string | null;
      session?: ScanSessionMode;
      ticket_id?: string | null;
      source?: "qr" | "manual";
    }
  ): Promise<AttendanceScanResponse> {
    const res = await apiRequest<AttendanceScanResponse>(
      `/events/${encodeURIComponent(eventId)}/attendance/scan`,
      { method: "POST", body: payload, auth: true }
    );
    invalidateMemoryCache("/certificates/me");
    invalidateMemoryCache("/registrations/me");
    return res;
  },
};

export interface MyCertificateItem {
  registration_id: string;
  event_id: string;
  event_slug: string;
  event_title: string;
  community_name: string;
  event_start_at: string;
  event_end_at: string;
  ticket_name: string | null;
  attendance_mode: AttendanceMode;
  status: RegistrationStatus;
  morning_scanned_at: string | null;
  afternoon_scanned_at: string | null;
  certificate_sent_at: string | null;
  cert_id: string;
  is_eligible: boolean;
  ineligible_reason: string;
}

export interface CertificateRecipientStatus {
  registration_id: string;
  full_name: string;
  email: string;
  academic_label: string;
  ticket_name: string | null;
  cert_id: string;
  certificate_sent_at: string | null;
}

export interface CertificateStatusResponse {
  event_id: string;
  attendance_mode: AttendanceMode;
  total_attended: number;
  total_partial: number;
  total_sent: number;
  remaining_unsent: number;
  recipients: CertificateRecipientStatus[];
}

export interface CertificateBatchResponse {
  event_id: string;
  batch_size: number;
  processed_count: number;
  sent_count: number;
  failed_count: number;
  total_eligible: number;
  total_sent: number;
  remaining_count: number;
  sent_emails: string[];
  errors: { email: string; error: string }[];
  emails_disabled?: boolean;
  detail?: string;
}

export const certificatesApi = {
  async myCertificates(swr?: SwrOptions): Promise<MyCertificateItem[]> {
    return swrFetch(
      CACHE_KEYS.myCertificates(),
      () =>
        apiRequest<MyCertificateItem[]>("/certificates/me", {
          method: "GET",
          auth: true,
        }),
      swr
    );
  },

  async downloadPdf(registrationId: string, filename?: string): Promise<void> {
    const blob = await apiDownloadBlob(
      `/certificates/${encodeURIComponent(registrationId)}/download`
    );
    triggerBlobDownload(blob, filename || `certificate-${registrationId.slice(0, 8)}.pdf`);
  },

  async eventStatus(eventId: string): Promise<CertificateStatusResponse> {
    return apiRequest<CertificateStatusResponse>(
      `/events/${encodeURIComponent(eventId)}/certificates/status`,
      { method: "GET", auth: true }
    );
  },

  async sendBatch(
    eventId: string,
    payload: { batch_size?: number; resend_already_sent?: boolean }
  ): Promise<CertificateBatchResponse> {
    const res = await apiRequest<CertificateBatchResponse>(
      `/events/${encodeURIComponent(eventId)}/certificates/send-batch`,
      { method: "POST", body: payload, auth: true }
    );
    invalidateMemoryCache("/certificates/me");
    return res;
  },
};

export interface OdStudentItem {
  registration_id: string;
  full_name: string;
  roll_number: string | null;
  email: string;
  phone: string;
  ticket_name: string | null;
  status: string;
}

export interface OdCohortGroup {
  program_level: string;
  year_of_study: number | null;
  cohort_label: string;
  students: OdStudentItem[];
}

export interface OdDepartmentGroup {
  department_name: string;
  department_slug: string;
  attendee_count: number;
  cohorts: OdCohortGroup[];
}

export interface OdLettersPreviewResponse {
  event_id: string;
  event_title: string;
  community_name: string;
  event_date_label: string;
  venue: string;
  attendance_mode: AttendanceMode;
  total_attendees: number;
  departments: OdDepartmentGroup[];
}

export const odLettersApi = {
  async preview(eventId: string, department?: string): Promise<OdLettersPreviewResponse> {
    const suffix = department ? `?department=${encodeURIComponent(department)}` : "";
    return apiRequest<OdLettersPreviewResponse>(
      `/events/${encodeURIComponent(eventId)}/od-letters/preview${suffix}`,
      { method: "GET", auth: true }
    );
  },

  async downloadPdf(
    eventId: string,
    eventSlug: string,
    department?: string
  ): Promise<void> {
    const suffix = department ? `?department=${encodeURIComponent(department)}` : "";
    const blob = await apiDownloadBlob(
      `/events/${encodeURIComponent(eventId)}/od-letters/pdf${suffix}`
    );
    const part = department ? department.toLowerCase().replace(/\s+/g, "-") : "all-departments";
    triggerBlobDownload(blob, `od-letters-${eventSlug}-${part}.pdf`);
  },
};

export interface AttendanceBreakdown {
  total_registered: number;
  attended_count: number;
  partial_count: number;
  absent_count: number;
  attendance_rate_pct: number;
  by_department: {
    department_name: string;
    program_level: string;
    year_of_study: number | null;
    cohort_label: string;
    count: number;
  }[];
  by_ticket: {
    ticket_name: string;
    registered: number;
    attended: number;
  }[];
}

export interface EventReportAnswers {
  objectives?: string;
  resource_person?: string;
  resource_person_designation?: string;
  session_summary?: string;
  outcomes?: string;
  follow_up_notes?: string;
  [key: string]: string | undefined;
}

export interface EventReportResponse {
  id: string | null;
  event_id: string;
  answers_json: EventReportAnswers;
  photo_urls: string[];
  generated_pdf_url: string | null;
  updated_at: string | null;
  attendance_breakdown: AttendanceBreakdown;
}

export const eventReportsApi = {
  async get(eventId: string): Promise<EventReportResponse> {
    return apiRequest<EventReportResponse>(
      `/events/${encodeURIComponent(eventId)}/report`,
      { method: "GET", auth: true }
    );
  },

  async save(
    eventId: string,
    payload: { answers_json: EventReportAnswers; photo_urls: string[] }
  ): Promise<EventReportResponse> {
    return apiRequest<EventReportResponse>(
      `/events/${encodeURIComponent(eventId)}/report`,
      { method: "PUT", body: payload, auth: true }
    );
  },

  async uploadPhoto(
    eventId: string,
    file: File
  ): Promise<{ url: string; storage_backend: string }> {
    const check = validateImageFile(file, "general");
    if (!check.valid) {
      throw new ApiError(check.error, 400);
    }
    const formData = new FormData();
    formData.append("file", file);
    return uploadMultipart<{ url: string; storage_backend: string }>(
      `/events/${encodeURIComponent(eventId)}/report/upload-photo`,
      formData
    );
  },

  async downloadPdf(eventId: string, eventSlug: string): Promise<void> {
    const blob = await apiDownloadBlob(
      `/events/${encodeURIComponent(eventId)}/report/pdf`
    );
    triggerBlobDownload(blob, `event-report-${eventSlug}.pdf`);
  },
};

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_name: string;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  target_label: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AuditLogListResponse {
  items: AuditLogEntry[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  available_actions: string[];
}

export const adminLogsApi = {
  async list(params?: {
    page?: number;
    pageSize?: number;
    action?: string;
    actor?: string;
    search?: string;
    timeRange?: string;
  }): Promise<AuditLogListResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", String(params.page));
    if (params?.pageSize) query.set("page_size", String(params.pageSize));
    if (params?.action) query.set("action", params.action);
    if (params?.actor) query.set("actor", params.actor);
    if (params?.search) query.set("search", params.search);
    if (params?.timeRange && params.timeRange !== "all") {
      query.set("time_range", params.timeRange);
    }
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<AuditLogListResponse>(`/admin/logs${suffix}`, {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async exportLogs(params: {
    format: "csv" | "json";
    timeRange?: string;
    action?: string;
    actor?: string;
    search?: string;
  }): Promise<void> {
    const query = new URLSearchParams();
    query.set("format", params.format);
    const normalizedRange = params.timeRange || "all";
    query.set("time_range", normalizedRange);
    if (params.action) query.set("action", params.action);
    if (params.actor) query.set("actor", params.actor);
    if (params.search) query.set("search", params.search);
    const blob = await apiDownloadBlob(`/admin/logs/export?${query.toString()}`);
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    triggerBlobDownload(
      blob,
      `passiffy-audit-logs-${normalizedRange}-${dateStamp}.${params.format}`
    );
  },
};

export const accountsApi = {
  async create(payload: AccountCreatePayload): Promise<AccountCreateResponse> {
    const res = await apiRequest<AccountCreateResponse>("/accounts/", {
      method: "POST",
      body: payload,
      auth: true,
      cache: "no-store",
    });
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return res;
  },

  async bulkImport(file: File): Promise<BulkImportResponse> {
    const formData = new FormData();
    formData.append("file", file);
    const res = await uploadMultipart<BulkImportResponse>(
      "/accounts/bulk-import",
      formData
    );
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return res;
  },

  async updateProfile(
    userId: string,
    payload: AdminProfileUpdatePayload
  ): Promise<Profile> {
    const updated = await apiRequest<Profile>(
      `/accounts/${encodeURIComponent(userId)}/profile`,
      {
        method: "PATCH",
        body: payload,
        auth: true,
        cache: "no-store",
      }
    );
    invalidateMemoryCache("/registrations/me");
    invalidateMemoryCache("/certificates/me");
    return updated;
  },

  async delete(userId: string): Promise<{ detail: string }> {
    const res = await apiRequest<{ detail: string }>(
      `/accounts/${encodeURIComponent(userId)}`,
      {
        method: "DELETE",
        auth: true,
        cache: "no-store",
      }
    );
    invalidateMemoryCache("/communities");
    invalidateMemoryCache("/events");
    return res;
  },
};

export type NotificationKind =
  | "event_approved"
  | "event_rejected"
  | "event_pending_approval"
  | "general";

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  kind: NotificationKind;
  link: string;
  is_read: boolean;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
}

export interface NotificationReadAllResponse {
  marked_count: number;
  unread_count: number;
}

export const notificationsApi = {
  async list(limit = 20): Promise<NotificationListResponse> {
    const safeLimit = Math.min(50, Math.max(1, limit));
    return apiRequest<NotificationListResponse>(
      `/notifications?limit=${encodeURIComponent(String(safeLimit))}`,
      {
        method: "GET",
        auth: true,
        cache: "no-store",
      }
    );
  },

  async markRead(notificationId: string): Promise<NotificationItem> {
    return apiRequest<NotificationItem>(
      `/notifications/${encodeURIComponent(notificationId)}/read`,
      {
        method: "POST",
        auth: true,
        cache: "no-store",
      }
    );
  },

  async markAllRead(): Promise<NotificationReadAllResponse> {
    return apiRequest<NotificationReadAllResponse>("/notifications/read-all", {
      method: "POST",
      auth: true,
      cache: "no-store",
    });
  },
};

export type BugReportCategory =
  | "ui_layout"
  | "tickets_qr"
  | "payments"
  | "permissions"
  | "other";

export type BugReportStatus = "open" | "in_progress" | "resolved" | "closed";

export interface BugReportItem {
  id: string;
  reporter_id: string | null;
  reporter_name: string | null;
  reporter_email: string;
  category: BugReportCategory;
  title: string;
  description: string;
  page_url: string;
  user_agent: string;
  screenshot_url: string | null;
  status: BugReportStatus;
  created_at: string;
  updated_at: string;
}

export interface BugReportListResponse {
  items: BugReportItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface BugReportCreateInput {
  category: BugReportCategory;
  title: string;
  description: string;
  reporter_email?: string;
  page_url?: string;
  user_agent?: string;
  website?: string;
  screenshot?: File | null;
}

export const bugReportsApi = {
  async create(input: BugReportCreateInput): Promise<BugReportItem> {
    if (input.screenshot) {
      const check = validateImageFile(input.screenshot, "bug_screenshot");
      if (!check.valid) {
        throw new ApiError(check.error, 400);
      }
    }

    const formData = new FormData();
    formData.append("category", input.category);
    formData.append("title", input.title);
    formData.append("description", input.description);
    if (input.reporter_email !== undefined) {
      formData.append("reporter_email", input.reporter_email);
    }
    if (input.page_url !== undefined) {
      formData.append("page_url", input.page_url);
    }
    if (input.user_agent !== undefined) {
      formData.append("user_agent", input.user_agent);
    }
    formData.append("website", input.website ?? "");
    if (input.screenshot) {
      formData.append("screenshot", input.screenshot);
    }

    const send = async (retryOnUnauthorized: boolean): Promise<Response> => {
      const headers = new Headers();
      const token = getAccessToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      const res = await fetch(`${API_BASE_URL}/bug-reports`, {
        method: "POST",
        headers,
        body: formData,
        cache: "no-store",
      });
      if (res.status === 401 && retryOnUnauthorized && token) {
        const refreshed = await refreshAccessToken();
        if (refreshed) {
          return send(false);
        }
      }
      return res;
    };

    const response = await send(true);

    const text = await response.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }

    if (!response.ok) {
      throw new ApiError(
        extractErrorMessage(parsed, `Request failed (${response.status})`),
        response.status,
        parsed
      );
    }

    return parsed as BugReportItem;
  },

  async list(params?: {
    page?: number;
    pageSize?: number;
    status?: string;
    category?: string;
    search?: string;
  }): Promise<BugReportListResponse> {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", String(params.page));
    if (params?.pageSize) query.set("page_size", String(params.pageSize));
    if (params?.status) query.set("status", params.status);
    if (params?.category) query.set("category", params.category);
    if (params?.search) query.set("search", params.search);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return apiRequest<BugReportListResponse>(`/bug-reports${suffix}`, {
      method: "GET",
      auth: true,
      cache: "no-store",
    });
  },

  async updateStatus(
    reportId: string,
    status: BugReportStatus
  ): Promise<BugReportItem> {
    return apiRequest<BugReportItem>(
      `/bug-reports/${encodeURIComponent(reportId)}`,
      {
        method: "PATCH",
        body: { status },
        auth: true,
        cache: "no-store",
      }
    );
  },
};
