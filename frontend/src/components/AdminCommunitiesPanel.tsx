"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightLeft,
  Building2,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { PaginationBar } from "@/components/PaginationBar";
import { SlidingTabs } from "@/components/ui/SlidingTabs";

import {
  ApiError,
  CACHE_KEYS,
  communitiesApi,
  getAccessToken,
  rolesApi,
  type Community,
  type CommunityKind,
  type Role,
  type RoleAssignment,
} from "@/lib/api";
import { readMemoryCache } from "@/lib/memoryCache";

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
  "od_letter.generate",
  "payment.verify",
  "registration.approve",
  "report.create",
  "roles.manage",
  "ticket.customize",
];

type AdminTab = "communities" | "roles";

export function AdminCommunitiesPanel() {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<AdminTab>("communities");

  const { user, authLoading } = useAuth();
  const [communities, setCommunities] = useState<Community[]>([]);
  const [kindFilter, setKindFilter] = useState<"all" | CommunityKind>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Roles & assignments state
  const [roles, setRoles] = useState<Role[]>([]);
  const [availablePermissions, setAvailablePermissions] = useState<string[]>(FALLBACK_PERMISSIONS);
  const [assignments, setAssignments] = useState<RoleAssignment[]>([]);
  const [loadingRoles, setLoadingRoles] = useState(false);

  // Create / Edit Community modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Community | null>(null);
  const [formName, setFormName] = useState("");
  const [formSlug, setFormSlug] = useState("");
  const [formKind, setFormKind] = useState<CommunityKind>("club");
  const [formDesc, setFormDesc] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Annual handover modal
  const [handoverTarget, setHandoverTarget] = useState<Community | null>(null);
  const [coordEmail, setCoordEmail] = useState("");
  const [leadEmailsText, setLeadEmailsText] = useState("");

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
  const [assignScopeType, setAssignScopeType] = useState<"global" | "community">("global");
  const [assignCommunityId, setAssignCommunityId] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);

  const isSuperAdmin = Boolean(user?.is_superuser);
  const canManageRoles = Boolean(user && (user.is_superuser || user.can_manage_roles));
  const canManageCommunities = Boolean(
    user && (user.is_superuser || user.permissions.includes("communities.manage"))
  );
  const canManageRolesGlobally = Boolean(
    user && (user.is_superuser || user.can_manage_roles_globally)
  );
  const actorMaxRank = isSuperAdmin ? 100 : (user?.max_role_rank ?? 0);
  const manageableCommunityIds = new Set(user?.manageable_role_community_ids ?? []);
  const maxAssignableRank = isSuperAdmin ? 100 : Math.max(1, actorMaxRank - 1);

  const canManageTargetRole = (role: Role) => isSuperAdmin || role.rank < actorMaxRank;
  const assignableRoles = roles.filter((r) => isSuperAdmin || r.rank < actorMaxRank);
  const grantablePermissions = isSuperAdmin
    ? availablePermissions
    : availablePermissions.filter((p) => Boolean(user?.permissions.includes(p)));
  const scopedAssignCommunities = canManageRolesGlobally
    ? communities
    : communities.filter((c) =>
        manageableCommunityIds.size > 0
          ? manageableCommunityIds.has(c.id)
          : user?.department_id === c.id
      );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!canManageRoles && activeTab === "roles") {
      setActiveTab("communities");
    }
  }, [canManageRoles, activeTab]);

  const visibleCommunities = useMemo(
    () =>
      kindFilter === "all"
        ? communities
        : communities.filter((c) => c.kind === kindFilter),
    [communities, kindFilter]
  );

  const loadData = async (force = false) => {
    const cached = !force
      ? readMemoryCache<Community[]>(CACHE_KEYS.communities("?active_only=false"))
      : null;
    if (cached) {
      setCommunities(cached.data);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const list = await communitiesApi.list({ activeOnly: false }, { force });
      setCommunities(list);
    } catch {
      setError("Could not load communities. Verify the Django API is running.");
    } finally {
      setLoading(false);
    }
  };

  const loadRolesData = async () => {
    if (!getAccessToken()) return;
    setLoadingRoles(true);
    try {
      const [roleList, permList, assignmentList] = await Promise.all([
        rolesApi.list(),
        rolesApi.listPermissions().catch(() => FALLBACK_PERMISSIONS),
        rolesApi.listAssignments().catch(() => [] as RoleAssignment[]),
      ]);
      setRoles(roleList);
      if (permList.length > 0) setAvailablePermissions(permList);
      setAssignments(assignmentList);
    } catch {
      // Non-admin or roles endpoint unavailable
    } finally {
      setLoadingRoles(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (authLoading || !user || !canManageRoles) return;
    loadRolesData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user, canManageRoles]);

  const openCreateModal = () => {
    setEditing(null);
    setFormName("");
    setFormSlug("");
    setFormKind("club");
    setFormDesc("");
    setFormActive(true);
    setEditorOpen(true);
  };

  const openEditModal = (comm: Community) => {
    setEditing(comm);
    setFormName(comm.name);
    setFormSlug(comm.slug);
    setFormKind(comm.kind);
    setFormDesc(comm.description);
    setFormActive(comm.is_active);
    setEditorOpen(true);
  };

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
    setAssignRoleId(allowedPreset);
    setAssignUserEmail("");
    setAssignScopeType(canManageRolesGlobally ? "global" : "community");
    setAssignCommunityId(scopedAssignCommunities[0]?.id || "");
    setAssignModalOpen(true);
  };

  const handleSaveCommunity = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editing) {
        await communitiesApi.update(editing.id, {
          name: formName.trim(),
          slug: formSlug.trim() || undefined,
          kind: formKind,
          description: formDesc.trim(),
          is_active: formActive,
        });
        setNotice(`Updated ${formName.trim()}.`);
      } else {
        await communitiesApi.create({
          name: formName.trim(),
          slug: formSlug.trim() || undefined,
          kind: formKind,
          description: formDesc.trim(),
          is_active: formActive,
        });
        setNotice(`Created ${formName.trim()}.`);
      }
      setEditorOpen(false);
      await loadData(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save community.");
    } finally {
      setSaving(false);
    }
  };

  const handleHandover = async (e: FormEvent) => {
    e.preventDefault();
    if (!handoverTarget) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const leadEmails = leadEmailsText
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await communitiesApi.assignLeadership(handoverTarget.id, {
        coordinator_email: coordEmail.trim() || null,
        lead_emails: leadEmails,
      });
      setNotice(`Leadership handed over for ${handoverTarget.name}.`);
      setHandoverTarget(null);
      setCoordEmail("");
      setLeadEmailsText("");
      await loadData(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to assign leadership.");
    } finally {
      setSaving(false);
    }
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
      setActiveTab("roles");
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
      setError(err instanceof ApiError ? err.message : "Failed to remove role assignment.");
    }
  };

  const togglePermission = (perm: string) => {
    setRolePermissions((prev) => ({
      ...prev,
      [perm]: !prev[perm],
    }));
  };

  const modalBackdropClass =
    "fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/20 p-4 backdrop-blur-sm";
  const modalPanelClass =
    "my-auto w-full max-w-lg max-h-[90vh] overflow-y-auto glass-panel rounded-md p-6 flex flex-col gap-4";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Communities &amp; Roles
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage unified departments, student clubs, custom RBAC roles, and leadership handovers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canManageRoles && (
            <SlidingTabs
              ariaLabel="Section switcher"
              value={activeTab}
              onChange={(nextTab) => setActiveTab(nextTab)}
              options={[
                { value: "communities", label: "Communities" },
                { value: "roles", label: "Roles" },
              ]}
            />
          )}

          {activeTab === "communities" && (
            <SlidingTabs
              ariaLabel="Community filter"
              value={kindFilter}
              onChange={(nextFilter) => {
                setKindFilter(nextFilter);
                setPage(1);
              }}
              options={[
                { value: "all", label: "All" },
                { value: "department", label: "Departments" },
                { value: "club", label: "Clubs" },
              ]}
            />
          )}

          {(canManageRoles || canManageCommunities) && (
            <div className="flex flex-wrap items-center gap-2">
              {canManageRoles && (
                <button
                  type="button"
                  onClick={openCreateRoleModal}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded glass-input font-label text-label-md text-on-surface hover:border-primary hover:text-primary transition-colors"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add Role</span>
                </button>
              )}
              {canManageCommunities && (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add Community</span>
                </button>
              )}
            </div>
          )}
        </div>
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

      {activeTab === "communities" ? (
        /* Unified Departments & Clubs Table */
        <section className="glass-panel rounded-md overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-2">
            <h2 className="font-headline text-headline-sm text-on-surface">
              Departments &amp; Campus Clubs
            </h2>
            <span
              key={kindFilter}
              className={`font-body text-body-sm text-on-surface-muted tabular-nums transition-opacity duration-200 animate-backdrop-fade [animation-duration:180ms] ${
                loading ? "opacity-50" : "opacity-100"
              }`}
            >
              {visibleCommunities.length} communities
            </span>
          </div>

          {loading ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              Loading communities...
            </div>
          ) : visibleCommunities.length === 0 ? (
            <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
              No communities found.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto overflow-y-hidden md:overflow-visible [scrollbar-gutter:stable]">
                <table className="w-full min-w-[680px] md:min-w-0 md:table-fixed text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-5">Community</th>
                      <th className="py-2.5 px-4 md:w-28">Kind</th>
                      <th className="py-2.5 px-4 md:w-48">HOD / Coordinator</th>
                      <th className="py-2.5 px-4 md:w-20">Leads</th>
                      <th className="py-2.5 px-4 md:w-28">Status</th>
                      {canManageCommunities && <th className="py-2.5 px-5 md:w-48 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody
                    key={`${kindFilter}-${page}-${pageSize}`}
                    className="divide-y divide-border-footer font-body text-body-sm animate-backdrop-fade [animation-duration:180ms]"
                  >
                    {visibleCommunities
                      .slice(
                        (Math.min(
                          page,
                          Math.max(1, Math.ceil(visibleCommunities.length / pageSize))
                        ) -
                          1) *
                          pageSize,
                        Math.min(
                          page,
                          Math.max(1, Math.ceil(visibleCommunities.length / pageSize))
                        ) * pageSize
                      )
                      .map((comm) => (
                        <tr key={comm.id}>
                          <td className="py-3 px-5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-8 h-8 rounded bg-primary-container text-primary flex items-center justify-center shrink-0">
                                {comm.kind === "department" ? (
                                  <Building2 className="w-4 h-4" aria-hidden="true" />
                                ) : (
                                  <Users className="w-4 h-4" aria-hidden="true" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="font-medium text-on-surface truncate">
                                  {comm.name}
                                </div>
                                <div className="font-mono text-[11px] text-on-surface-muted truncate">
                                  {comm.slug}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-mono-sm text-on-surface-secondary">
                            {comm.kind}
                          </td>
                          <td className="py-3 px-4 text-on-surface-secondary truncate">
                            {comm.coordinator_name || "Unassigned"}
                          </td>
                          <td className="py-3 px-4 text-on-surface-secondary tabular-nums">
                            {comm.lead_user_ids.length}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-sm font-label text-label-sm ${
                                comm.is_active
                                  ? "bg-status-live-bg text-status-live"
                                  : "bg-surface-subtle text-on-surface-muted"
                              }`}
                            >
                              {comm.is_active ? "Active" : "Archived"}
                            </span>
                          </td>
                          {canManageCommunities && (
                            <td className="py-3 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(comm)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:text-primary"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHandoverTarget(comm);
                                    setCoordEmail("");
                                    setLeadEmailsText("");
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                                >
                                  <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Handover</span>
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={Math.min(page, Math.max(1, Math.ceil(visibleCommunities.length / pageSize)))}
                pageSize={pageSize}
                totalItems={visibleCommunities.length}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
              />
            </>
          )}
        </section>
      ) : (
        /* Roles & Global/Community Role Assignments */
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
                {canManageRoles && assignableRoles.length > 0 && (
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
                      {canManageRoles && <th className="py-2.5 px-5 md:w-56 text-right">Actions</th>}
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
                            {enabledCount} permissions
                          </td>
                          {canManageRoles && (
                            <td className="py-3 px-5 text-right whitespace-nowrap">
                              {editable ? (
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openAssignRoleModal(role.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded glass-input font-label text-label-sm text-primary hover:border-primary"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Assign</span>
                                  </button>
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
                          )}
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
                No role assignments yet. Use <strong>Assign Role</strong> above to grant global
                or community-scoped roles to users.
              </div>
            ) : (
              <div className="overflow-x-auto [scrollbar-gutter:stable]">
                <table className="w-full min-w-[640px] md:min-w-0 md:table-fixed text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                      <th className="py-2.5 px-5">User</th>
                      <th className="py-2.5 px-4 md:w-44">Role</th>
                      <th className="py-2.5 px-4 md:w-48">Scope</th>
                      {canManageRoles && <th className="py-2.5 px-5 md:w-28 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-footer font-body text-body-sm">
                    {assignments.map((a) => {
                      const canRemove = isSuperAdmin || a.role_rank < actorMaxRank;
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
                          {canManageRoles && (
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
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {!canManageCommunities && !canManageRoles && (
        <p className="font-body text-body-sm text-on-surface-muted">
          Read-only view. Sign in as an authorized administrator with{" "}
          <code className="font-mono text-mono-sm">communities.manage</code> or{" "}
          <code className="font-mono text-mono-sm">roles.manage</code> to manage communities or
          roles.
        </p>
      )}

      {/* Create / Edit Community Modal */}
      {mounted &&
        editorOpen &&
        createPortal(
          <div className={modalBackdropClass}>
            <div className={modalPanelClass}>
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-headline-md text-on-surface">
                  {editing ? "Edit Community" : "Add Community"}
                </h2>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setEditorOpen(false)}
                  className="p-1 rounded hover:bg-surface-subtle text-on-surface-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveCommunity} className="flex flex-col gap-3.5">
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface">Name</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="h-10 px-3 rounded glass-input font-body text-body-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="font-label text-label-sm text-on-surface">Kind</label>
                    <select
                      value={formKind}
                      onChange={(e) => setFormKind(e.target.value as CommunityKind)}
                      className="h-10 px-3 rounded glass-input font-body text-body-sm"
                    >
                      <option value="department">Department</option>
                      <option value="club">Club</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="font-label text-label-sm text-on-surface">Slug</label>
                    <input
                      value={formSlug}
                      onChange={(e) => setFormSlug(e.target.value)}
                      placeholder="auto-generated"
                      className="h-10 px-3 rounded glass-input font-mono text-mono-sm"
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface">Description</label>
                  <textarea
                    rows={3}
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    className="p-3 rounded glass-input font-body text-body-sm"
                  />
                </div>
                <label className="inline-flex items-center gap-2 font-label text-label-sm text-on-surface">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="rounded border-border-strong text-primary focus:ring-primary"
                  />
                  Active community
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditorOpen(false)}
                    className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
                  >
                    {saving ? "Saving..." : "Save"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Annual Handover Modal */}
      {mounted &&
        handoverTarget &&
        createPortal(
          <div className={modalBackdropClass}>
            <div className={modalPanelClass}>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-headline text-headline-md text-on-surface">
                    Annual Leadership Handover
                  </h2>
                  <p className="font-body text-body-sm text-on-surface-muted">
                    {handoverTarget.name} ({handoverTarget.kind})
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close handover modal"
                  onClick={() => setHandoverTarget(null)}
                  className="p-1 rounded hover:bg-surface-subtle text-on-surface-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleHandover} className="flex flex-col gap-3.5">
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface">
                    {handoverTarget.kind === "department"
                      ? "Incoming HOD Email"
                      : "Incoming Coordinator Email"}
                  </label>
                  <input
                    type="email"
                    value={coordEmail}
                    onChange={(e) => setCoordEmail(e.target.value)}
                    placeholder="hod@example.com"
                    className="h-10 px-3 rounded glass-input font-body text-body-sm"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-label text-label-sm text-on-surface">
                    Student Lead Emails (comma-separated)
                  </label>
                  <textarea
                    rows={2}
                    value={leadEmailsText}
                    onChange={(e) => setLeadEmailsText(e.target.value)}
                    placeholder="lead1@example.com, lead2@example.com"
                    className="p-3 rounded glass-input font-body text-body-sm"
                  />
                </div>
                <p className="font-body text-label-sm text-on-surface-muted">
                  All past events, certificates, OD letters, and reports stay preserved under{" "}
                  <strong>{handoverTarget.name}</strong>.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setHandoverTarget(null)}
                    className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
                  >
                    {saving ? "Handing over..." : "Apply Handover"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Create / Edit Role Modal */}
      {mounted &&
        roleModalOpen &&
        createPortal(
          <div className={modalBackdropClass}>
            <div className={modalPanelClass}>
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-headline-md text-on-surface">
                  {editingRole ? "Edit Role" : "Add Role"}
                </h2>
                <button
                  type="button"
                  aria-label="Close role modal"
                  onClick={() => setRoleModalOpen(false)}
                  className="p-1 rounded hover:bg-surface-subtle text-on-surface-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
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
                        className="inline-flex items-center gap-2 font-mono text-[12px] text-on-surface-secondary cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(rolePermissions[perm])}
                          onChange={() => togglePermission(perm)}
                          className="rounded border-border-strong text-primary focus:ring-primary"
                        />
                        <span className="truncate">{perm}</span>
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
            </div>
          </div>,
          document.body
        )}

      {/* Assign Role Modal */}
      {mounted &&
        assignModalOpen &&
        createPortal(
          <div className={modalBackdropClass}>
            <div className={modalPanelClass}>
              <div className="flex items-center justify-between">
                <h2 className="font-headline text-headline-md text-on-surface">
                  Assign Role to User
                </h2>
                <button
                  type="button"
                  aria-label="Close assign role modal"
                  onClick={() => setAssignModalOpen(false)}
                  className="p-1 rounded hover:bg-surface-subtle text-on-surface-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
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
                      disabled={!canManageRolesGlobally}
                      onChange={(e) =>
                        setAssignScopeType(e.target.value as "global" | "community")
                      }
                      className="h-10 px-3 rounded glass-input font-body text-body-sm disabled:opacity-70"
                    >
                      {canManageRolesGlobally && <option value="global">Global</option>}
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
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
