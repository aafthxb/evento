"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronRight,
  Pencil,
  Plus,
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
  formatScopeLabel,
  getUserInitials,
  type GroupedUser,
} from "@/components/UserDetailDrawer";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  accountsApi,
  getAccessToken,
  rolesApi,
  type Role,
  type RoleAssignment,
} from "@/lib/api";
import { canManageCommunities, canManageRoles, isAdmin } from "@/lib/permissions";
import { useCommunitiesDirectory } from "@/lib/useCommunitiesDirectory";

const FALLBACK_PERMISSIONS = [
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
  "od_letter.generate",
  "payment.verify",
  "registration.approve",
  "report.create",
  "roles.manage",
  "ticket.customize",
];

const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  "event.view_manage": "Read-only access to event management & settings pages",
};

function getRowKey(row: RoleAssignment): string {
  return row.id ? `assignment:${row.id}` : `user:${row.user_id}`;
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

function RolesManagerSkeleton() {
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label="Loading roles and access"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-10 w-36 rounded" />
          <Skeleton className="h-10 w-28 rounded" />
        </div>
      </header>

      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-8 w-28 rounded" />
        </div>
        <div className="p-5 flex flex-col gap-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between gap-4 py-2">
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <Skeleton className="w-8 h-8 rounded shrink-0" />
                <div className="flex flex-col gap-1.5 flex-1">
                  <Skeleton className="h-4 w-40 max-w-full" />
                  <Skeleton className="h-3 w-28 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-5 w-16 rounded-sm" />
              <Skeleton className="h-8 w-36 rounded" />
            </div>
          ))}
        </div>
      </section>

      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="p-5 flex flex-col gap-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between gap-4 py-2">
              <div className="flex flex-col gap-1.5 flex-1">
                <Skeleton className="h-4 w-44 max-w-full" />
                <Skeleton className="h-3 w-52 max-w-full" />
              </div>
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-24 rounded" />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function RolesManager() {
  const router = useRouter();
  const { user, authLoading } = useAuth();
  const hasRoleAccess = canManageRoles(user);
  const hasCommunityAccess = canManageCommunities(user);

  const { communities } = useCommunitiesDirectory({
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
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create / Edit Role modal
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleSlug, setRoleSlug] = useState("");
  const [roleRank, setRoleRank] = useState<number>(10);
  const [rolePermissions, setRolePermissions] = useState<Record<string, boolean>>({});
  const [savingRole, setSavingRole] = useState(false);

  // Assign Role modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignRoleId, setAssignRoleId] = useState("");
  const [assignUserEmail, setAssignUserEmail] = useState("");
  const [assignScopeType, setAssignScopeType] = useState<"global" | "community">(
    "global"
  );
  const [assignCommunityId, setAssignCommunityId] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);

  // Change Role modal (single assignment or bulk selected assignments)
  const [changeRoleModalOpen, setChangeRoleModalOpen] = useState(false);
  const [changeRoleTarget, setChangeRoleTarget] = useState<RoleAssignment | null>(null);
  const [changeRoleBulkMode, setChangeRoleBulkMode] = useState(false);
  const [changeRoleId, setChangeRoleId] = useState("");
  const [changeScopeType, setChangeScopeType] = useState<"global" | "community">(
    "global"
  );
  const [changeCommunityId, setChangeCommunityId] = useState("");
  const [savingChangeRole, setSavingChangeRole] = useState(false);

  // Delete Account confirmation modals (single & bulk)
  const [deleteUserTarget, setDeleteUserTarget] = useState<GroupedUser | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [revokingAssignmentId, setRevokingAssignmentId] = useState<string | null>(null);

  // User detail drawer & client-side search
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const userSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-select state for Users (deduplicated by user_id)
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(() => new Set());
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const isAdminUser = isAdmin(user);
  const canManageRolesGlobally = Boolean(
    user && (isAdminUser || user.can_manage_roles_globally)
  );
  const isHodOnly = Boolean(
    !isAdminUser && !canManageRolesGlobally && hasRoleAccess
  );
  const actorMaxRank = isAdminUser ? 100 : (user?.max_role_rank ?? 0);
  const manageableCommunityIds = useMemo(
    () => new Set(user?.manageable_role_community_ids ?? []),
    [user?.manageable_role_community_ids]
  );
  const maxAssignableRank = isAdminUser ? 100 : Math.max(1, actorMaxRank - 1);

  const canManageTargetRole = (role: Role) =>
    isAdminUser || (!isHodOnly && role.rank < actorMaxRank);
  const assignableRoles = roles.filter((r) =>
    isAdminUser
      ? true
      : isHodOnly
        ? r.slug === "teacher"
        : r.rank < actorMaxRank
  );
  const selectedAssignRole = useMemo(
    () => roles.find((r) => r.id === assignRoleId) ?? null,
    [roles, assignRoleId]
  );
  const isAssigningCommunityLead = selectedAssignRole?.slug === "community_lead";
  const selectedChangeRole = useMemo(
    () => roles.find((r) => r.id === changeRoleId) ?? null,
    [roles, changeRoleId]
  );
  const isChangingToCommunityLead = selectedChangeRole?.slug === "community_lead";
  const grantablePermissions = isAdminUser
    ? availablePermissions
    : availablePermissions.filter((p) => Boolean(user?.permissions.includes(p)));
  const scopedAssignCommunities = useMemo(() => {
    const base = canManageRolesGlobally
      ? communities
      : communities.filter((c) =>
          manageableCommunityIds.size > 0
            ? manageableCommunityIds.has(c.id)
            : user?.department_id === c.id
        );
    return isAssigningCommunityLead
      ? base.filter((c) => c.kind === "club")
      : base;
  }, [
    canManageRolesGlobally,
    communities,
    isAssigningCommunityLead,
    manageableCommunityIds,
    user?.department_id,
  ]);
  const scopedChangeCommunities = useMemo(() => {
    const base = canManageRolesGlobally
      ? communities
      : communities.filter((c) =>
          manageableCommunityIds.size > 0
            ? manageableCommunityIds.has(c.id)
            : user?.department_id === c.id
        );
    return isChangingToCommunityLead
      ? base.filter((c) => c.kind === "club")
      : base;
  }, [
    canManageRolesGlobally,
    communities,
    isChangingToCommunityLead,
    manageableCommunityIds,
    user?.department_id,
  ]);

  const canModifyAssignment = useCallback(
    (a: RoleAssignment) => {
      if (isAdminUser) return true;
      if (!isRowAssigned(a)) {
        return !isTargetAdmin(a) && assignableRoles.length > 0;
      }
      return isHodOnly
        ? a.role_slug === "teacher" &&
            a.scope_type === "community" &&
            Boolean(a.scope_id && manageableCommunityIds.has(a.scope_id))
        : (a.role_rank ?? 0) < actorMaxRank;
    },
    [
      isAdminUser,
      isHodOnly,
      manageableCommunityIds,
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

  const trimmedSearchQuery = userSearchQuery.trim();
  const isSearchFiltered = trimmedSearchQuery.length > 0;

  const filteredUsers = useMemo(() => {
    if (!isSearchFiltered) return groupedUsers;
    const q = trimmedSearchQuery.toLowerCase();
    return groupedUsers.filter((u) => {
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
  }, [groupedUsers, isSearchFiltered, trimmedSearchQuery]);

  const getModifiableAssignments = useCallback(
    (u: GroupedUser): RoleAssignment[] => {
      if (!isAdminUser && isGroupedUserAdmin(u)) return [];
      return u.roleAssignments.filter(canModifyAssignment);
    },
    [isAdminUser, canModifyAssignment]
  );

  const canChangeUserRole = useCallback(
    (u: GroupedUser) => {
      if (assignableRoles.length === 0) return false;
      if (u.hasRole) return getModifiableAssignments(u).length > 0;
      return !isGroupedUserAdmin(u) || isAdminUser
        ? canModifyAssignment(u.primaryAssignment)
        : false;
    },
    [assignableRoles.length, getModifiableAssignments, isAdminUser, canModifyAssignment]
  );

  const isUserSelectable = useCallback(
    (u: GroupedUser) =>
      canChangeUserRole(u) ||
      getModifiableAssignments(u).length > 0 ||
      (isAdminUser && u.userId !== user?.id),
    [canChangeUserRole, getModifiableAssignments, isAdminUser, user?.id]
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
  const selectedModifiableUnassignedUserIds = useMemo(
    () =>
      Array.from(
        new Set(
          selectedUsers
            .filter(
              (u) =>
                !u.hasRole &&
                (isAdminUser || !isGroupedUserAdmin(u)) &&
                canModifyAssignment(u.primaryAssignment)
            )
            .map((u) => u.userId)
        )
      ),
    [selectedUsers, isAdminUser, canModifyAssignment]
  );
  const selectedChangeableUsersCount = useMemo(
    () =>
      selectedUsers.filter(
        (u) =>
          getModifiableAssignments(u).length > 0 ||
          (!u.hasRole &&
            (isAdminUser || !isGroupedUserAdmin(u)) &&
            canModifyAssignment(u.primaryAssignment))
      ).length,
    [selectedUsers, getModifiableAssignments, isAdminUser, canModifyAssignment]
  );
  const selectedChangeableCount =
    selectedModifiableAssignmentIds.length +
    selectedModifiableUnassignedUserIds.length;
  const selectedDeletableUsers = useMemo(
    () => selectedUsers.filter((u) => u.userId !== user?.id),
    [selectedUsers, user?.id]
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
    if (!hasLoadedAssignments) {
      setLoadingAssignments(true);
    } else {
      setRefreshingAssignments(true);
    }
    try {
      const assignmentList = await rolesApi.listAssignments();
      setAssignments(assignmentList);
      pruneSelectedUserIds(assignmentList);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not refresh users. Verify the Django API is running."
      );
    } finally {
      setLoadingAssignments(false);
      setRefreshingAssignments(false);
      setHasLoadedAssignments(true);
    }
  }, [hasLoadedAssignments, pruneSelectedUserIds]);

  const loadRolesData = useCallback(
    async (options?: { includeAssignments?: boolean }) => {
      if (!getAccessToken()) return;
      const includeAssignments = options?.includeAssignments ?? true;
      const isInitialLoad = !hasLoadedRolesRef.current;

      if (isInitialLoad) {
        setLoadingRoles(true);
        if (includeAssignments) setLoadingAssignments(true);
      } else {
        setRefreshingRoles(true);
        if (includeAssignments) setRefreshingAssignments(true);
      }
      setError(null);
      try {
        const [roleList, permList, assignmentList] = await Promise.all([
          rolesApi.list(),
          rolesApi.listPermissions().catch(() => FALLBACK_PERMISSIONS),
          includeAssignments
            ? rolesApi.listAssignments().catch(() => [] as RoleAssignment[])
            : Promise.resolve(null),
        ]);
        hasLoadedRolesRef.current = true;
        setRoles(roleList);
        if (permList.length > 0) setAvailablePermissions(permList);
        if (assignmentList !== null) {
          setAssignments(assignmentList);
          pruneSelectedUserIds(assignmentList);
          setHasLoadedAssignments(true);
        }
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not load roles and users. Verify the Django API is running."
        );
      } finally {
        if (isInitialLoad) {
          setLoadingRoles(false);
          if (includeAssignments) {
            setLoadingAssignments(false);
            setHasLoadedAssignments(true);
          }
        } else {
          setRefreshingRoles(false);
          if (includeAssignments) {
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

  useEffect(() => {
    if (authLoading || !user || !hasRoleAccess) return;
    void loadRolesData();
  }, [authLoading, user, hasRoleAccess, loadRolesData]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  useEffect(() => {
    if (changeRoleModalOpen && isChangingToCommunityLead && changeScopeType !== "community") {
      setChangeScopeType("community");
    }
    if (
      changeRoleModalOpen &&
      changeScopeType === "community" &&
      scopedChangeCommunities.length > 0 &&
      !scopedChangeCommunities.some((c) => c.id === changeCommunityId)
    ) {
      setChangeCommunityId(scopedChangeCommunities[0].id);
    }
  }, [
    changeRoleModalOpen,
    isChangingToCommunityLead,
    changeScopeType,
    changeCommunityId,
    scopedChangeCommunities,
  ]);

  useEffect(() => {
    if (assignModalOpen && isAssigningCommunityLead && assignScopeType !== "community") {
      setAssignScopeType("community");
    }
    if (
      assignModalOpen &&
      assignScopeType === "community" &&
      scopedAssignCommunities.length > 0 &&
      !scopedAssignCommunities.some((c) => c.id === assignCommunityId)
    ) {
      setAssignCommunityId(scopedAssignCommunities[0].id);
    }
  }, [
    assignModalOpen,
    isAssigningCommunityLead,
    assignScopeType,
    assignCommunityId,
    scopedAssignCommunities,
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
                Your account does not have the{" "}
                <code className="font-mono text-mono-sm">roles.manage</code> permission
                required to view or edit RBAC roles.
              </>
            )}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {!user ? (
              <Link
                href="/register?mode=login&next=/admin/roles"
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
                    href="/admin/communities"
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
    const forceCommunityScope =
      !canManageRolesGlobally || presetRole?.slug === "community_lead";
    setAssignRoleId(allowedPreset);
    setAssignUserEmail("");
    setAssignScopeType(forceCommunityScope ? "community" : "global");
    const initialChoices =
      presetRole?.slug === "community_lead"
        ? scopedAssignCommunities.filter((c) => c.kind === "club")
        : scopedAssignCommunities;
    setAssignCommunityId(initialChoices[0]?.id || "");
    setAssignModalOpen(true);
  };

  const handleSaveRole = async (e: FormEvent) => {
    e.preventDefault();
    setSavingRole(true);
    setError(null);
    setNotice(null);
    try {
      if (editingRole) {
        await rolesApi.update(editingRole.id, {
          name: roleName.trim(),
          slug: roleSlug.trim() || undefined,
          rank: roleRank,
          permissions_json: rolePermissions,
        });
        setNotice(`Updated role ${roleName.trim()}.`);
      } else {
        await rolesApi.create({
          name: roleName.trim(),
          slug: roleSlug.trim() || undefined,
          rank: roleRank,
          permissions_json: rolePermissions,
        });
        setNotice(`Created role ${roleName.trim()}.`);
      }
      setRoleModalOpen(false);
      await syncAfterRoleMutation();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save role.");
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role: Role) => {
    setError(null);
    setNotice(null);
    try {
      await rolesApi.delete(role.id);
      setNotice(`Deleted role ${role.name}.`);
      await syncAfterRoleMutation();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete role.");
    }
  };

  const handleAssignRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!assignRoleId) return;
    setSavingAssign(true);
    setError(null);
    setNotice(null);
    try {
      const created = await rolesApi.assign({
        role_id: assignRoleId,
        user_email: assignUserEmail.trim(),
        scope_type: assignScopeType,
        scope_id: assignScopeType === "community" ? assignCommunityId || null : null,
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
      setNotice(`Assigned role to ${assignUserEmail.trim()}.`);
      setAssignModalOpen(false);
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to assign role.");
    } finally {
      setSavingAssign(false);
    }
  };

  const handleRevokeAssignment = async (assignment: RoleAssignment) => {
    if (!assignment.id) return;
    setRevokingAssignmentId(assignment.id);
    setError(null);
    setNotice(null);
    try {
      await rolesApi.revoke(assignment.id);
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
      setNotice(
        `Removed ${assignment.role_name || "role"} from ${assignment.user_full_name}.`
      );
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to remove role assignment."
      );
    } finally {
      setRevokingAssignmentId(null);
    }
  };

  const openChangeRoleSingleModal = (assignment: RoleAssignment) => {
    setChangeRoleBulkMode(false);
    setChangeRoleTarget(assignment);
    const assigned = isRowAssigned(assignment);
    const preferredRoleId =
      assigned && assignableRoles.some((r) => r.id === assignment.role_id)
        ? (assignment.role_id as string)
        : assignableRoles.find((r) => r.slug === "student")?.id ||
          assignableRoles[0]?.id ||
          "";
    const preferredRole = roles.find((r) => r.id === preferredRoleId);
    const forceCommunity =
      !canManageRolesGlobally || preferredRole?.slug === "community_lead";
    const commChoices =
      preferredRole?.slug === "community_lead"
        ? communities.filter((c) => c.kind === "club")
        : communities;
    const deptMatchId =
      assignment.user_department_id &&
      commChoices.some((c) => c.id === assignment.user_department_id)
        ? assignment.user_department_id
        : null;
    const nextScope: "global" | "community" = assigned
      ? forceCommunity || assignment.scope_type === "community"
        ? "community"
        : "global"
      : forceCommunity || deptMatchId
        ? "community"
        : "global";
    const nextCommunityId = assigned
      ? assignment.scope_id && commChoices.some((c) => c.id === assignment.scope_id)
        ? assignment.scope_id
        : commChoices[0]?.id || ""
      : deptMatchId || commChoices[0]?.id || "";
    setChangeRoleId(preferredRoleId);
    setChangeScopeType(nextScope);
    setChangeCommunityId(nextCommunityId);
    setChangeRoleModalOpen(true);
  };

  const openChangeRoleBulkModal = () => {
    if (selectedChangeableCount === 0 || assignableRoles.length === 0) return;
    setChangeRoleBulkMode(true);
    setChangeRoleTarget(null);
    const defaultRole = assignableRoles[0];
    const forceCommunity =
      !canManageRolesGlobally || defaultRole?.slug === "community_lead";
    const commChoices =
      defaultRole?.slug === "community_lead"
        ? communities.filter((c) => c.kind === "club")
        : communities;
    setChangeRoleId(defaultRole?.id || "");
    setChangeScopeType(forceCommunity ? "community" : "global");
    setChangeCommunityId(commChoices[0]?.id || "");
    setChangeRoleModalOpen(true);
  };

  const handleSubmitChangeRole = async (e: FormEvent) => {
    e.preventDefault();
    if (!changeRoleId) return;
    setSavingChangeRole(true);
    setError(null);
    setNotice(null);
    try {
      const scopePayload = {
        role_id: changeRoleId,
        scope_type: changeScopeType,
        scope_id: changeScopeType === "community" ? changeCommunityId || null : null,
      };
      if (changeRoleBulkMode) {
        const res = await rolesApi.bulkAction({
          action: "change_role",
          assignment_ids: selectedModifiableAssignmentIds,
          user_ids: selectedModifiableUnassignedUserIds,
          ...scopePayload,
        });
        setNotice(res.detail);
        if (res.failed_count > 0) {
          const firstFail = res.results.find((r) => r.status === "failed");
          if (firstFail?.reason) setError(`${res.failed_count} failed: ${firstFail.reason}`);
        }
        setSelectedUserIds(new Set());
      } else if (changeRoleTarget) {
        const updated = isRowAssigned(changeRoleTarget)
          ? await rolesApi.updateAssignment(
              changeRoleTarget.id as string,
              scopePayload
            )
          : await rolesApi.assign({
              user_id: changeRoleTarget.user_id,
              ...scopePayload,
            });
        setAssignments((prev) => {
          const targetKey = getRowKey(changeRoleTarget);
          const replaced = prev.map((item) =>
            getRowKey(item) === targetKey ? updated : item
          );
          const seen = new Set<string>();
          return replaced.filter((item) => {
            const k = getRowKey(item);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        });
        setNotice(
          `Updated role for ${updated.user_full_name} to ${
            updated.role_name || "assigned role"
          }.`
        );
      }
      setChangeRoleModalOpen(false);
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to change role assignment."
      );
    } finally {
      setSavingChangeRole(false);
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!deleteUserTarget) return;
    setDeletingAccount(true);
    setError(null);
    setNotice(null);
    try {
      const target = deleteUserTarget;
      const res = await accountsApi.delete(target.userId);
      setNotice(res.detail || `Deleted account ${target.fullName}.`);
      setDeleteUserTarget(null);
      if (inspectedUserId === target.userId) {
        setInspectedUserId(null);
      }
      setAssignments((prev) => prev.filter((a) => a.user_id !== target.userId));
      setSelectedUserIds((prev) => {
        if (!prev.has(target.userId)) return prev;
        const next = new Set(prev);
        next.delete(target.userId);
        return next;
      });
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete user account."
      );
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleBulkUnassign = async () => {
    if (selectedModifiableAssignmentIds.length === 0) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await rolesApi.bulkAction({
        action: "unassign",
        assignment_ids: selectedModifiableAssignmentIds,
      });
      setNotice(res.detail);
      if (res.failed_count > 0) {
        const firstFail = res.results.find((r) => r.status === "failed");
        if (firstFail?.reason) setError(`${res.failed_count} failed: ${firstFail.reason}`);
      }
      setSelectedUserIds(new Set());
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to remove selected roles."
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedDeletableUsers.length === 0) return;
    setBulkBusy(true);
    setError(null);
    setNotice(null);
    try {
      const deletedUserIds = new Set(selectedDeletableUsers.map((u) => u.userId));
      const res = await rolesApi.bulkAction({
        action: "delete_accounts",
        user_ids: Array.from(deletedUserIds),
      });
      setNotice(res.detail);
      if (res.failed_count > 0) {
        const firstFail = res.results.find((r) => r.status === "failed");
        if (firstFail?.reason) setError(`${res.failed_count} failed: ${firstFail.reason}`);
      }
      setBulkDeleteModalOpen(false);
      if (res.failed_count === 0) {
        setAssignments((prev) => prev.filter((a) => !deletedUserIds.has(a.user_id)));
        if (inspectedUserId && deletedUserIds.has(inspectedUserId)) {
          setInspectedUserId(null);
        }
      }
      setSelectedUserIds(new Set());
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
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
            Roles &amp; Access
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage built-in and custom RBAC roles, permission grants, and scoped user role
            assignments.
          </p>
        </div>

        {!isHodOnly && (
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

      {error && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="px-4 py-3 rounded bg-status-live-bg border border-status-live/20 text-status-live font-body text-body-sm"
        >
          {notice}
        </div>
      )}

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
              {assignableRoles.length > 0 && (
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

          {loadingRoles && roles.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              Loading roles...
            </div>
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
                    const editable = canManageTargetRole(role);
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
                              Restricted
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
          <div className="px-5 py-3.5 border-b border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <h2 className="font-headline text-headline-sm text-on-surface shrink-0">
                Users
              </h2>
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
                  : isSearchFiltered
                    ? `${filteredUsers.length} of ${totalUsersCount} ${
                        totalUsersCount === 1 ? "user" : "users"
                      }`
                    : `${totalUsersCount} ${totalUsersCount === 1 ? "user" : "users"}`}
              </span>
            </div>

            <div className="relative w-full sm:w-72 md:w-80">
              <Search
                className="w-4 h-4 text-on-surface-muted pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                ref={userSearchInputRef}
                type="search"
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                placeholder="Search name, email, role, or scope..."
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
          </div>

          {selectedCount > 0 && (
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
                    selectedChangeableCount === 0 ||
                    assignableRoles.length === 0
                  }
                  onClick={openChangeRoleBulkModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded glass-input font-label text-label-sm text-on-surface hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Change Role</span>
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
                {isAdminUser && (
                  <button
                    type="button"
                    disabled={bulkBusy || selectedDeletableUsers.length === 0}
                    title={
                      selectedDeletableUsers.length === 0
                        ? "You cannot delete your own account"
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
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              Loading users...
            </div>
          ) : groupedUsers.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No users found.
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="p-8 text-center flex flex-col items-center gap-2 font-body text-body-sm text-on-surface-muted">
              <span>No users match “{trimmedSearchQuery}”.</span>
              <button
                type="button"
                onClick={() => {
                  setUserSearchQuery("");
                  userSearchInputRef.current?.focus();
                }}
                className="font-label text-label-sm text-primary hover:underline"
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[680px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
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
                    </th>
                    <th className="py-2.5 px-3">User</th>
                    <th className="py-2.5 px-4">Roles &amp; Scope</th>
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
                        </td>
                        <td className="py-3 px-3">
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
                                    <span className="text-on-surface-muted font-normal">
                                      · {scopeLabel}
                                    </span>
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
                            {isAdminUser && (
                              <button
                                type="button"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? "You cannot delete your own account"
                                    : `Delete account ${u.email}`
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

      {/* Assign Role Modal */}
      <AdminModal
        open={assignModalOpen}
        title="Assign Role to User"
        closeLabel="Close assign role modal"
        onClose={() => setAssignModalOpen(false)}
      >
        <form onSubmit={handleAssignRole} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-on-surface">Role</label>
            <select
              required
              value={assignRoleId}
              onChange={(e) => setAssignRoleId(e.target.value)}
              className="h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              {assignableRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (Rank {r.rank})
                </option>
              ))}
            </select>
          </div>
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
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Scope</label>
              <select
                value={assignScopeType}
                disabled={!canManageRolesGlobally || isAssigningCommunityLead}
                onChange={(e) =>
                  setAssignScopeType(e.target.value as "global" | "community")
                }
                className="h-10 px-3 rounded glass-input font-body text-body-sm disabled:opacity-70"
              >
                {canManageRolesGlobally && !isAssigningCommunityLead && (
                  <option value="global">Global</option>
                )}
                <option value="community">
                  {isAssigningCommunityLead ? "Club-scoped" : "Community-scoped"}
                </option>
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
                  onChange={(e) => setAssignCommunityId(e.target.value)}
                  className="h-10 px-3 rounded glass-input font-body text-body-sm"
                >
                  {scopedAssignCommunities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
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
              disabled={savingAssign}
              className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
            >
              {savingAssign ? "Assigning..." : "Assign Role"}
            </button>
          </div>
        </form>
      </AdminModal>

      {/* Change Role Modal (Single or Bulk) */}
      <AdminModal
        open={changeRoleModalOpen}
        title={changeRoleBulkMode ? "Change Role for Selected" : "Change User Role"}
        subtitle={
          changeRoleBulkMode
            ? `Updating ${selectedChangeableUsersCount} selected ${
                selectedChangeableUsersCount === 1 ? "user" : "users"
              }.`
            : changeRoleTarget
              ? `${changeRoleTarget.user_full_name} · ${changeRoleTarget.user_email}`
              : undefined
        }
        closeLabel="Close change role modal"
        onClose={() => setChangeRoleModalOpen(false)}
      >
        <form onSubmit={handleSubmitChangeRole} className="flex flex-col gap-3.5">
          {!changeRoleBulkMode && changeRoleTarget && (
            <div className="px-3 py-2 rounded glass-subtle border border-border-subtle font-body text-body-sm text-on-surface-secondary">
              Current role:{" "}
              {isRowAssigned(changeRoleTarget) ? (
                <>
                  <strong className="text-on-surface">
                    {changeRoleTarget.role_name}
                  </strong>{" "}
                  (
                  {changeRoleTarget.scope_type === "community"
                    ? changeRoleTarget.community_name || "Community"
                    : "Global"}
                  )
                </>
              ) : (
                <strong className="text-status-warning">No Role</strong>
              )}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-on-surface">New Role</label>
            <select
              required
              value={changeRoleId}
              onChange={(e) => setChangeRoleId(e.target.value)}
              className="h-10 px-3 rounded glass-input font-body text-body-sm"
            >
              {assignableRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (Rank {r.rank})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Scope</label>
              <select
                value={changeScopeType}
                disabled={!canManageRolesGlobally || isChangingToCommunityLead}
                onChange={(e) =>
                  setChangeScopeType(e.target.value as "global" | "community")
                }
                className="h-10 px-3 rounded glass-input font-body text-body-sm disabled:opacity-70"
              >
                {canManageRolesGlobally && !isChangingToCommunityLead && (
                  <option value="global">Global</option>
                )}
                <option value="community">
                  {isChangingToCommunityLead ? "Club-scoped" : "Community-scoped"}
                </option>
              </select>
            </div>
            {changeScopeType === "community" && (
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface">
                  Community
                </label>
                <select
                  required
                  value={changeCommunityId}
                  onChange={(e) => setChangeCommunityId(e.target.value)}
                  className="h-10 px-3 rounded glass-input font-body text-body-sm"
                >
                  {scopedChangeCommunities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setChangeRoleModalOpen(false)}
              className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingChangeRole}
              className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
            >
              {savingChangeRole ? "Saving..." : "Save Changes"}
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
        assignableRolesCount={assignableRoles.length}
        canModifyAssignment={canModifyAssignment}
        canChangeUserRole={Boolean(inspectedUser && canChangeUserRole(inspectedUser))}
        modifiableAssignments={
          inspectedUser ? getModifiableAssignments(inspectedUser) : []
        }
        revokingAssignmentId={revokingAssignmentId}
        suspendClose={
          changeRoleModalOpen ||
          Boolean(deleteUserTarget) ||
          bulkDeleteModalOpen ||
          roleModalOpen ||
          assignModalOpen
        }
        onClose={() => setInspectedUserId(null)}
        onChangeRole={openChangeRoleSingleModal}
        onRevokeAssignment={handleRevokeAssignment}
        onDeleteAccount={(target) => setDeleteUserTarget(target)}
      />
    </div>
  );
}
