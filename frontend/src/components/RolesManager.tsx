"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRightLeft,
  Pencil,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  UserMinus,
  UserPlus,
  UserX,
  Users,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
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
  const [deleteUserTarget, setDeleteUserTarget] = useState<RoleAssignment | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Multi-select state for Users
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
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

  const canUnassignRow = useCallback(
    (a: RoleAssignment) => isRowAssigned(a) && canModifyAssignment(a),
    [canModifyAssignment]
  );

  const isRowSelectable = useCallback(
    (a: RoleAssignment) =>
      canModifyAssignment(a) || (isAdminUser && a.user_id !== user?.id),
    [canModifyAssignment, isAdminUser, user?.id]
  );

  const totalUsersCount = useMemo(
    () => new Set(assignments.map((a) => a.user_id)).size,
    [assignments]
  );

  const selectableAssignments = useMemo(
    () => assignments.filter(isRowSelectable),
    [assignments, isRowSelectable]
  );

  const selectedAssignments = useMemo(
    () => assignments.filter((a) => selectedIds.has(getRowKey(a))),
    [assignments, selectedIds]
  );
  const selectedCount = selectedAssignments.length;
  const selectedModifiableRows = useMemo(
    () => selectedAssignments.filter(canModifyAssignment),
    [selectedAssignments, canModifyAssignment]
  );
  const selectedModifiableAssignmentIds = useMemo(
    () =>
      selectedModifiableRows
        .filter(isRowAssigned)
        .map((a) => a.id as string),
    [selectedModifiableRows]
  );
  const selectedModifiableUnassignedUserIds = useMemo(
    () =>
      Array.from(
        new Set(
          selectedModifiableRows
            .filter((a) => !isRowAssigned(a))
            .map((a) => a.user_id)
        )
      ),
    [selectedModifiableRows]
  );
  const selectedChangeableCount =
    selectedModifiableAssignmentIds.length +
    selectedModifiableUnassignedUserIds.length;
  const selectedUniqueUsers = useMemo(() => {
    const map = new Map<string, RoleAssignment>();
    for (const a of selectedAssignments) {
      if (!map.has(a.user_id)) map.set(a.user_id, a);
    }
    return Array.from(map.values());
  }, [selectedAssignments]);
  const selectedDeletableUsers = useMemo(
    () => selectedUniqueUsers.filter((a) => a.user_id !== user?.id),
    [selectedUniqueUsers, user?.id]
  );
  const selectionIncludesSelf = useMemo(
    () => Boolean(user?.id && selectedUniqueUsers.some((a) => a.user_id === user.id)),
    [selectedUniqueUsers, user?.id]
  );
  const allVisibleSelected =
    selectableAssignments.length > 0 &&
    selectableAssignments.every((a) => selectedIds.has(getRowKey(a)));
  const someVisibleSelected =
    selectableAssignments.some((a) => selectedIds.has(getRowKey(a))) &&
    !allVisibleSelected;

  const pruneSelectedKeys = useCallback((assignmentList: RoleAssignment[]) => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validKeys = new Set(assignmentList.map(getRowKey));
      const next = new Set<string>();
      prev.forEach((key) => {
        if (validKeys.has(key)) next.add(key);
      });
      return next;
    });
  }, []);

  const loadAssignmentsData = useCallback(async () => {
    if (!getAccessToken()) return;
    setRefreshingAssignments(true);
    try {
      const assignmentList = await rolesApi.listAssignments();
      setAssignments(assignmentList);
      pruneSelectedKeys(assignmentList);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not refresh users. Verify the Django API is running."
      );
    } finally {
      setRefreshingAssignments(false);
    }
  }, [pruneSelectedKeys]);

  const loadRolesData = useCallback(
    async (options?: { includeAssignments?: boolean }) => {
      if (!getAccessToken()) return;
      const includeAssignments = options?.includeAssignments ?? true;
      const isInitialLoad = !hasLoadedRolesRef.current;

      if (isInitialLoad) {
        setLoadingRoles(true);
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
          pruneSelectedKeys(assignmentList);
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
        } else {
          setRefreshingRoles(false);
          if (includeAssignments) setRefreshingAssignments(false);
        }
      }
    },
    [pruneSelectedKeys]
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
    const rowKey = getRowKey(assignment);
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
      setSelectedIds((prev) => {
        if (!prev.has(rowKey)) return prev;
        const next = new Set(prev);
        next.delete(rowKey);
        return next;
      });
      setNotice(
        `Removed ${assignment.role_name || "role"} from ${assignment.user_full_name}.`
      );
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to remove role assignment."
      );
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
        setSelectedIds(new Set());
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
      const res = await accountsApi.delete(target.user_id);
      setNotice(res.detail || `Deleted account ${target.user_full_name}.`);
      setDeleteUserTarget(null);
      setAssignments((prev) => prev.filter((a) => a.user_id !== target.user_id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const a of assignments) {
          if (a.user_id === target.user_id) next.delete(getRowKey(a));
        }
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
      setSelectedIds(new Set());
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to unassign selected roles."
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
      const deletedUserIds = new Set(selectedDeletableUsers.map((u) => u.user_id));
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
      }
      setSelectedIds(new Set());
      await syncAfterAssignmentMutation();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to delete selected accounts."
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelectRow = (rowKey: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableAssignments.map(getRowKey)));
    }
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
          <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Users
            </h2>
            <div className="flex items-center gap-2">
              {refreshingAssignments && (
                <span
                  aria-live="polite"
                  className="font-body text-body-sm text-on-surface-muted"
                >
                  Updating…
                </span>
              )}
              <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                {totalUsersCount} {totalUsersCount === 1 ? "user" : "users"}
              </span>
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
                  {selectedCount} selected
                </span>
                {isAdminUser && selectedUniqueUsers.length !== selectedCount && (
                  <span className="text-on-surface-secondary tabular-nums">
                    ({selectedUniqueUsers.length}{" "}
                    {selectedUniqueUsers.length === 1 ? "user" : "users"})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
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
                  <span>Unassign Role</span>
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

          {assignments.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No users found.
            </div>
          ) : (
            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[760px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 pl-5 pr-2 w-10">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        aria-label="Select all visible users"
                        checked={allVisibleSelected}
                        disabled={selectableAssignments.length === 0}
                        onChange={toggleSelectAllVisible}
                        className="rounded border-border-strong text-primary focus:ring-primary"
                      />
                    </th>
                    <th className="py-2.5 px-3">User</th>
                    <th className="py-2.5 px-4">Role</th>
                    <th className="py-2.5 px-4">Scope</th>
                    <th className="py-2.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {assignments.map((a) => {
                    const rowKey = getRowKey(a);
                    const assigned = isRowAssigned(a);
                    const canModify = canModifyAssignment(a);
                    const canUnassign = canUnassignRow(a);
                    const selectable = isRowSelectable(a);
                    const isSelf = a.user_id === user?.id;
                    const isChecked = selectedIds.has(rowKey);
                    return (
                      <tr
                        key={rowKey}
                        className={isChecked ? "bg-primary-container/25" : undefined}
                      >
                        <td className="py-3 pl-5 pr-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${a.user_full_name} (${
                              a.role_name || "No Role"
                            })`}
                            checked={isChecked}
                            disabled={!selectable}
                            onChange={() => toggleSelectRow(rowKey)}
                            className="rounded border-border-strong text-primary focus:ring-primary disabled:opacity-40"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-medium text-on-surface truncate">
                              {a.user_full_name}
                            </span>
                            {isSelf && (
                              <span className="px-1.5 py-0.5 rounded-sm bg-surface-subtle text-[10px] font-label text-on-surface-muted shrink-0">
                                You
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-muted truncate">
                            {a.user_email}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-on-surface-secondary whitespace-nowrap">
                          {assigned ? (
                            <>
                              <span>{a.role_name}</span>
                              <span className="ml-1.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
                                (Rank {a.role_rank})
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-sm bg-status-warning-bg border border-status-warning/25 text-status-warning font-label text-label-sm">
                              No Role
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-on-surface-secondary truncate">
                          {assigned ? (
                            a.scope_type === "community" ? (
                              a.community_name || "Community"
                            ) : (
                              "Global"
                            )
                          ) : (
                            <span className="text-on-surface-muted">—</span>
                          )}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {canModify || isAdminUser ? (
                            <div className="inline-flex items-center gap-1.5">
                              {canModify && assignableRoles.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openChangeRoleSingleModal(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary"
                                >
                                  <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Change Role</span>
                                </button>
                              )}
                              {canUnassign && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeAssignment(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary"
                                >
                                  <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Unassign Role</span>
                                </button>
                              )}
                              {isAdminUser && (
                                <button
                                  type="button"
                                  disabled={isSelf}
                                  title={
                                    isSelf
                                      ? "You cannot delete your own account"
                                      : `Delete account ${a.user_email}`
                                  }
                                  onClick={() => setDeleteUserTarget(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-status-danger hover:border-status-danger/40 disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Delete Account</span>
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
            ? `Updating ${selectedChangeableCount} selected ${
                selectedChangeableCount === 1 ? "user" : "users"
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
                Unlike <strong>Unassign Role</strong>, this permanently deletes the user
                account, role assignments, registrations, and notifications. Events created
                by this user will be reassigned to your account.
              </span>
            </div>

            <dl className="divide-y divide-border-footer rounded glass-subtle border border-border-subtle px-4 py-1 font-body text-body-sm">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Name</dt>
                <dd className="font-medium text-on-surface text-right">
                  {deleteUserTarget.user_full_name}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Email</dt>
                <dd className="font-mono text-mono-sm text-on-surface text-right">
                  {deleteUserTarget.user_email}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Current Role</dt>
                <dd className="font-medium text-on-surface text-right">
                  {isRowAssigned(deleteUserTarget) ? (
                    <>
                      {deleteUserTarget.role_name} (
                      {deleteUserTarget.scope_type === "community"
                        ? deleteUserTarget.community_name || "Community"
                        : "Global"}
                      )
                    </>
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
              <li key={u.user_id} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-on-surface truncate">
                    {u.user_full_name}
                  </div>
                  <div className="font-mono text-[11px] text-on-surface-muted truncate">
                    {u.user_email}
                  </div>
                </div>
                <span className="text-on-surface-secondary text-[12px] shrink-0">
                  {isRowAssigned(u) ? u.role_name : "No Role"}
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
    </div>
  );
}
