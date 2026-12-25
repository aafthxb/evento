"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  UserMinus,
  UserPlus,
  UserX,
  Users,
  X,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
import {
  UserDetailDrawer,
  formatAccountTypeLabel,
  formatDesignationLabel,
  formatProgramAndYear,
  formatScopeLabel,
  getUserInitials,
  type GroupedUser,
} from "@/components/UserDetailDrawer";
import {
  RolesManagerSkeleton,
  RolesTableSkeleton,
  UsersTableSkeleton,
} from "@/components/PageSkeletons";
import { formatCsvString } from "@/lib/accountSignup";
import {
  ApiError,
  accountsApi,
  getAccessToken,
  rolesApi,
  triggerBlobDownload,
  type Community,
  type Role,
  type RoleAssignment,
} from "@/lib/api";
import { emitDataSync, useDataSync, type DataSyncPayload } from "@/lib/dataSync";
import { invalidateMemoryCache } from "@/lib/memoryCache";
import {
  canDeleteAccounts,
  canEditAccounts,
  canManageCommunities,
  canManageRoles,
  canViewUserDirectory,
  isAdmin,
  isPrincipal,
} from "@/lib/permissions";
import { useCommunitiesDirectory } from "@/lib/useCommunitiesDirectory";

const FALLBACK_PERMISSIONS = [
  "accounts.create",
  "accounts.delete",
  "accounts.edit",
  "attendance.scan",
  "attendance.view_all_past",
  "certificate.manage",
  "communities.manage",
  "event.approve_community",
  "event.create_community",
  "event.create_proposal",
  "event.delete",
  "event.edit",
  "event.manage_collaborators",
  "event.publish_direct",
  "event.view_manage",
  "logs.view",
  "od_letter.generate",
  "payment.verify",
  "registration.approve",
  "report.create",
  "roles.manage",
  "ticket.customize",
  "users.view_all",
  "users.view_department",
];

const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  "accounts.create": "Create user accounts and bulk import users",
  "accounts.delete": "Delete user accounts",
  "accounts.edit": "Edit other users' profile details",
  "attendance.scan": "Scan attendee QR codes for attendance",
  "attendance.view_all_past": "View all past event attendance records",
  "certificate.manage": "Manage and issue event certificates",
  "communities.manage": "Manage campus departments and clubs",
  "event.approve_community": "Approve or reject community events",
  "event.create_community": "Create community events",
  "event.create_proposal": "Create event proposals",
  "event.delete": "Delete events",
  "event.edit": "Edit event details",
  "event.manage_collaborators": "Manage event collaborators",
  "event.publish_direct": "Publish events directly without approval",
  "event.view_manage": "Read-only access to event management & settings pages",
  "logs.view": "View system audit logs",
  "od_letter.generate": "Generate on-duty (OD) letters",
  "payment.verify": "Verify event payments",
  "registration.approve": "Approve event registrations",
  "report.create": "Create post-event reports",
  "roles.manage": "Manage RBAC roles and role assignments",
  "ticket.customize": "Customize event ticket templates",
  "users.view_all": "View all users across campus (read-only)",
  "users.view_department": "View users in own department (read-only)",
};

const ADMIN_ROLE_SLUGS = new Set(["admin", "super_admin"]);
const GLOBAL_DEFAULT_ROLE_SLUGS = new Set(["admin", "super_admin", "principal"]);
const DEPARTMENT_SCOPED_ROLE_SLUGS = new Set(["student", "teacher", "hod"]);
const COMMUNITY_SCOPED_ROLE_SLUGS = new Set(["community_coordinator"]);

function compactIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function resolveUserDepartmentCommunityId(
  target: GroupedUser | null,
  candidateCommunities: Community[]
): string | null {
  if (!target) return null;
  if (
    target.departmentId &&
    candidateCommunities.some((c) => c.id === target.departmentId)
  ) {
    return target.departmentId;
  }
  const rawDept = target.departmentName.trim();
  if (!rawDept) return null;
  const rawLower = rawDept.toLowerCase();
  const rawCompact = compactIdentifier(rawDept);
  const matched = candidateCommunities.find((c) => {
    if (c.kind !== "department") return false;
    const nameLower = c.name.trim().toLowerCase();
    const slugLower = c.slug.trim().toLowerCase();
    if (rawLower === nameLower || rawLower === slugLower) return true;
    if (
      rawCompact &&
      (rawCompact === compactIdentifier(c.name) ||
        rawCompact === compactIdentifier(c.slug))
    ) {
      return true;
    }
    return false;
  });
  return matched?.id ?? null;
}

function getRoleChipSuffix(
  assignment: RoleAssignment,
  user: GroupedUser
): string | null {
  if (assignment.scope_type !== "community") return null;
  if (assignment.role_slug === "community_lead") {
    return formatScopeLabel(assignment);
  }
  const matchesById = Boolean(
    user.departmentId &&
      assignment.scope_id &&
      user.departmentId === assignment.scope_id
  );
  const userDeptLower = user.departmentName.trim().toLowerCase();
  const commNameLower = assignment.community_name?.trim().toLowerCase() ?? "";
  const matchesByName = Boolean(
    userDeptLower && commNameLower && userDeptLower === commNameLower
  );
  if (matchesById || matchesByName) return null;
  return formatScopeLabel(assignment);
}

function isRowAssigned(row: RoleAssignment): boolean {
  return Boolean(row.has_role && row.id && row.role_id);
}

function isTargetAdmin(row: RoleAssignment): boolean {
  return Boolean(
    row.user_is_superuser ||
      row.user_base_role === "admin" ||
      row.user_base_role === "super_admin" ||
      row.role_slug === "admin" ||
      row.role_slug === "super_admin"
  );
}

function isGroupedUserAdmin(u: GroupedUser): boolean {
  return Boolean(
    u.isSuperuser ||
      u.baseRole === "admin" ||
      u.baseRole === "super_admin" ||
      u.roleAssignments.some(isTargetAdmin)
  );
}

function UserRowAvatar({
  fullName,
  email,
  avatarUrl,
}: {
  fullName: string;
  email: string;
  avatarUrl: string | null;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  return (
    <span className="w-8 h-8 rounded-full bg-primary-container border border-border-strong/60 text-primary font-label text-[11px] font-semibold flex items-center justify-center shrink-0 overflow-hidden">
      {avatarUrl && !imgFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        getUserInitials(fullName, email)
      )}
    </span>
  );
}

export function RolesManager() {
  const router = useRouter();
  const { user, authLoading } = useAuth();
  const canManageRolesPerm = canManageRoles(user);
  const viewsAllUsers = Boolean(user?.permissions.includes("users.view_all"));
  const hasRoleAccess = canViewUserDirectory(user);
  const hasCommunityAccess = canManageCommunities(user);

  const { communities, reload: reloadCommunities } = useCommunitiesDirectory({
    enabled: !authLoading && Boolean(user) && hasRoleAccess,
  });

  const [roles, setRoles] = useState<Role[]>([]);
  const [availablePermissions, setAvailablePermissions] = useState<string[]>(
    FALLBACK_PERMISSIONS
  );
  const [assignments, setAssignments] = useState<RoleAssignment[]>([]);
  const [loadingRoles, setLoadingRoles] = useState(false);
  const [loadingAssignments, setLoadingAssignments] = useState(false);
  const [hasLoadedAssignments, setHasLoadedAssignments] = useState(false);
  const [refreshingRoles, setRefreshingRoles] = useState(false);
  const [refreshingAssignments, setRefreshingAssignments] = useState(false);
  const hasLoadedRolesRef = useRef(false);
  const assignmentsReqSeqRef = useRef(0);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);
  const [userNotice, setUserNotice] = useState<string | null>(null);

  // Create / Edit Role modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleSlug, setRoleSlug] = useState("");
  const [roleRank, setRoleRank] = useState<number>(10);
  const [rolePermissions, setRolePermissions] = useState<Record<string, boolean>>({});
  const [savingRole, setSavingRole] = useState(false);

  // Assign / Add Role modal (email lookup, single user from drawer, or bulk selected users)
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignMode, setAssignMode] = useState<"email" | "single" | "bulk">("email");
  const [assignTargetUser, setAssignTargetUser] = useState<GroupedUser | null>(null);
  const [assignRoleId, setAssignRoleId] = useState("");
  const [assignUserEmail, setAssignUserEmail] = useState("");
  const [assignScopeType, setAssignScopeType] = useState<"global" | "community">(
    "global"
  );
  const [assignCommunityId, setAssignCommunityId] = useState("");
  const [assignCommunityOverridden, setAssignCommunityOverridden] = useState(false);
  const [savingAssign, setSavingAssign] = useState(false);

  // Delete Account confirmation modals (single & bulk)
  const [deleteUserTarget, setDeleteUserTarget] = useState<GroupedUser | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [revokingAssignmentId, setRevokingAssignmentId] = useState<string | null>(null);

  // User detail drawer & client-side filters / search
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>("all");
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useState<string>("all");
  const userSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-select state for Users (deduplicated by user_id)
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(() => new Set());
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const isAdminUser = isAdmin(user);
  const isPrincipalUser = isPrincipal(user);
  const canEditRoles = isAdminUser;
  const canEditAccountProfiles = canEditAccounts(user);
  const canDeleteAccountUsers = canDeleteAccounts(user);
  const viewerIsSuperuser = Boolean(user?.is_superuser);
  const canManageRolesGlobally = Boolean(
    user && (isAdminUser || user.can_manage_roles_globally)
  );
  const isHodOnly = Boolean(
    !isAdminUser && !canManageRolesGlobally && canManageRolesPerm
  );
  const actorMaxRank = isAdminUser ? 100 : (user?.max_role_rank ?? 0);
  const manageableCommunityIds = useMemo(
    () => new Set(user?.manageable_role_community_ids ?? []),
    [user?.manageable_role_community_ids]
  );
  const maxAssignableRank = isAdminUser ? 100 : Math.max(1, actorMaxRank - 1);
  const actorPermSet = useMemo(
    () => new Set(user?.permissions ?? []),
    [user?.permissions]
  );

  const hasOnlyActorPerms = useCallback(
    (role: Role) => {
      const entries = Object.entries(role.permissions_json || {});
      return entries.every(([perm, enabled]) => !enabled || actorPermSet.has(perm));
    },
    [actorPermSet]
  );

  const canManageTargetRole = () => canEditRoles;
  const assignableRoles = useMemo(
    () =>
      roles.filter((r) => {
        if (isAdminUser) return true;
        if (ADMIN_ROLE_SLUGS.has(r.slug)) return false;
        if (!hasOnlyActorPerms(r)) return false;
        if (isPrincipalUser) {
          return r.rank <= actorMaxRank;
        }
        return r.rank < actorMaxRank;
      }),
    [roles, isAdminUser, isPrincipalUser, actorMaxRank, hasOnlyActorPerms]
  );
  const selectedAssignRole = useMemo(
    () => roles.find((r) => r.id === assignRoleId) ?? null,
    [roles, assignRoleId]
  );
  const isAssigningClubLead = selectedAssignRole?.slug === "community_lead";
  const isAssigningDeptRole = Boolean(
    selectedAssignRole && DEPARTMENT_SCOPED_ROLE_SLUGS.has(selectedAssignRole.slug)
  );
  const isAssigningCommunityRole = Boolean(
    selectedAssignRole && COMMUNITY_SCOPED_ROLE_SLUGS.has(selectedAssignRole.slug)
  );
  const isAssigningGlobalRole = Boolean(
    selectedAssignRole && GLOBAL_DEFAULT_ROLE_SLUGS.has(selectedAssignRole.slug)
  );
  const showAssignScopeDropdown =
    !isAssigningGlobalRole &&
    !isAssigningClubLead &&
    !isAssigningDeptRole &&
    !isAssigningCommunityRole;
  const effectiveAssignScopeType: "global" | "community" = isAssigningGlobalRole
    ? "global"
    : isAssigningClubLead || isAssigningDeptRole || isAssigningCommunityRole
      ? "community"
      : assignScopeType;
  const grantablePermissions = isAdminUser
    ? availablePermissions
    : availablePermissions.filter((p) => actorPermSet.has(p));
  const baseAssignCommunities = useMemo(
    () =>
      canManageRolesGlobally
        ? communities
        : communities.filter((c) => {
            if (c.kind === "club") return true;
            return manageableCommunityIds.size > 0
              ? manageableCommunityIds.has(c.id)
              : user?.department_id === c.id;
          }),
    [canManageRolesGlobally, communities, manageableCommunityIds, user?.department_id]
  );
  const scopedAssignCommunities = useMemo(
    () =>
      isAssigningClubLead
        ? baseAssignCommunities.filter((c) => c.kind === "club")
        : isAssigningDeptRole
          ? baseAssignCommunities.filter((c) => c.kind === "department")
          : baseAssignCommunities,
    [baseAssignCommunities, isAssigningClubLead, isAssigningDeptRole]
  );
  const assignDeptCommunities = useMemo(
    () => scopedAssignCommunities.filter((c) => c.kind === "department"),
    [scopedAssignCommunities]
  );
  const assignClubCommunities = useMemo(
    () => scopedAssignCommunities.filter((c) => c.kind === "club"),
    [scopedAssignCommunities]
  );
  const isDeptSelectLocked =
    !canManageRolesGlobally && isAssigningDeptRole && assignDeptCommunities.length === 1;

  const isCampusWideUserDirectory =
    isAdminUser || canManageRolesGlobally || viewsAllUsers;
  const scopedDepartmentLabel = useMemo(() => {
    if (isCampusWideUserDirectory) return "All Departments";
    const idCandidates = new Set([
      ...(user?.manageable_role_community_ids ?? []),
      ...(user?.account_creation_department_ids ?? []),
    ]);
    const names = communities
      .filter((c) => c.kind === "department" && idCandidates.has(c.id))
      .map((c) => c.name);
    if (names.length > 0) return names.join(", ");
    return user?.department_name?.trim() || "Assigned Department";
  }, [
    isCampusWideUserDirectory,
    user?.manageable_role_community_ids,
    user?.account_creation_department_ids,
    user?.department_name,
    communities,
  ]);

  const canModifyAssignment = useCallback(
    (a: RoleAssignment) => {
      if (!canManageRolesPerm) return false;
      if (isAdminUser) return true;
      if (isTargetAdmin(a)) return false;
      if (!isRowAssigned(a)) {
        return assignableRoles.length > 0;
      }
      if (isPrincipalUser) {
        return (a.role_rank ?? 0) <= actorMaxRank;
      }
      if (isHodOnly) {
        if (a.scope_type !== "community") return false;
        if ((a.role_rank ?? 0) >= actorMaxRank) return false;
        if (a.scope_id) {
          const matchedComm = communities.find((c) => c.id === a.scope_id);
          if (matchedComm?.kind === "department" && !manageableCommunityIds.has(a.scope_id)) {
            return false;
          }
        }
        return true;
      }
      return (a.role_rank ?? 0) < actorMaxRank;
    },
    [
      canManageRolesPerm,
      isAdminUser,
      isPrincipalUser,
      isHodOnly,
      manageableCommunityIds,
      communities,
      actorMaxRank,
      assignableRoles.length,
    ]
  );

  const groupedUsers = useMemo<GroupedUser[]>(() => {
    const map = new Map<string, RoleAssignment[]>();
    for (const row of assignments) {
      const existing = map.get(row.user_id);
      if (existing) {
        existing.push(row);
      } else {
        map.set(row.user_id, [row]);
      }
    }

    const result: GroupedUser[] = [];
    map.forEach((rows, userId) => {
      const active = rows.filter(isRowAssigned).sort((a, b) => {
        const rankDiff = (b.role_rank ?? -1) - (a.role_rank ?? -1);
        if (rankDiff !== 0) return rankDiff;
        const nameDiff = (a.role_name || "").localeCompare(b.role_name || "");
        if (nameDiff !== 0) return nameDiff;
        return (a.community_name || "").localeCompare(b.community_name || "");
      });

      const primary = active[0] ?? rows[0];
      const selfProfile = user && user.id === userId ? user : null;
      const pick = <T,>(getter: (r: RoleAssignment) => T | null | undefined): T | undefined => {
        for (const r of rows) {
          const val = getter(r);
          if (val !== undefined && val !== null && val !== "") return val;
        }
        return undefined;
      };

      const hasRole = active.length > 0;
      const highestRank = hasRole
        ? Math.max(...active.map((r) => r.role_rank ?? 0))
        : -1;

      result.push({
        userId,
        fullName: pick((r) => r.user_full_name) ?? selfProfile?.full_name ?? primary.user_full_name,
        email: pick((r) => r.user_email) ?? selfProfile?.email ?? primary.user_email,
        baseRole: pick((r) => r.user_base_role) ?? selfProfile?.base_role ?? "",
        accountType: pick((r) => r.user_account_type) ?? selfProfile?.account_type ?? "",
        isSuperuser: rows.some((r) => Boolean(r.user_is_superuser)) || Boolean(selfProfile?.is_superuser),
        departmentId: pick((r) => r.user_department_id) ?? selfProfile?.department_id ?? null,
        departmentName: pick((r) => r.user_department_name) ?? selfProfile?.department_name ?? "",
        avatarUrl: pick((r) => r.user_avatar_url) ?? selfProfile?.avatar_url ?? null,
        programLevel: pick((r) => r.user_program_level) ?? selfProfile?.program_level ?? null,
        yearOfStudy:
          rows.find((r) => typeof r.user_year_of_study === "number")?.user_year_of_study ??
          selfProfile?.year_of_study ??
          null,
        rollNumber: pick((r) => r.user_roll_number) ?? selfProfile?.roll_number ?? null,
        designation: pick((r) => r.user_designation) ?? selfProfile?.designation ?? null,
        staffId: pick((r) => r.user_staff_id) ?? selfProfile?.staff_id ?? null,
        phone: pick((r) => r.user_phone) ?? selfProfile?.phone ?? "",
        hasRole,
        roleAssignments: active,
        primaryAssignment: primary,
        highestRank,
      });
    });

    return result.sort((a, b) => {
      const rankDiff = b.highestRank - a.highestRank;
      if (rankDiff !== 0) return rankDiff;
      const nameDiff = a.fullName.localeCompare(b.fullName, undefined, {
        sensitivity: "base",
      });
      if (nameDiff !== 0) return nameDiff;
      return a.email.localeCompare(b.email, undefined, { sensitivity: "base" });
    });
  }, [assignments, user]);

  const totalUsersCount = groupedUsers.length;

  const departmentCommunities = useMemo(
    () =>
      communities
        .filter((c) => c.kind === "department")
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        ),
    [communities]
  );

  const departmentFilterOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> =
      departmentCommunities.map((c) => ({ value: c.id, label: c.name }));
    const extraNames = new Map<string, string>();
    let hasDepartmentless = false;
    for (const u of groupedUsers) {
      const trimmedName = u.departmentName.trim();
      if (!u.departmentId && !trimmedName) {
        hasDepartmentless = true;
        continue;
      }
      if (trimmedName && !resolveUserDepartmentCommunityId(u, departmentCommunities)) {
        const key = trimmedName.toLowerCase();
        if (!extraNames.has(key)) {
          extraNames.set(key, trimmedName);
        }
      }
    }
    Array.from(extraNames.entries())
      .sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base" }))
      .forEach(([key, label]) => {
        options.push({ value: `name:${key}`, label });
      });
    if (hasDepartmentless) {
      options.push({ value: "__none__", label: "No Department" });
    }
    return options;
  }, [departmentCommunities, groupedUsers]);

  useEffect(() => {
    if (
      selectedRoleFilter !== "all" &&
      roles.length > 0 &&
      !roles.some((r) => r.id === selectedRoleFilter)
    ) {
      setSelectedRoleFilter("all");
    }
  }, [roles, selectedRoleFilter]);

  useEffect(() => {
    if (!isCampusWideUserDirectory) {
      if (selectedDepartmentFilter !== "all") {
        setSelectedDepartmentFilter("all");
      }
      return;
    }
    if (
      selectedDepartmentFilter !== "all" &&
      hasLoadedAssignments &&
      !departmentFilterOptions.some((opt) => opt.value === selectedDepartmentFilter)
    ) {
      setSelectedDepartmentFilter("all");
    }
  }, [
    isCampusWideUserDirectory,
    selectedDepartmentFilter,
    hasLoadedAssignments,
    departmentFilterOptions,
  ]);

  const trimmedSearchQuery = userSearchQuery.trim();
  const isSearchFiltered = trimmedSearchQuery.length > 0;
  const effectiveDepartmentFilter = isCampusWideUserDirectory
    ? selectedDepartmentFilter
    : "all";
  const selectedFilterRole = useMemo(
    () =>
      selectedRoleFilter === "all"
        ? null
        : roles.find((r) => r.id === selectedRoleFilter) ?? null,
    [roles, selectedRoleFilter]
  );
  const hasActiveFilters =
    isSearchFiltered ||
    selectedRoleFilter !== "all" ||
    effectiveDepartmentFilter !== "all";

  const clearAllFilters = useCallback(() => {
    setUserSearchQuery("");
    setSelectedRoleFilter("all");
    setSelectedDepartmentFilter("all");
  }, []);

  const filteredUsers = useMemo(() => {
    const q = trimmedSearchQuery.toLowerCase();
    return groupedUsers.filter((u) => {
      if (selectedRoleFilter !== "all") {
        const matchesRole = u.roleAssignments.some(
          (a) =>
            a.role_id === selectedRoleFilter ||
            Boolean(selectedFilterRole && a.role_slug === selectedFilterRole.slug)
        );
        if (!matchesRole) return false;
      }

      if (effectiveDepartmentFilter !== "all") {
        if (effectiveDepartmentFilter === "__none__") {
          if (u.departmentId || u.departmentName.trim()) return false;
        } else if (effectiveDepartmentFilter.startsWith("name:")) {
          const targetName = effectiveDepartmentFilter.slice(5);
          if (
            resolveUserDepartmentCommunityId(u, departmentCommunities) !== null ||
            u.departmentName.trim().toLowerCase() !== targetName
          ) {
            return false;
          }
        } else {
          const matchesDept =
            u.departmentId === effectiveDepartmentFilter ||
            resolveUserDepartmentCommunityId(u, departmentCommunities) ===
              effectiveDepartmentFilter;
          if (!matchesDept) return false;
        }
      }

      if (!isSearchFiltered) return true;
      if (
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.departmentName.toLowerCase().includes(q) ||
        u.accountType.toLowerCase().includes(q) ||
        (u.rollNumber && u.rollNumber.toLowerCase().includes(q)) ||
        (u.staffId && u.staffId.toLowerCase().includes(q))
      ) {
        return true;
      }
      if (!u.hasRole) {
        return "no role".includes(q) || "unassigned".includes(q);
      }
      return u.roleAssignments.some((a) => {
        const scopeWord = a.scope_type === "community" ? "community" : "global";
        return (
          (a.role_name && a.role_name.toLowerCase().includes(q)) ||
          (a.role_slug && a.role_slug.toLowerCase().includes(q)) ||
          (a.community_name && a.community_name.toLowerCase().includes(q)) ||
          scopeWord.includes(q)
        );
      });
    });
  }, [
    groupedUsers,
    selectedRoleFilter,
    selectedFilterRole,
    effectiveDepartmentFilter,
    departmentCommunities,
    isSearchFiltered,
    trimmedSearchQuery,
  ]);

  const getModifiableAssignments = useCallback(
    (u: GroupedUser): RoleAssignment[] => {
      if (!isAdminUser && isGroupedUserAdmin(u)) return [];
      return u.roleAssignments.filter(canModifyAssignment);
    },
    [isAdminUser, canModifyAssignment]
  );

  const canAddRoleToUser = useCallback(
    (u: GroupedUser) => {
      if (!canManageRolesPerm) return false;
      if (assignableRoles.length === 0) return false;
      if (isAdminUser) return true;
      if (isGroupedUserAdmin(u)) return false;
      if (isHodOnly) {
        return (
          scopedAssignCommunities.length > 0 &&
          (!u.departmentId || manageableCommunityIds.has(u.departmentId))
        );
      }
      return true;
    },
    [
      canManageRolesPerm,
      assignableRoles.length,
      isAdminUser,
      isHodOnly,
      scopedAssignCommunities.length,
      manageableCommunityIds,
    ]
  );

  const canDeleteTargetUser = useCallback(
    (u: GroupedUser) =>
      canDeleteAccountUsers &&
      u.userId !== user?.id &&
      (!u.isSuperuser || viewerIsSuperuser) &&
      (!isGroupedUserAdmin(u) || isAdminUser),
    [canDeleteAccountUsers, user?.id, viewerIsSuperuser, isAdminUser]
  );

  const getDeleteBlockedReason = useCallback(
    (u: GroupedUser): string | undefined => {
      if (u.userId === user?.id) return "You cannot delete your own account";
      if (u.isSuperuser && !viewerIsSuperuser) {
        return "Only a superuser can delete another superuser account";
      }
      if (isGroupedUserAdmin(u) && !isAdminUser) {
        return "Only an Admin can delete another Admin account";
      }
      return undefined;
    },
    [user?.id, viewerIsSuperuser, isAdminUser]
  );

  const isUserSelectable = useCallback(
    (u: GroupedUser) =>
      canAddRoleToUser(u) ||
      getModifiableAssignments(u).length > 0 ||
      canDeleteTargetUser(u),
    [canAddRoleToUser, getModifiableAssignments, canDeleteTargetUser]
  );

  const visibleSelectableUsers = useMemo(
    () => filteredUsers.filter(isUserSelectable),
    [filteredUsers, isUserSelectable]
  );

  const selectedUsers = useMemo(
    () => groupedUsers.filter((u) => selectedUserIds.has(u.userId)),
    [groupedUsers, selectedUserIds]
  );
  const selectedCount = selectedUsers.length;

  const selectedModifiableAssignmentIds = useMemo(
    () =>
      Array.from(
        new Set(
          selectedUsers.flatMap((u) =>
            getModifiableAssignments(u)
              .map((a) => a.id)
              .filter((id): id is string => Boolean(id))
          )
        )
      ),
    [selectedUsers, getModifiableAssignments]
  );
  const selectedAddableUserIds = useMemo(
    () => selectedUsers.filter(canAddRoleToUser).map((u) => u.userId),
    [selectedUsers, canAddRoleToUser]
  );
  const matchedAssignUser = useMemo<GroupedUser | null>(() => {
    if (assignMode === "single") return assignTargetUser;
    if (assignMode === "email") {
      const normalized = assignUserEmail.trim().toLowerCase();
      if (!normalized) return null;
      return (
        groupedUsers.find((u) => u.email.trim().toLowerCase() === normalized) ??
        null
      );
    }
    return null;
  }, [assignMode, assignTargetUser, assignUserEmail, groupedUsers]);
  const bulkSharedDepartmentId = useMemo<string | null>(() => {
    if (assignMode !== "bulk") return null;
    const addable = selectedUsers.filter(canAddRoleToUser);
    if (addable.length === 0) return null;
    const resolved = addable.map((u) =>
      resolveUserDepartmentCommunityId(u, baseAssignCommunities)
    );
    const first = resolved[0];
    if (!first) return null;
    return resolved.every((id) => id === first) ? first : null;
  }, [assignMode, selectedUsers, canAddRoleToUser, baseAssignCommunities]);
  const computeDefaultScope = useCallback(
    (
      role: Role | null | undefined,
      targetUser: GroupedUser | null,
      sharedDeptId?: string | null
    ): { scopeType: "global" | "community"; communityId: string } => {
      const clubs = baseAssignCommunities.filter((c) => c.kind === "club");
      const depts = baseAssignCommunities.filter((c) => c.kind === "department");
      const matchedDeptId =
        resolveUserDepartmentCommunityId(targetUser, depts) ??
        (sharedDeptId && depts.some((c) => c.id === sharedDeptId)
          ? sharedDeptId
          : null);
      const matchedAnyCommunityId =
        resolveUserDepartmentCommunityId(targetUser, baseAssignCommunities) ??
        sharedDeptId ??
        null;

      if (role?.slug === "community_lead") {
        return {
          scopeType: "community",
          communityId: clubs[0]?.id || "",
        };
      }
      if (role && GLOBAL_DEFAULT_ROLE_SLUGS.has(role.slug)) {
        return { scopeType: "global", communityId: "" };
      }
      if (role && DEPARTMENT_SCOPED_ROLE_SLUGS.has(role.slug)) {
        return {
          scopeType: "community",
          communityId: matchedDeptId || "",
        };
      }
      if (!canManageRolesGlobally) {
        return {
          scopeType: "community",
          communityId: matchedAnyCommunityId || "",
        };
      }
      return { scopeType: "global", communityId: "" };
    },
    [baseAssignCommunities, canManageRolesGlobally]
  );
  const selectedDeletableUsers = useMemo(
    () => selectedUsers.filter(canDeleteTargetUser),
    [selectedUsers, canDeleteTargetUser]
  );
  const selectionIncludesSelf = useMemo(
    () => Boolean(user?.id && selectedUsers.some((u) => u.userId === user.id)),
    [selectedUsers, user?.id]
  );
  const allVisibleSelected =
    visibleSelectableUsers.length > 0 &&
    visibleSelectableUsers.every((u) => selectedUserIds.has(u.userId));
  const someVisibleSelected =
    visibleSelectableUsers.some((u) => selectedUserIds.has(u.userId)) &&
    !allVisibleSelected;

  const inspectedUser = useMemo(
    () =>
      inspectedUserId
        ? groupedUsers.find((u) => u.userId === inspectedUserId) ?? null
        : null,
    [groupedUsers, inspectedUserId]
  );

  const isInitialUsersLoading =
    (loadingRoles || loadingAssignments || !hasLoadedAssignments) &&
    groupedUsers.length === 0;

  const pruneSelectedUserIds = useCallback((assignmentList: RoleAssignment[]) => {
    setSelectedUserIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(assignmentList.map((a) => a.user_id));
      const next = new Set<string>();
      prev.forEach((uid) => {
        if (validIds.has(uid)) next.add(uid);
      });
      return next;
    });
  }, []);

  const loadAssignmentsData = useCallback(async () => {
    if (!getAccessToken()) return;
    const reqSeq = ++assignmentsReqSeqRef.current;
    if (!hasLoadedAssignments) {
      setLoadingAssignments(true);
    } else {
      setRefreshingAssignments(true);
    }
    try {
      const assignmentList = await rolesApi.listAssignments();
      if (reqSeq !== assignmentsReqSeqRef.current) return;
      setAssignments(assignmentList);
      pruneSelectedUserIds(assignmentList);
    } catch (err) {
      if (reqSeq !== assignmentsReqSeqRef.current) return;
      setUserError(
        err instanceof ApiError
          ? err.message
          : "Could not refresh users. Verify the Django API is running."
      );
    } finally {
      if (reqSeq === assignmentsReqSeqRef.current) {
        setLoadingAssignments(false);
        setRefreshingAssignments(false);
        setHasLoadedAssignments(true);
      }
    }
  }, [hasLoadedAssignments, pruneSelectedUserIds]);

  const loadRolesData = useCallback(
    async (options?: { includeAssignments?: boolean }) => {
      if (!getAccessToken()) return;
      const includeAssignments = options?.includeAssignments ?? true;
      const isInitialLoad = !hasLoadedRolesRef.current;
      const reqSeq = includeAssignments ? ++assignmentsReqSeqRef.current : assignmentsReqSeqRef.current;

      if (isInitialLoad) {
        setLoadingRoles(true);
        if (includeAssignments) setLoadingAssignments(true);
      } else {
        setRefreshingRoles(true);
        if (includeAssignments) setRefreshingAssignments(true);
      }
      setRoleError(null);
      try {
        const [roleList, permList, assignmentList] = await Promise.all([
          rolesApi.list().catch(() => [] as Role[]),
          rolesApi.listPermissions().catch(() => FALLBACK_PERMISSIONS),
          includeAssignments
            ? rolesApi.listAssignments().catch(() => [] as RoleAssignment[])
            : Promise.resolve(null),
        ]);
        hasLoadedRolesRef.current = true;
        setRoles(roleList);
        if (permList.length > 0) setAvailablePermissions(permList);
        if (assignmentList !== null && reqSeq === assignmentsReqSeqRef.current) {
          setAssignments(assignmentList);
          pruneSelectedUserIds(assignmentList);
          setHasLoadedAssignments(true);
        }
      } catch (err) {
        setRoleError(
          err instanceof ApiError
            ? err.message
            : "Could not load roles and users. Verify the Django API is running."
        );
      } finally {
        if (isInitialLoad) {
          setLoadingRoles(false);
          if (includeAssignments && reqSeq === assignmentsReqSeqRef.current) {
            setLoadingAssignments(false);
            setHasLoadedAssignments(true);
          }
        } else {
          setRefreshingRoles(false);
          if (includeAssignments && reqSeq === assignmentsReqSeqRef.current) {
            setRefreshingAssignments(false);
            setHasLoadedAssignments(true);
          }
        }
      }
    },
    [pruneSelectedUserIds]
  );

  const syncAfterRoleMutation = useCallback(async () => {
    await loadRolesData({ includeAssignments: true });
    router.refresh();
  }, [loadRolesData, router]);

  const syncAfterAssignmentMutation = useCallback(async () => {
    await loadAssignmentsData();
    router.refresh();
  }, [loadAssignmentsData, router]);

  const handleRefreshUsers = useCallback(async () => {
    if (refreshingAssignments || loadingAssignments) return;
    setUserError(null);
    invalidateMemoryCache("/roles");
    invalidateMemoryCache("/users");
    invalidateMemoryCache("/communities");
    await Promise.all([
      loadAssignmentsData(),
      reloadCommunities(true).catch(() => undefined),
    ]);
  }, [
    refreshingAssignments,
    loadingAssignments,
    loadAssignmentsData,
    reloadCommunities,
  ]);

  const handleExportFilteredUsers = useCallback(() => {
    if (filteredUsers.length === 0) return;
    const headers = [
      "Name",
      "Email",
      "Account Type",
      "Department",
      "Program / Year",
      "Roll Number",
      "Phone",
    ];
    const rows = filteredUsers.map((u) => {
      const baseType = formatAccountTypeLabel(u.accountType);
      const desig = formatDesignationLabel(u.designation);
      const accountTypeCsv =
        baseType === "—" ? "" : desig ? `${baseType} · ${desig}` : baseType;
      const progYear = formatProgramAndYear(u.programLevel, u.yearOfStudy);
      const programYearCsv = progYear === "—" ? "" : progYear;
      return [
        u.fullName.trim(),
        u.email.trim(),
        accountTypeCsv,
        u.departmentName.trim(),
        programYearCsv,
        (u.rollNumber || "").trim(),
        (u.phone || "").trim(),
      ];
    });
    const csv = formatCsvString(headers, rows);
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const filename = `evento-users-${yyyy}-${mm}-${dd}.csv`;
    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;",
    });
    triggerBlobDownload(blob, filename);
  }, [filteredUsers]);

  useEffect(() => {
    if (authLoading || !user || !hasRoleAccess) return;
    void loadRolesData();
  }, [authLoading, user, hasRoleAccess, loadRolesData]);

  useDataSync(
    ["users", "roles", "communities", "auth"],
    (event: DataSyncPayload) => {
      if (authLoading || !user || !hasRoleAccess) return;

      // Apply instant same-tick optimistic patch for user/department/community updates
      let patched = false;
      if (event.userId && event.deleted) {
        assignmentsReqSeqRef.current += 1;
        setAssignments((prev) => prev.filter((a) => a.user_id !== event.userId));
        if (inspectedUserId === event.userId) {
          setInspectedUserId(null);
        }
        patched = true;
      } else if (
        event.userId &&
        (event.userPatch ||
          event.departmentId !== undefined ||
          event.departmentName !== undefined)
      ) {
        assignmentsReqSeqRef.current += 1;
        const up = event.userPatch;
        setAssignments((prev) =>
          prev.map((row) => {
            if (row.user_id !== event.userId) return row;
            return {
              ...row,
              user_full_name: up?.fullName ?? row.user_full_name,
              user_email: up?.email ?? row.user_email,
              user_phone: up?.phone ?? row.user_phone,
              user_avatar_url:
                up?.avatarUrl !== undefined ? up.avatarUrl : row.user_avatar_url,
              user_account_type: up?.accountType ?? row.user_account_type,
              user_designation:
                up?.designation !== undefined ? up.designation : row.user_designation,
              user_staff_id:
                up?.staffId !== undefined ? up.staffId : row.user_staff_id,
              user_program_level:
                up?.programLevel !== undefined ? up.programLevel : row.user_program_level,
              user_year_of_study:
                up?.yearOfStudy !== undefined ? up.yearOfStudy : row.user_year_of_study,
              user_roll_number:
                up?.rollNumber !== undefined ? up.rollNumber : row.user_roll_number,
              user_base_role: up?.baseRole ?? row.user_base_role,
              user_department_id:
                up?.departmentId !== undefined
                  ? up.departmentId
                  : event.departmentId !== undefined
                    ? event.departmentId
                    : row.user_department_id,
              user_department_name:
                up?.departmentName !== undefined
                  ? up.departmentName
                  : event.departmentName !== undefined
                    ? event.departmentName
                    : row.user_department_name,
            };
          })
        );
        patched = true;
      } else if (event.topic === "communities" && event.communityId) {
        assignmentsReqSeqRef.current += 1;
        const cid = event.communityId;
        if (event.deleted) {
          setAssignments((prev) => {
            const byUser = new Map<string, RoleAssignment[]>();
            for (const row of prev) {
              const list = byUser.get(row.user_id);
              if (list) list.push(row);
              else byUser.set(row.user_id, [row]);
            }
            const next: RoleAssignment[] = [];
            byUser.forEach((rows) => {
              const updatedRows = rows.map((row) =>
                row.user_department_id === cid
                  ? { ...row, user_department_id: null, user_department_name: "" }
                  : row
              );
              const kept = updatedRows.filter(
                (row) => !(row.scope_type === "community" && row.scope_id === cid)
              );
              if (kept.length > 0) {
                next.push(...kept);
              } else {
                const base = updatedRows[0];
                next.push({
                  ...base,
                  id: null,
                  has_role: false,
                  role_id: null,
                  role_slug: null,
                  role_name: null,
                  role_rank: null,
                  scope_type: null,
                  scope_id: null,
                  community_name: null,
                });
              }
            });
            return next;
          });
        } else if (event.communityName !== undefined) {
          setAssignments((prev) =>
            prev.map((row) => {
              const nextDeptName =
                row.user_department_id === cid
                  ? event.communityName ?? row.user_department_name
                  : row.user_department_name;
              const nextCommName =
                row.scope_type === "community" && row.scope_id === cid
                  ? event.communityName ?? row.community_name
                  : row.community_name;
              if (
                nextDeptName === row.user_department_name &&
                nextCommName === row.community_name
              ) {
                return row;
              }
              return {
                ...row,
                user_department_name: nextDeptName,
                community_name: nextCommName,
              };
            })
          );
        }
        patched = true;
      }

      if (event.source !== "RolesManager" || event.fromBroadcast) {
        if (event.topic === "roles") {
          void loadRolesData({ includeAssignments: true });
        } else if (patched || event.topic === "users" || event.topic === "communities" || event.topic === "auth") {
          void loadAssignmentsData();
        }
      }
    },
    { enabled: !authLoading && Boolean(user) && hasRoleAccess }
  );

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  useEffect(() => {
    if (!assignModalOpen || assignMode !== "email") return;
    if (isAssigningClubLead || isAssigningGlobalRole) return;
    if (assignCommunityOverridden) return;

    if (isAssigningDeptRole) {
      const deptId = matchedAssignUser
        ? resolveUserDepartmentCommunityId(
            matchedAssignUser,
            assignDeptCommunities
          ) ?? ""
        : "";
      if (assignCommunityId !== deptId) {
        setAssignCommunityId(deptId);
      }
      return;
    }

    if (effectiveAssignScopeType === "community" && matchedAssignUser) {
      const commId = resolveUserDepartmentCommunityId(
        matchedAssignUser,
        scopedAssignCommunities
      );
      if (commId && assignCommunityId !== commId) {
        setAssignCommunityId(commId);
      }
    }
  }, [
    assignModalOpen,
    assignMode,
    matchedAssignUser,
    isAssigningClubLead,
    isAssigningGlobalRole,
    isAssigningDeptRole,
    assignCommunityOverridden,
    effectiveAssignScopeType,
    assignCommunityId,
    assignDeptCommunities,
    scopedAssignCommunities,
  ]);

  useEffect(() => {
    if (!assignModalOpen) return;
    if (isAssigningGlobalRole) {
      if (assignScopeType !== "global") {
        setAssignScopeType("global");
      }
      if (assignCommunityId !== "") {
        setAssignCommunityId("");
      }
      return;
    }
    if (isAssigningClubLead) {
      if (assignScopeType !== "community") {
        setAssignScopeType("community");
      }
      if (assignClubCommunities.length === 0) {
        if (assignCommunityId !== "") {
          setAssignCommunityId("");
        }
      } else if (!assignClubCommunities.some((c) => c.id === assignCommunityId)) {
        setAssignCommunityId(assignClubCommunities[0].id);
      }
      return;
    }
    if (isAssigningDeptRole) {
      if (assignScopeType !== "community") {
        setAssignScopeType("community");
      }
      if (isDeptSelectLocked && assignDeptCommunities[0]) {
        if (assignCommunityId !== assignDeptCommunities[0].id) {
          setAssignCommunityId(assignDeptCommunities[0].id);
        }
        return;
      }
      if (
        assignCommunityId !== "" &&
        !assignDeptCommunities.some((c) => c.id === assignCommunityId)
      ) {
        const fallbackDeptId =
          resolveUserDepartmentCommunityId(
            matchedAssignUser,
            assignDeptCommunities
          ) ?? "";
        setAssignCommunityId(fallbackDeptId);
      }
      return;
    }
    if (isAssigningCommunityRole) {
      if (assignScopeType !== "community") {
        setAssignScopeType("community");
      }
      if (
        assignCommunityId !== "" &&
        !scopedAssignCommunities.some((c) => c.id === assignCommunityId)
      ) {
        const fallbackId =
          resolveUserDepartmentCommunityId(
            matchedAssignUser,
            scopedAssignCommunities
          ) ?? "";
        setAssignCommunityId(fallbackId);
      }
      return;
    }
    if (assignScopeType === "community") {
      if (scopedAssignCommunities.length === 0) {
        if (assignCommunityId !== "") {
          setAssignCommunityId("");
        }
      } else if (!scopedAssignCommunities.some((c) => c.id === assignCommunityId)) {
        const fallbackId =
          resolveUserDepartmentCommunityId(
            matchedAssignUser,
            scopedAssignCommunities
          ) ??
          scopedAssignCommunities.find((c) => c.kind === "department")?.id ??
          scopedAssignCommunities[0].id;
        setAssignCommunityId(fallbackId);
      }
    }
  }, [
    assignModalOpen,
    isAssigningGlobalRole,
    isAssigningClubLead,
    isAssigningDeptRole,
    isAssigningCommunityRole,
    isDeptSelectLocked,
    assignScopeType,
    assignCommunityId,
    assignClubCommunities,
    assignDeptCommunities,
    scopedAssignCommunities,
    matchedAssignUser,
  ]);

  if (authLoading) {
    return <RolesManagerSkeleton />;
  }

  if (!user || !hasRoleAccess) {
    return (
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Roles &amp; Access
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage built-in and custom RBAC roles, permission grants, and scoped user role
            assignments.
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
            {!user ? (
              "Sign in with an authorized account that has role management permissions to access RBAC roles and assignments."
            ) : (
              <>
                Your account needs the{" "}
                <code className="font-mono text-mono-sm">roles.manage</code>,{" "}
                <code className="font-mono text-mono-sm">users.view_all</code>, or{" "}
                <code className="font-mono text-mono-sm">users.view_department</code>{" "}
                permission to view this page.
              </>
            )}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {!user ? (
              <Link
                href="/register?mode=login&next=/roles"
                className="inline-flex items-center min-h-[40px] px-5 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors"
              >
                Sign In
              </Link>
            ) : (
              <>
                <Link
                  href="/dashboard"
                  className="inline-flex items-center min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface hover:border-primary hover:text-primary transition-colors"
                >
                  Back to Dashboard
                </Link>
                {hasCommunityAccess && (
                  <Link
                    href="/communities"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-primary hover:border-primary transition-colors"
                  >
                    <Users className="w-4 h-4" aria-hidden="true" />
                    <span>Communities</span>
                  </Link>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    );
  }

  const openCreateRoleModal = () => {
    setEditingRole(null);
    setRoleName("");
    setRoleSlug("");
    setRoleRank(Math.min(10, maxAssignableRank));
    setRolePermissions({});
    setRoleModalOpen(true);
  };

  const openEditRoleModal = (role: Role) => {
    setEditingRole(role);
    setRoleName(role.name);
    setRoleSlug(role.slug);
    setRoleRank(role.rank);
    setRolePermissions({ ...(role.permissions_json || {}) });
    setRoleModalOpen(true);
  };

  const openAssignRoleModal = (presetRoleId?: string) => {
    const allowedPreset =
      presetRoleId && assignableRoles.some((r) => r.id === presetRoleId)
        ? presetRoleId
        : assignableRoles[0]?.id || "";
    const presetRole = roles.find((r) => r.id === allowedPreset);
    const defaults = computeDefaultScope(presetRole, null, null);
    setAssignMode("email");
    setAssignTargetUser(null);
    setAssignRoleId(allowedPreset);
    setAssignUserEmail("");
    setAssignCommunityOverridden(false);
    setAssignScopeType(defaults.scopeType);
    setAssignCommunityId(defaults.communityId);
    setAssignModalOpen(true);
  };

  const openAddRoleForUserModal = (target: GroupedUser) => {
    if (assignableRoles.length === 0) return;
    const defaultRoleId =
      !target.hasRole
        ? assignableRoles.find((r) => r.slug === "student")?.id ||
          assignableRoles[0]?.id ||
          ""
        : assignableRoles[0]?.id || "";
    const defaultRole = roles.find((r) => r.id === defaultRoleId);
    const defaults = computeDefaultScope(defaultRole, target, null);
    setAssignMode("single");
    setAssignTargetUser(target);
    setAssignRoleId(defaultRoleId);
    setAssignUserEmail(target.email);
    setAssignCommunityOverridden(false);
    setAssignScopeType(defaults.scopeType);
    setAssignCommunityId(defaults.communityId);
    setAssignModalOpen(true);
  };

  const openAddRoleBulkModal = () => {
    if (selectedAddableUserIds.length === 0 || assignableRoles.length === 0) return;
    const defaultRole = assignableRoles[0];
    const addable = selectedUsers.filter(canAddRoleToUser);
    const resolvedDepts = addable.map((u) =>
      resolveUserDepartmentCommunityId(u, baseAssignCommunities)
    );
    const sharedDeptId =
      resolvedDepts[0] && resolvedDepts.every((id) => id === resolvedDepts[0])
        ? resolvedDepts[0]
        : null;
    const defaults = computeDefaultScope(defaultRole, null, sharedDeptId);
    setAssignMode("bulk");
    setAssignTargetUser(null);
    setAssignRoleId(defaultRole?.id || "");
    setAssignUserEmail("");
    setAssignCommunityOverridden(false);
    setAssignScopeType(defaults.scopeType);
    setAssignCommunityId(defaults.communityId);
    setAssignModalOpen(true);
  };

  const handleAssignRoleChange = (nextRoleId: string) => {
    setAssignRoleId(nextRoleId);
    setAssignCommunityOverridden(false);
    const nextRole = roles.find((r) => r.id === nextRoleId);
    const defaults = computeDefaultScope(
      nextRole,
      matchedAssignUser,
      assignMode === "bulk" ? bulkSharedDepartmentId : null
    );
    setAssignScopeType(defaults.scopeType);
    setAssignCommunityId(defaults.communityId);
  };

  const handleSaveRole = async (e: FormEvent) => {
    e.preventDefault();
    setSavingRole(true);
    setRoleError(null);
    setRoleNotice(null);
    try {
      let savedRoleId: string | undefined;
      if (editingRole) {
        const updated = await rolesApi.update(editingRole.id, {
          name: roleName.trim(),
          slug: roleSlug.trim() || undefined,
          rank: roleRank,
          permissions_json: rolePermissions,
        });
        savedRoleId = updated.id;
        setRoleNotice(`Updated role ${roleName.trim()}.`);
      } else {
        const created = await rolesApi.create({
          name: roleName.trim(),
          slug: roleSlug.trim() || undefined,
          rank: roleRank,
          permissions_json: rolePermissions,
        });
        savedRoleId = created.id;
        setRoleNotice(`Created role ${roleName.trim()}.`);
      }
      setRoleModalOpen(false);
      emitDataSync(["roles", "auth"], {
        source: "RolesManager",
        action: editingRole ? "update" : "create",
        roleId: savedRoleId,
      });
      await syncAfterRoleMutation();
    } catch (err) {
      setRoleError(err instanceof ApiError ? err.message : "Failed to save role.");
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role: Role) => {
    setRoleError(null);
    setRoleNotice(null);
    try {
      await rolesApi.delete(role.id);
      setRoleNotice(`Deleted role ${role.name}.`);
      emitDataSync(["roles", "users", "auth"], {
        source: "RolesManager",
        action: "delete",
        roleId: role.id,
        deleted: true,
      });
      await syncAfterRoleMutation();
    } catch (err) {
      setRoleError(err instanceof ApiError ? err.message : "Failed to delete role.");
    }
  };

  const handleAssignRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignRoleId) return;
    if (effectiveAssignScopeType === "community" && !assignCommunityId) return;
    setSavingAssign(true);
    setUserError(null);
    setUserNotice(null);
    const scopePayload = {
      role_id: assignRoleId,
      scope_type: effectiveAssignScopeType,
      scope_id:
        effectiveAssignScopeType === "community" ? assignCommunityId || null : null,
    };
    const syncedCommunityId =
      effectiveAssignScopeType === "community"
        ? assignCommunityId || undefined
        : undefined;
    try {
      if (assignMode === "bulk") {
        const res = await rolesApi.bulkAction({
          action: "add_role",
          user_ids: selectedAddableUserIds,
          ...scopePayload,
        });
        setUserNotice(res.detail);
        if (res.failed_count > 0) {
          const firstFail = res.results.find((r) => r.status === "failed");
          if (firstFail?.reason) {
            setUserError(`${res.failed_count} failed: ${firstFail.reason}`);
          }
        }
        setSelectedUserIds(new Set());
        setAssignModalOpen(false);
        emitDataSync(["roles", "users", "auth"], {
          source: "RolesManager",
          action: "bulk",
          userIds: selectedAddableUserIds,
          roleId: assignRoleId,
          communityId: syncedCommunityId,
        });
      } else if (assignMode === "single" && assignTargetUser) {
        assignmentsReqSeqRef.current += 1;
        const created = await rolesApi.assign({
          user_id: assignTargetUser.userId,
          ...scopePayload,
        });
        setAssignments((prev) => {
          const withoutPlaceholder = prev.filter(
            (item) => !(item.user_id === created.user_id && !isRowAssigned(item))
          );
          const exists = withoutPlaceholder.some(
            (item) => item.id && item.id === created.id
          );
          return exists ? withoutPlaceholder : [created, ...withoutPlaceholder];
        });
        setUserNotice(
          `Added ${created.role_name || "role"} to ${assignTargetUser.fullName}.`
        );
        setAssignModalOpen(false);
        emitDataSync(["roles", "users", "auth"], {
          source: "RolesManager",
          action: "assign",
          userId: created.user_id,
          assignmentId: created.id ?? undefined,
          roleId: assignRoleId,
          communityId: syncedCommunityId,
        });
      } else {
        assignmentsReqSeqRef.current += 1;
        const created = await rolesApi.assign({
          user_email: assignUserEmail.trim(),
          ...scopePayload,
        });
        setAssignments((prev) => {
          const withoutPlaceholder = prev.filter(
            (item) => !(item.user_id === created.user_id && !isRowAssigned(item))
          );
          const exists = withoutPlaceholder.some(
            (item) => item.id && item.id === created.id
          );
          return exists ? withoutPlaceholder : [created, ...withoutPlaceholder];
        });
        setUserNotice(`Assigned role to ${assignUserEmail.trim()}.`);
        setAssignModalOpen(false);
        emitDataSync(["roles", "users", "auth"], {
          source: "RolesManager",
          action: "assign",
          userId: created.user_id,
          assignmentId: created.id ?? undefined,
          roleId: assignRoleId,
          communityId: syncedCommunityId,
        });
      }
      await syncAfterAssignmentMutation();
    } catch (err) {
      setUserError(err instanceof ApiError ? err.message : "Failed to assign role.");
    } finally {
      setSavingAssign(false);
    }
  };

  const handleRevokeAssignment = async (assignment: RoleAssignment) => {
    if (!assignment.id) return;
    setRevokingAssignmentId(assignment.id);
    setUserError(null);
    setUserNotice(null);
    try {
      await rolesApi.revoke(assignment.id);
      assignmentsReqSeqRef.current += 1;
      setAssignments((prev) => {
        const userRows = prev.filter((item) => item.user_id === assignment.user_id);
        if (userRows.length <= 1) {
          return prev.map((item) =>
            item.id === assignment.id
              ? {
                  ...item,
                  id: null,
                  has_role: false,
                  role_id: null,
                  role_slug: null,
                  role_name: null,
                  role_rank: null,
                  scope_type: null,
                  scope_id: null,
                  community_name: null,
                }
              : item
          );
        }
        return prev.filter((item) => item.id !== assignment.id);
      });
      setUserNotice(
        `Removed ${assignment.role_name || "role"} from ${assignment.user_full_name}.`
      );
      emitDataSync(["roles", "users", "auth"], {
        source: "RolesManager",
        action: "revoke",
        userId: assignment.user_id,
        assignmentId: assignment.id,
        roleId: assignment.role_id ?? undefined,
        communityId: assignment.scope_id ?? undefined,
      });
      await syncAfterAssignmentMutation();
    } catch (err) {
      setUserError(
        err instanceof ApiError ? err.message : "Failed to remove role assignment."
      );
    } finally {
      setRevokingAssignmentId(null);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deleteUserTarget) return;
    setDeletingAccount(true);
    setUserError(null);
    setUserNotice(null);
    try {
      const target = deleteUserTarget;
      const res = await accountsApi.delete(target.userId);
      setUserNotice(res.detail || `Deleted account ${target.fullName}.`);
      setDeleteUserTarget(null);
      if (inspectedUserId === target.userId) {
        setInspectedUserId(null);
      }
      assignmentsReqSeqRef.current += 1;
      setAssignments((prev) => prev.filter((a) => a.user_id !== target.userId));
      setSelectedUserIds((prev) => {
        if (!prev.has(target.userId)) return prev;
        const next = new Set(prev);
        next.delete(target.userId);
        return next;
      });
      emitDataSync(["users", "roles", "events"], {
        source: "RolesManager",
        action: "delete",
        userId: target.userId,
        deleted: true,
      });
      await syncAfterAssignmentMutation();
    } catch (err) {
      setUserError(
        err instanceof ApiError ? err.message : "Failed to delete user account."
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleBulkUnassign = async () => {
    if (selectedModifiableAssignmentIds.length === 0) return;
    setBulkBusy(true);
    setUserError(null);
    setUserNotice(null);
    try {
      const affectedUserIds = Array.from(
        new Set(
          assignments
            .filter((a) => a.id && selectedModifiableAssignmentIds.includes(a.id))
            .map((a) => a.user_id)
        )
      );
      const res = await rolesApi.bulkAction({
        action: "unassign",
        assignment_ids: selectedModifiableAssignmentIds,
      });
      setUserNotice(res.detail);
      if (res.failed_count > 0) {
        const firstFail = res.results.find((r) => r.status === "failed");
        if (firstFail?.reason) setUserError(`${res.failed_count} failed: ${firstFail.reason}`);
      }
      setSelectedUserIds(new Set());
      emitDataSync(["roles", "users", "auth"], {
        source: "RolesManager",
        action: "bulk",
        userIds: affectedUserIds,
      });
      await syncAfterAssignmentMutation();
    } catch (err) {
      setUserError(
        err instanceof ApiError ? err.message : "Failed to remove selected roles."
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedDeletableUsers.length === 0) return;
    setBulkBusy(true);
    setUserError(null);
    setUserNotice(null);
    try {
      const deletedUserIds = new Set(selectedDeletableUsers.map((u) => u.userId));
      const res = await rolesApi.bulkAction({
        action: "delete_accounts",
        user_ids: Array.from(deletedUserIds),
      });
      setUserNotice(res.detail);
      if (res.failed_count > 0) {
        const firstFail = res.results.find((r) => r.status === "failed");
        if (firstFail?.reason) setUserError(`${res.failed_count} failed: ${firstFail.reason}`);
      }
      setBulkDeleteModalOpen(false);
      if (res.failed_count === 0) {
        assignmentsReqSeqRef.current += 1;
        setAssignments((prev) => prev.filter((a) => !deletedUserIds.has(a.user_id)));
        if (inspectedUserId && deletedUserIds.has(inspectedUserId)) {
          setInspectedUserId(null);
        }
      }
      setSelectedUserIds(new Set());
      emitDataSync(["users", "roles", "events"], {
        source: "RolesManager",
        action: "delete",
        userIds: Array.from(deletedUserIds),
        deleted: true,
      });
      await syncAfterAssignmentMutation();
    } catch (err) {
      setUserError(
        err instanceof ApiError ? err.message : "Failed to delete selected accounts."
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelectUser = (userId: string) => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedUserIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleSelectableUsers.forEach((u) => next.delete(u.userId));
      } else {
        visibleSelectableUsers.forEach((u) => next.add(u.userId));
      }
      return next;
    });
  };

  const togglePermission = (perm: string) => {
    setRolePermissions((prev) => ({
      ...prev,
      [perm]: !prev[perm],
    }));
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            {canManageRolesPerm ? "Roles & Access" : "Users"}
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            {canManageRolesPerm
              ? "Manage built-in and custom RBAC roles, permission grants, and scoped user role assignments."
              : viewsAllUsers
                ? "Browse all campus users and their role assignments (read-only)."
                : "Browse users in your department and their role assignments (read-only)."}
          </p>
        </div>

        {canEditRoles && (
          <button
            type="button"
            onClick={openCreateRoleModal}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Role</span>
          </button>
        )}
      </header>

      <div className="flex flex-col gap-6">
        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-headline text-headline-sm text-on-surface">
              RBAC Roles (Built-in &amp; Custom)
            </h2>
            <div className="flex items-center gap-2">
              {refreshingRoles && (
                <span
                  aria-live="polite"
                  className="font-body text-body-sm text-on-surface-muted"
                >
                  Updating…
                </span>
              )}
              <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                {roles.length} {roles.length === 1 ? "role" : "roles"}
              </span>
              {!canEditRoles && (
                <span className="px-2 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle font-label text-[11px] text-on-surface-secondary">
                  Read-only
                </span>
              )}
              {canManageRolesPerm && assignableRoles.length > 0 && (
                <button
                  type="button"
                  onClick={() => openAssignRoleModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Assign Role</span>
                </button>
              )}
            </div>
          </div>

          {(roleError || roleNotice) && (
            <div className="px-5 py-3 border-b border-border-subtle flex flex-col gap-2 bg-surface/40">
              {roleError && (
                <div
                  role="alert"
                  className="px-4 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
                >
                  <span className="min-w-0">{roleError}</span>
                  <button
                    type="button"
                    aria-label="Dismiss role error"
                    onClick={() => setRoleError(null)}
                    className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              {roleNotice && (
                <div
                  role="status"
                  className="px-4 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-start justify-between gap-2"
                >
                  <span className="min-w-0">{roleNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss role notice"
                    onClick={() => setRoleNotice(null)}
                    className="p-0.5 rounded hover:bg-status-live/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          {loadingRoles && roles.length === 0 ? (
            <RolesTableSkeleton />
          ) : roles.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No roles found. Click <strong>Add Role</strong> to create a custom global or
              community role (e.g., Principal, HOD, Teacher-in-Charge).
            </div>
          ) : (
            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[680px] md:min-w-0 md:table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 px-5">Role</th>
                    <th className="py-2.5 px-4 md:w-20">Rank</th>
                    <th className="py-2.5 px-4 md:w-28">Type</th>
                    <th className="py-2.5 px-4 md:w-44">Enabled Permissions</th>
                    <th className="py-2.5 px-5 md:w-56 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {roles.map((role) => {
                    const enabledCount = Object.values(role.permissions_json || {}).filter(
                      Boolean
                    ).length;
                    const editable = canManageTargetRole();
                    return (
                      <tr key={role.id}>
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-8 h-8 rounded bg-primary-container text-primary flex items-center justify-center shrink-0">
                              <Shield className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-on-surface truncate">
                                {role.name}
                              </div>
                              <div className="font-mono text-[11px] text-on-surface-muted truncate">
                                {role.slug}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-mono-sm text-on-surface-secondary tabular-nums">
                          {role.rank}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-sm font-label text-label-sm ${
                              role.is_custom
                                ? "bg-primary-container text-primary"
                                : "bg-surface-subtle text-on-surface-secondary"
                            }`}
                          >
                            {role.is_custom ? "Custom" : "Built-in"}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-on-surface-secondary tabular-nums">
                          {enabledCount} {enabledCount === 1 ? "permission" : "permissions"}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {editable ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditRoleModal(role)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary"
                              >
                                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Edit</span>
                              </button>
                              {role.is_custom && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRole(role)}
                                  aria-label={`Delete ${role.name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-status-danger hover:border-status-danger/40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="font-label text-label-sm text-on-surface-muted">
                              Read-only
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h2 className="font-headline text-headline-sm text-on-surface">
                Users
              </h2>
              <span
                className={`px-2 py-0.5 rounded-sm border font-label text-[11px] shrink-0 ${
                  isCampusWideUserDirectory
                    ? "bg-surface-subtle border-border-subtle text-on-surface-secondary"
                    : "bg-primary-container/60 border-primary/20 text-primary"
                }`}
              >
                {isCampusWideUserDirectory
                  ? "All Departments"
                  : `Department: ${scopedDepartmentLabel}`}
              </span>
              {!canManageRolesPerm && (
                <span className="px-2 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle font-label text-[11px] text-on-surface-secondary shrink-0">
                  Read-only
                </span>
              )}
              {refreshingAssignments && (
                <span
                  aria-live="polite"
                  className="font-body text-body-sm text-on-surface-muted shrink-0"
                >
                  Updating…
                </span>
              )}
              <span className="font-body text-body-sm text-on-surface-muted tabular-nums shrink-0">
                {isInitialUsersLoading
                  ? "—"
                  : hasActiveFilters
                    ? `${filteredUsers.length} of ${totalUsersCount} ${
                        totalUsersCount === 1 ? "user" : "users"
                      }`
                    : `${totalUsersCount} ${totalUsersCount === 1 ? "user" : "users"}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end">
              <select
                value={selectedRoleFilter}
                onChange={(e) => setSelectedRoleFilter(e.target.value)}
                aria-label="Filter users by role"
                className="h-9 px-3 rounded glass-input font-body text-body-sm text-on-surface w-full sm:w-auto sm:min-w-[140px] max-w-full"
              >
                <option value="all">All Roles</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>

              {isCampusWideUserDirectory && (
                <select
                  value={selectedDepartmentFilter}
                  onChange={(e) => setSelectedDepartmentFilter(e.target.value)}
                  aria-label="Filter users by department"
                  className="h-9 px-3 rounded glass-input font-body text-body-sm text-on-surface w-full sm:w-auto sm:min-w-[160px] max-w-full"
                >
                  <option value="all">All Departments</option>
                  {departmentFilterOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <div className="relative w-full sm:w-64 lg:w-72">
                <Search
                  className="w-4 h-4 stroke-[2] text-on-surface-secondary z-10 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  ref={userSearchInputRef}
                  type="search"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Search name, email, role, or dept..."
                  aria-label="Search users"
                  className="w-full h-9 pl-9 pr-8 rounded glass-input font-body text-body-sm text-on-surface placeholder:text-on-surface-muted [&::-webkit-search-cancel-button]:hidden"
                />
                {isSearchFiltered && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setUserSearchQuery("");
                      userSearchInputRef.current?.focus();
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface-subtle/70 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex items-center gap-1 h-9 px-2.5 rounded font-label text-label-sm text-primary hover:bg-primary-container/50 hover:underline whitespace-nowrap shrink-0 transition-colors"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear filters</span>
                </button>
              )}

              <button
                type="button"
                disabled={refreshingAssignments || loadingAssignments}
                onClick={() => void handleRefreshUsers()}
                aria-label="Refresh users"
                title="Refresh users"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshingAssignments ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                disabled={isInitialUsersLoading || filteredUsers.length === 0}
                onClick={handleExportFilteredUsers}
                aria-label={
                  filteredUsers.length === 0
                    ? "No users to export"
                    : `Export ${filteredUsers.length} filtered ${
                        filteredUsers.length === 1 ? "user" : "users"
                      } to CSV`
                }
                title={
                  filteredUsers.length === 0
                    ? "No users to export"
                    : `Export ${filteredUsers.length} ${
                        filteredUsers.length === 1 ? "user" : "users"
                      } as CSV`
                }
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export</span>
              </button>
            </div>
          </div>

          {(userError || userNotice) && (
            <div className="px-5 py-3 border-b border-border-subtle flex flex-col gap-2 bg-surface/40">
              {userError && (
                <div
                  role="alert"
                  className="px-4 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
                >
                  <span className="min-w-0">{userError}</span>
                  <button
                    type="button"
                    aria-label="Dismiss user error"
                    onClick={() => setUserError(null)}
                    className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              {userNotice && (
                <div
                  role="status"
                  className="px-4 py-2.5 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm flex items-start justify-between gap-2"
                >
                  <span className="min-w-0">{userNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss user notice"
                    onClick={() => setUserNotice(null)}
                    className="p-0.5 rounded hover:bg-status-live/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          {canManageRolesPerm && selectedCount > 0 && (
            <div
              role="region"
              aria-label="Bulk role actions"
              className="px-5 py-3 border-b border-border-subtle bg-primary-container/35 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex flex-wrap items-center gap-2 font-body text-body-sm text-on-surface">
                <span className="font-semibold tabular-nums">
                  {selectedCount} {selectedCount === 1 ? "user" : "users"} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedUserIds(new Set())}
                  className="ml-1 font-label text-label-sm text-primary hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={
                    bulkBusy ||
                    selectedAddableUserIds.length === 0 ||
                    assignableRoles.length === 0
                  }
                  onClick={openAddRoleBulkModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Role</span>
                </button>
                <button
                  type="button"
                  disabled={bulkBusy || selectedModifiableAssignmentIds.length === 0}
                  onClick={handleBulkUnassign}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove Role</span>
                </button>
                {canDeleteAccountUsers && (
                  <button
                    type="button"
                    disabled={bulkBusy || selectedDeletableUsers.length === 0}
                    title={
                      selectedDeletableUsers.length === 0
                        ? "You cannot delete the selected account(s)"
                        : undefined
                    }
                    onClick={() => setBulkDeleteModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-status-danger text-white hover:opacity-90 font-label text-label-sm disabled:opacity-50"
                  >
                    <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Delete Accounts</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {isInitialUsersLoading ? (
            <UsersTableSkeleton showCheckbox={canManageRolesPerm} />
          ) : groupedUsers.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No users found.
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="p-8 text-center flex flex-col items-center gap-2 font-body text-body-sm text-on-surface-muted">
              <span>No users match the selected filters.</span>
              <button
                type="button"
                onClick={() => {
                  clearAllFilters();
                  userSearchInputRef.current?.focus();
                }}
                className="font-label text-label-sm text-primary hover:underline"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    {canManageRolesPerm && (
                    <th className="py-2.5 pl-5 pr-2 w-10">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all visible users"
                        checked={allVisibleSelected}
                        disabled={visibleSelectableUsers.length === 0}
                        onChange={toggleSelectAllVisible}
                        className="rounded border-border-strong text-primary focus:ring-primary"
                      />
                    </th>)}
                    <th className={`py-2.5 ${canManageRolesPerm ? "px-3" : "pl-5 pr-3"}`}>User</th>
                    <th className="py-2.5 px-4">Roles</th>
                    <th className="py-2.5 px-4">Department</th>
                    <th className="py-2.5 px-5 text-right w-36">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {filteredUsers.map((u) => {
                    const selectable = isUserSelectable(u);
                    const isSelf = u.userId === user?.id;
                    const isChecked = selectedUserIds.has(u.userId);
                    const isInspected = inspectedUserId === u.userId;
                    const visibleRoles = u.roleAssignments.slice(0, 3);
                    const hiddenRolesCount = Math.max(
                      0,
                      u.roleAssignments.length - visibleRoles.length
                    );
                    const accountTypeLabel = formatAccountTypeLabel(u.accountType);
                    return (
                      <tr
                        key={u.userId}
                        onClick={() => setInspectedUserId(u.userId)}
                        className={`cursor-pointer transition-colors ${
                          isInspected
                            ? "bg-primary-container/35"
                            : isChecked
                              ? "bg-primary-container/20 hover:bg-primary-container/30"
                              : "hover:bg-surface-subtle/45"
                        }`}
                      >
                        {canManageRolesPerm && (
                        <td
                          className="py-3 pl-5 pr-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${u.fullName}`}
                            checked={isChecked}
                            disabled={!selectable}
                            onChange={() => toggleSelectUser(u.userId)}
                            className="rounded border-border-strong text-primary focus:ring-primary disabled:opacity-40"
                          />
                        </td>)}
                        <td className={`py-3 ${canManageRolesPerm ? "px-3" : "pl-5 pr-3"}`}>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserRowAvatar
                              fullName={u.fullName}
                              email={u.email}
                              avatarUrl={u.avatarUrl}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-medium text-on-surface truncate">
                                  {u.fullName}
                                </span>
                                {isSelf && (
                                  <span className="px-1.5 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle text-[10px] font-label text-on-surface-secondary shrink-0">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-on-surface-muted truncate">
                                {u.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {u.hasRole ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {visibleRoles.map((a) => {
                                const scopeLabel = formatScopeLabel(a);
                                const chipSuffix = getRoleChipSuffix(a, u);
                                return (
                                  <span
                                    key={a.id ?? `${a.role_id}-${scopeLabel}`}
                                    title={
                                      a.role_rank !== null
                                        ? `${a.role_name} · ${scopeLabel} (Rank ${a.role_rank})`
                                        : `${a.role_name} · ${scopeLabel}`
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-primary-container/70 border border-border-subtle text-on-surface text-[12px] font-medium whitespace-nowrap"
                                  >
                                    <span>{a.role_name}</span>
                                    {chipSuffix && (
                                      <span className="text-on-surface-muted font-normal">
                                        · {chipSuffix}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                              {hiddenRolesCount > 0 && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle text-on-surface-secondary font-label text-[11px] tabular-nums whitespace-nowrap">
                                  +{hiddenRolesCount} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-status-warning-bg border border-status-warning/25 text-status-warning font-label text-label-sm">
                              No Role
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-on-surface-secondary truncate">
                            {u.departmentName || "—"}
                          </div>
                          {accountTypeLabel !== "—" && (
                            <div className="text-[11px] text-on-surface-muted">
                              {accountTypeLabel}
                            </div>
                          )}
                        </td>
                        <td
                          className="py-3 px-5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`View details for ${u.fullName}`}
                              onClick={() => setInspectedUserId(u.userId)}
                              className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded hover:bg-surface-subtle font-label text-label-sm text-on-surface-secondary hover:text-primary transition-colors"
                            >
                              <span>Details</span>
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            {canDeleteAccountUsers && (
                              <button
                                type="button"
                                disabled={!canDeleteTargetUser(u)}
                                title={
                                  getDeleteBlockedReason(u) ??
                                  `Delete account ${u.email}`
                                }
                                aria-label={`Delete account ${u.fullName}`}
                                onClick={() => setDeleteUserTarget(u)}
                                className="inline-flex items-center justify-center p-1.5 rounded glass-input text-status-danger hover:border-status-danger/40 disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Create / Edit Role Modal */}
      <AdminModal
        open={roleModalOpen}
        title={editingRole ? "Edit Role" : "Add Role"}
        closeLabel="Close role modal"
        onClose={() => setRoleModalOpen(false)}
      >
        <form onSubmit={handleSaveRole} className="flex flex-col gap-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1 sm:col-span-1">
              <label className="font-label text-label-sm text-on-surface">Role Name</label>
              <input
                required
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                placeholder="e.g. Teacher-in-Charge"
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              />
            </div>
            <div className="flex flex-col gap-1 sm:col-span-1">
              <label className="font-label text-label-sm text-on-surface">Slug</label>
              <input
                value={roleSlug}
                onChange={(e) => setRoleSlug(e.target.value)}
                placeholder="auto-generated"
                className="h-10 px-3 rounded glass-input font-mono text-mono-sm"
              />
            </div>
            <div className="flex flex-col gap-1 sm:col-span-1">
              <label className="font-label text-label-sm text-on-surface">
                Rank (1–{maxAssignableRank})
              </label>
              <input
                required
                type="number"
                min={1}
                max={maxAssignableRank}
                value={roleRank}
                onChange={(e) => setRoleRank(Number(e.target.value))}
                className="h-10 px-3 rounded glass-input font-mono text-mono-sm tabular-nums"
              />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-on-surface">Permissions</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto p-3 rounded glass-subtle border border-border-subtle">
              {grantablePermissions.map((perm) => (
                <label
                  key={perm}
                  className="inline-flex items-start gap-2 font-mono text-[12px] text-on-surface-secondary cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(rolePermissions[perm])}
                    onChange={() => togglePermission(perm)}
                    className="mt-0.5 rounded border-border-strong text-primary focus:ring-primary shrink-0"
                  />
                  <span className="flex flex-col min-w-0">
                    <span className="truncate">{perm}</span>
                    {PERMISSION_DESCRIPTIONS[perm] && (
                      <span className="font-body text-[11px] text-on-surface-muted leading-snug">
                        {PERMISSION_DESCRIPTIONS[perm]}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRoleModalOpen(false)}
              className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRole}
              className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
            >
              {savingRole ? "Saving..." : "Save Role"}
            </button>
          </div>
        </form>
      </AdminModal>

      {/* Assign / Add Role Modal (Email, Single User, or Bulk Selected Users) */}
      <AdminModal
        open={assignModalOpen}
        title={
          assignMode === "bulk"
            ? "Add Role to Selected Users"
            : assignMode === "single"
              ? "Add Role to User"
              : "Assign Role to User"
        }
        subtitle={
          assignMode === "bulk"
            ? `Adding a role to ${selectedAddableUserIds.length} selected ${
                selectedAddableUserIds.length === 1 ? "user" : "users"
              }. Existing roles are kept.`
            : assignMode === "single" && assignTargetUser
              ? `${assignTargetUser.fullName} · ${assignTargetUser.email}`
              : undefined
        }
        closeLabel="Close assign role modal"
        onClose={() => setAssignModalOpen(false)}
      >
        <form onSubmit={handleAssignRole} className="flex flex-col gap-3.5">
          {assignMode === "single" && assignTargetUser && (
            <div className="px-3 py-2 rounded glass-subtle border border-border-subtle font-body text-body-sm text-on-surface-secondary">
              Current roles:{" "}
              {assignTargetUser.hasRole ? (
                <span className="text-on-surface font-medium">
                  {assignTargetUser.roleAssignments
                    .map((a) => `${a.role_name} (${formatScopeLabel(a)})`)
                    .join(", ")}
                </span>
              ) : (
                <strong className="text-status-warning">No Role</strong>
              )}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-on-surface">Role</label>
            <select
              required
              value={assignRoleId}
              onChange={(e) => handleAssignRoleChange(e.target.value)}
              className="h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              {assignableRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (Rank {r.rank})
                </option>
              ))}
            </select>
          </div>
          {assignMode === "email" && (
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">User Email</label>
              <input
                required
                type="email"
                value={assignUserEmail}
                onChange={(e) => setAssignUserEmail(e.target.value)}
                placeholder="faculty@example.com"
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              />
              {matchedAssignUser && (
                <p className="font-body text-[12px] text-on-surface-muted">
                  Matched: <span className="text-on-surface font-medium">{matchedAssignUser.fullName}</span> ·{" "}
                  {matchedAssignUser.departmentName || "No department"}
                </p>
              )}
            </div>
          )}
          {isAssigningGlobalRole ? (
            <p className="font-body text-[12px] text-on-surface-muted -mt-1">
              Campus-wide global access
            </p>
          ) : isAssigningClubLead ? (
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Club</label>
              <select
                required
                value={assignCommunityId}
                onChange={(e) => {
                  setAssignCommunityOverridden(true);
                  setAssignCommunityId(e.target.value);
                }}
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              >
                {assignClubCommunities.length > 0 ? (
                  assignClubCommunities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))
                ) : (
                  <option value="" disabled>
                    No clubs available
                  </option>
                )}
              </select>
              <p className="font-body text-[12px] text-on-surface-muted">
                Club Lead is restricted to student clubs only.
              </p>
            </div>
          ) : isAssigningDeptRole ? (
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">
                Department
              </label>
              <select
                required
                disabled={isDeptSelectLocked}
                value={assignCommunityId}
                onChange={(e) => {
                  setAssignCommunityOverridden(true);
                  setAssignCommunityId(e.target.value);
                }}
                className="h-10 px-3 rounded glass-input font-body text-body-sm disabled:opacity-75 disabled:cursor-not-allowed"
              >
                {assignDeptCommunities.length > 0 ? (
                  <>
                    {!isDeptSelectLocked && (
                      <option value="">Select a department...</option>
                    )}
                    {assignDeptCommunities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </>
                ) : (
                  <option value="" disabled>
                    No departments available
                  </option>
                )}
              </select>
              <p className="font-body text-[12px] text-on-surface-muted">
                {isDeptSelectLocked
                  ? "Locked to your department."
                  : "Defaults to the user's profile department when matched. You can change it above."}
              </p>
            </div>
          ) : isAssigningCommunityRole ? (
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">
                Department or Club
              </label>
              <select
                required
                value={assignCommunityId}
                onChange={(e) => {
                  setAssignCommunityOverridden(true);
                  setAssignCommunityId(e.target.value);
                }}
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              >
                <option value="">Select a department or club...</option>
                {assignDeptCommunities.length > 0 && (
                  <optgroup label="Departments">
                    {assignDeptCommunities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {assignClubCommunities.length > 0 && (
                  <optgroup label="Clubs">
                    {assignClubCommunities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          ) : showAssignScopeDropdown ? (
            <div
              className={
                assignScopeType === "community"
                  ? "grid grid-cols-1 sm:grid-cols-2 gap-3"
                  : "flex flex-col gap-1"
              }
            >
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface">Scope</label>
                <select
                  value={assignScopeType}
                  disabled={!canManageRolesGlobally}
                  onChange={(e) => {
                    const nextScope = e.target.value as "global" | "community";
                    setAssignScopeType(nextScope);
                    if (nextScope === "community" && !assignCommunityId) {
                      const fallbackId =
                        resolveUserDepartmentCommunityId(
                          matchedAssignUser,
                          scopedAssignCommunities
                        ) ??
                        scopedAssignCommunities.find((c) => c.kind === "department")
                          ?.id ??
                        scopedAssignCommunities[0]?.id ??
                        "";
                      setAssignCommunityId(fallbackId);
                    }
                  }}
                  className="h-10 px-3 rounded glass-input font-body text-body-sm disabled:opacity-70"
                >
                  {canManageRolesGlobally && (
                    <option value="global">Global (Campus-wide)</option>
                  )}
                  <option value="community">Community-scoped</option>
                </select>
              </div>
              {assignScopeType === "community" && (
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface">
                    Community
                  </label>
                  <select
                    required
                    value={assignCommunityId}
                    onChange={(e) => {
                      setAssignCommunityOverridden(true);
                      setAssignCommunityId(e.target.value);
                    }}
                    className="h-10 px-3 rounded glass-input font-body text-body-sm"
                  >
                    {assignDeptCommunities.length > 0 && (
                      <optgroup label="Departments">
                        {assignDeptCommunities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {assignClubCommunities.length > 0 && (
                      <optgroup label="Clubs">
                        {assignClubCommunities.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {assignDeptCommunities.length === 0 &&
                      assignClubCommunities.length === 0 && (
                        <option value="" disabled>
                          No communities available
                        </option>
                      )}
                  </select>
                </div>
              )}
            </div>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssignModalOpen(false)}
              className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                savingAssign ||
                (effectiveAssignScopeType === "community" && !assignCommunityId)
              }
              className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
            >
              {savingAssign
                ? assignMode === "email"
                  ? "Assigning..."
                  : "Adding..."
                : assignMode === "email"
                  ? "Assign Role"
                  : "Add Role"}
            </button>
          </div>
        </form>
      </AdminModal>

      {/* Delete Single Account Confirmation Modal */}
      <AdminModal
        open={Boolean(deleteUserTarget)}
        title="Delete User Account"
        subtitle="This action permanently removes the account and cannot be undone."
        closeLabel="Close delete account modal"
        onClose={() => {
          if (!deletingAccount) setDeleteUserTarget(null);
        }}
      >
        {deleteUserTarget && (
          <div className="flex flex-col gap-4">
            <div className="p-3.5 rounded bg-status-danger-bg border border-status-danger/25 flex items-start gap-2.5 text-status-danger font-body text-body-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Unlike <strong>Remove Role</strong>, this permanently deletes the user
                account, role assignments, registrations, and notifications. Events created
                by this user will be reassigned to your account.
              </span>
            </div>

            <dl className="divide-y divide-border-footer rounded glass-subtle border border-border-subtle px-4 py-1 font-body text-body-sm">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Name</dt>
                <dd className="font-medium text-on-surface text-right">
                  {deleteUserTarget.fullName}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Email</dt>
                <dd className="font-mono text-mono-sm text-on-surface text-right">
                  {deleteUserTarget.email}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">
                  {deleteUserTarget.roleAssignments.length > 1
                    ? "Current Roles"
                    : "Current Role"}
                </dt>
                <dd className="font-medium text-on-surface text-right">
                  {deleteUserTarget.hasRole ? (
                    deleteUserTarget.roleAssignments
                      .map((a) => `${a.role_name} (${formatScopeLabel(a)})`)
                      .join(", ")
                  ) : (
                    <span className="text-status-warning">No Role</span>
                  )}
                </dd>
              </div>
            </dl>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setDeleteUserTarget(null)}
                className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleConfirmDeleteAccount}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-status-danger text-white hover:opacity-90 font-label text-label-sm disabled:opacity-60"
              >
                <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{deletingAccount ? "Deleting..." : "Delete Account"}</span>
              </button>
            </div>
          </div>
        )}
      </AdminModal>

      {/* Bulk Delete Accounts Confirmation Modal */}
      <AdminModal
        open={bulkDeleteModalOpen}
        title="Delete Selected Accounts"
        subtitle="Permanent bulk account deletion — this cannot be undone."
        closeLabel="Close bulk delete modal"
        onClose={() => {
          if (!bulkBusy) setBulkDeleteModalOpen(false);
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="p-3.5 rounded bg-status-danger-bg border border-status-danger/25 flex items-start gap-2.5 text-status-danger font-body text-body-sm">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              You are about to permanently delete{" "}
              <strong className="tabular-nums">{selectedDeletableUsers.length}</strong>{" "}
              user {selectedDeletableUsers.length === 1 ? "account" : "accounts"}. Events
              created by these users will be reassigned to your account.
            </span>
          </div>

          {selectionIncludesSelf && (
            <div className="px-3 py-2 rounded glass-subtle border border-border-subtle font-body text-body-sm text-on-surface-secondary">
              Your currently signed-in account was skipped and will not be deleted.
            </div>
          )}

          <ul className="max-h-52 overflow-y-auto divide-y divide-border-footer rounded glass-subtle border border-border-subtle px-3 py-1 font-body text-body-sm">
            {selectedDeletableUsers.map((u) => (
              <li key={u.userId} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-on-surface truncate">
                    {u.fullName}
                  </div>
                  <div className="font-mono text-[11px] text-on-surface-muted truncate">
                    {u.email}
                  </div>
                </div>
                <span className="text-on-surface-secondary text-[12px] shrink-0 text-right max-w-[45%] truncate">
                  {u.hasRole
                    ? u.roleAssignments.map((a) => a.role_name).join(", ")
                    : "No Role"}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => setBulkDeleteModalOpen(false)}
              className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={bulkBusy || selectedDeletableUsers.length === 0}
              onClick={handleConfirmBulkDelete}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-status-danger text-white hover:opacity-90 font-label text-label-sm disabled:opacity-60"
            >
              <UserX className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {bulkBusy
                  ? "Deleting..."
                  : `Delete ${selectedDeletableUsers.length} ${
                      selectedDeletableUsers.length === 1 ? "Account" : "Accounts"
                    }`}
              </span>
            </button>
          </div>
        </div>
      </AdminModal>

      {/* User Detail Slide-over Drawer / Mobile Sheet */}
      <UserDetailDrawer
        user={inspectedUser}
        isSelf={Boolean(inspectedUser && user?.id === inspectedUser.userId)}
        isAdminUser={isAdminUser}
        canEditProfile={canEditAccountProfiles}
        canDeleteAccount={canDeleteAccountUsers}
        canManageRoles={canManageRolesPerm}
        viewerIsSuperuser={viewerIsSuperuser}
        canModifyAssignment={canModifyAssignment}
        canAddUserRole={Boolean(inspectedUser && canAddRoleToUser(inspectedUser))}
        modifiableAssignments={
          inspectedUser ? getModifiableAssignments(inspectedUser) : []
        }
        revokingAssignmentId={revokingAssignmentId}
        suspendClose={
          Boolean(deleteUserTarget) ||
          bulkDeleteModalOpen ||
          roleModalOpen ||
          assignModalOpen
        }
        feedbackError={userError}
        feedbackNotice={userNotice}
        onDismissFeedback={() => {
          setUserError(null);
          setUserNotice(null);
        }}
        onClose={() => setInspectedUserId(null)}
        onAddRole={openAddRoleForUserModal}
        onRevokeAssignment={handleRevokeAssignment}
        onDeleteAccount={(target) => setDeleteUserTarget(target)}
      />
    </div>
  );
}
