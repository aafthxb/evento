"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Pencil,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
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

  const loadRolesData = useCallback(async () => {
    if (!getAccessToken()) return;
    setLoadingRoles(true);
    setError(null);
    try {
      const [roleList, permList, assignmentList] = await Promise.all([
        rolesApi.list(),
        rolesApi.listPermissions().catch(() => FALLBACK_PERMISSIONS),
        rolesApi.listAssignments().catch(() => [] as RoleAssignment[]),
      ]);
      setRoles(roleList);
      if (permList.length > 0) setAvailablePermissions(permList);
      setAssignments(assignmentList);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not load roles and assignments. Verify the Django API is running."
      );
    } finally {
      setLoadingRoles(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading || !user || !hasRoleAccess) return;
    void loadRolesData();
  }, [authLoading, user, hasRoleAccess, loadRolesData]);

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
      await loadRolesData();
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
      await loadRolesData();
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
      await rolesApi.assign({
        role_id: assignRoleId,
        user_email: assignUserEmail.trim(),
        scope_type: assignScopeType,
        scope_id: assignScopeType === "community" ? assignCommunityId || null : null,
      });
      setNotice(`Assigned role to ${assignUserEmail.trim()}.`);
      setAssignModalOpen(false);
      await loadRolesData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to assign role.");
    } finally {
      setSavingAssign(false);
    }
  };

  const handleRevokeAssignment = async (assignment: RoleAssignment) => {
    setError(null);
    setNotice(null);
    try {
      await rolesApi.revoke(assignment.id);
      setNotice(`Removed ${assignment.role_name} from ${assignment.user_full_name}.`);
      await loadRolesData();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to remove role assignment."
      );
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
              <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
                {roles.length} roles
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

          {loadingRoles ? (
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
                    const canQuickAssign = assignableRoles.some((r) => r.id === role.id);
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
                          {enabledCount} permissions
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {editable || canQuickAssign ? (
                            <div className="inline-flex items-center gap-2">
                              {canQuickAssign && (
                                <button
                                  type="button"
                                  onClick={() => openAssignRoleModal(role.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                                >
                                  <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Assign</span>
                                </button>
                              )}
                              {editable && (
                                <button
                                  type="button"
                                  onClick={() => openEditRoleModal(role)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Edit</span>
                                </button>
                              )}
                              {editable && role.is_custom && (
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
              Assigned User Roles
            </h2>
            <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
              {assignments.length} assignments
            </span>
          </div>

          {assignments.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No role assignments yet. Use <strong>Assign Role</strong> above to grant
              global or community-scoped roles to users.
            </div>
          ) : (
            <div className="overflow-x-auto [scrollbar-gutter:stable]">
              <table className="w-full min-w-[640px] md:min-w-0 md:table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                    <th className="py-2.5 px-5">User</th>
                    <th className="py-2.5 px-4 md:w-44">Role</th>
                    <th className="py-2.5 px-4 md:w-48">Scope</th>
                    <th className="py-2.5 px-5 md:w-28 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-footer font-body text-body-sm">
                  {assignments.map((a) => {
                    const canRemove = isAdminUser
                      ? true
                      : isHodOnly
                        ? a.role_slug === "teacher" &&
                          a.scope_type === "community" &&
                          Boolean(a.scope_id && manageableCommunityIds.has(a.scope_id))
                        : a.role_rank < actorMaxRank;
                    return (
                      <tr key={a.id}>
                        <td className="py-3 px-5">
                          <div className="font-medium text-on-surface truncate">
                            {a.user_full_name}
                          </div>
                          <div className="font-mono text-[11px] text-on-surface-muted truncate">
                            {a.user_email}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-on-surface-secondary">
                          <span>{a.role_name}</span>
                          <span className="ml-1.5 font-mono text-[11px] text-on-surface-muted tabular-nums">
                            (Rank {a.role_rank})
                          </span>
                        </td>
                        <td className="py-3 px-4 text-on-surface-secondary truncate">
                          {a.scope_type === "community"
                            ? a.community_name || "Community"
                            : "Global"}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {canRemove ? (
                            <button
                              type="button"
                              onClick={() => handleRevokeAssignment(a)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-status-danger hover:border-status-danger/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Remove</span>
                            </button>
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
    </div>
  );
}
