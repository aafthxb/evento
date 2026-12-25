"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { AdminModal } from "@/components/AdminModal";
import { useAuth } from "@/components/AuthProvider";
import {
  CommunitiesManagerSkeleton,
  CommunitiesTableSkeleton,
} from "@/components/PageSkeletons";
import { PaginationBar } from "@/components/PaginationBar";
import { useToast } from "@/components/ToastProvider";
import { SlidingTabs } from "@/components/ui/SlidingTabs";
import {
  ApiError,
  CACHE_KEYS,
  communitiesApi,
  type Community,
  type CommunityKind,
} from "@/lib/api";
import { emitDataSync } from "@/lib/dataSync";
import { invalidateMemoryCache } from "@/lib/memoryCache";
import { canManageCommunities } from "@/lib/permissions";
import { useCommunitiesDirectory } from "@/lib/useCommunitiesDirectory";

function slugifyCommunity(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[-\s_]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function CommunitiesManager() {
  const router = useRouter();
  const { user, authLoading } = useAuth();
  const toast = useToast();
  const hasCommunityAccess = canManageCommunities(user);
  const { communities, loading, error, reload, upsertCommunity, removeCommunity } =
    useCommunitiesDirectory({
      enabled: !authLoading && Boolean(user) && hasCommunityAccess,
    });

  const [kindFilter, setKindFilter] = useState<"all" | CommunityKind>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  // Create / Edit Community modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Community | null>(null);
  const [formName, setFormName] = useState("");
  const [formSlug, setFormSlug] = useState("");
  const [formKind, setFormKind] = useState<CommunityKind>("club");
  const [formDesc, setFormDesc] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Annual handover modal
  const [handoverTarget, setHandoverTarget] = useState<Community | null>(null);
  const [coordEmail, setCoordEmail] = useState("");
  const [leadEmailsText, setLeadEmailsText] = useState("");
  const [handoverError, setHandoverError] = useState<string | null>(null);

  const visibleCommunities = useMemo(
    () =>
      kindFilter === "all"
        ? communities
        : communities.filter((c) => c.kind === kindFilter),
    [communities, kindFilter]
  );

  const trimmedName = formName.trim();
  const trimmedSlug = formSlug.trim();
  const effectiveSlug = useMemo(
    () =>
      trimmedSlug ? slugifyCommunity(trimmedSlug) : slugifyCommunity(trimmedName),
    [trimmedName, trimmedSlug]
  );

  const { nameConflict, slugConflict } = useMemo(() => {
    const others = communities.filter((c) => !editing || c.id !== editing.id);
    const normalizedName = trimmedName.toLowerCase();
    const normalizedSlug = effectiveSlug.toLowerCase();
    return {
      nameConflict: normalizedName
        ? others.find((c) => c.name.trim().toLowerCase() === normalizedName) ?? null
        : null,
      slugConflict: normalizedSlug
        ? others.find((c) => c.slug.trim().toLowerCase() === normalizedSlug) ?? null
        : null,
    };
  }, [communities, editing, trimmedName, effectiveSlug]);

  const hasConflict = Boolean(nameConflict || slugConflict);

  const totalPages = Math.max(1, Math.ceil(visibleCommunities.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  const openCreateModal = () => {
    const defaultKind: CommunityKind = kindFilter === "department" ? "department" : "club";
    setEditing(null);
    setFormName("");
    setFormSlug("");
    setFormKind(defaultKind);
    setFormDesc("");
    setFormActive(true);
    setConfirmingDelete(false);
    setModalError(null);
    setEditorOpen(true);
  };

  const openEditModal = (comm: Community) => {
    setEditing(comm);
    setFormName(comm.name);
    setFormSlug(comm.slug);
    setFormKind(comm.kind);
    setFormDesc(comm.description);
    setFormActive(comm.is_active);
    setConfirmingDelete(false);
    setModalError(null);
    setEditorOpen(true);
  };

  const closeEditorModal = () => {
    if (deleting) return;
    setEditorOpen(false);
    setConfirmingDelete(false);
    setModalError(null);
  };

  const closeHandoverModal = () => {
    setHandoverTarget(null);
    setHandoverError(null);
  };

  const handleSaveCommunity = async (e: FormEvent) => {
    e.preventDefault();
    if (!trimmedName || !effectiveSlug || hasConflict) return;
    const savedName = trimmedName;
    const savedKind = formKind;
    setSaving(true);
    setModalError(null);
    setDismissedError(null);
    try {
      const saved = editing
        ? await communitiesApi.update(editing.id, {
            name: savedName,
            slug: trimmedSlug,
            kind: savedKind,
            description: formDesc.trim(),
            is_active: formActive,
          })
        : await communitiesApi.create({
            name: savedName,
            slug: trimmedSlug || undefined,
            kind: savedKind,
            description: formDesc.trim(),
            is_active: formActive,
          });
      toast.success(editing ? `Updated ${saved.name}.` : `Created ${saved.name}.`);
      invalidateMemoryCache(CACHE_KEYS.communities("?active_only=false"));
      upsertCommunity(saved);
      emitDataSync(["communities", "users", "roles", "auth", "events"], {
        source: "CommunitiesManager",
        action: editing ? "update" : "create",
        communityId: saved.id,
        communityName: saved.name,
        departmentId: saved.kind === "department" ? saved.id : undefined,
        departmentName: saved.kind === "department" ? saved.name : undefined,
      });
      setEditorOpen(false);
      setConfirmingDelete(false);
      setModalError(null);
      if (kindFilter !== "all" && kindFilter !== saved.kind) {
        setKindFilter(saved.kind);
        setPage(1);
      } else if (!editing) {
        setPage(1);
      }
      router.refresh();
      await reload(true);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Failed to save community.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCommunity = async () => {
    if (!editing) return;
    const target = editing;
    setDeleting(true);
    setModalError(null);
    setDismissedError(null);
    try {
      const res = await communitiesApi.delete(target.id);
      removeCommunity(target.id);
      emitDataSync(["communities", "users", "roles", "auth", "events"], {
        source: "CommunitiesManager",
        action: "delete",
        communityId: target.id,
        communityName: target.name,
        departmentId: target.kind === "department" ? target.id : undefined,
        departmentName: "",
        deleted: true,
      });
      toast.success(res.detail || `Deleted ${target.name}.`);
      setEditorOpen(false);
      setConfirmingDelete(false);
      setEditing(null);
      setModalError(null);
      router.refresh();
      await reload(true);
    } catch (err) {
      setModalError(
        err instanceof ApiError ? err.message : "Failed to delete community."
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleHandover = async (e: FormEvent) => {
    e.preventDefault();
    if (!handoverTarget) return;
    setSaving(true);
    setHandoverError(null);
    setDismissedError(null);
    try {
      const leadEmails =
        handoverTarget.kind === "club"
          ? leadEmailsText
              .split(/[,\n]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
      const saved = await communitiesApi.assignLeadership(handoverTarget.id, {
        coordinator_email: coordEmail.trim() || null,
        lead_emails: leadEmails,
      });
      invalidateMemoryCache(CACHE_KEYS.communities("?active_only=false"));
      upsertCommunity(saved);
      emitDataSync(["communities", "roles", "users", "auth"], {
        source: "CommunitiesManager",
        action: "update",
        communityId: saved.id,
        communityName: saved.name,
      });
      toast.success(`Leadership handed over for ${saved.name}.`);
      setHandoverTarget(null);
      setHandoverError(null);
      setCoordEmail("");
      setLeadEmailsText("");
      router.refresh();
      await reload(true);
    } catch (err) {
      setHandoverError(
        err instanceof ApiError ? err.message : "Failed to assign leadership."
      );
    } finally {
      setSaving(false);
    }
  };

  if (authLoading) {
    return <CommunitiesManagerSkeleton />;
  }

  if (!user || !hasCommunityAccess) {
    return (
      <div className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Communities
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage academic departments, student clubs, and annual leadership handovers.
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
              ? "Sign in with an authorized account that has communities.manage permission to manage campus departments and clubs."
              : "Communities management requires Admin access or the communities.manage permission."}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
            {!user ? (
              <Link
                href="/register?mode=login&next=/communities"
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

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Communities
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage academic departments, student clubs, and annual leadership handovers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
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

          {hasCommunityAccess && (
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
      </header>

      {error && error !== dismissedError && (
        <div
          role="alert"
          className="px-4 py-3 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
        >
          <span className="min-w-0">{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setDismissedError(error)}
            className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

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
          <CommunitiesTableSkeleton />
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
                    {hasCommunityAccess && (
                      <th className="py-2.5 px-5 md:w-48 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody
                  key={`${kindFilter}-${currentPage}-${pageSize}`}
                  className="divide-y divide-border-footer font-body text-body-sm animate-backdrop-fade [animation-duration:180ms]"
                >
                  {visibleCommunities
                    .slice((currentPage - 1) * pageSize, currentPage * pageSize)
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
                          {comm.kind === "club" ? comm.lead_user_ids.length : "—"}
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
                        {hasCommunityAccess && (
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
                                  setHandoverError(null);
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
              page={currentPage}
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

      {/* Create / Edit Community Modal */}
      <AdminModal
        open={editorOpen}
        title={
          confirmingDelete
            ? "Delete Community"
            : editing
              ? "Edit Community"
              : "Add Community"
        }
        closeLabel="Close modal"
        onClose={closeEditorModal}
      >
        {confirmingDelete && editing ? (
          <div className="flex flex-col gap-4">
            <div className="p-3.5 rounded bg-status-danger-bg border border-status-danger/25 flex items-start gap-2.5 text-status-danger font-body text-body-sm">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                This permanently deletes the community. Scoped role assignments for this
                community will be removed and member department references will be cleared.
                Communities with linked events cannot be deleted — archive them instead.
              </span>
            </div>

            <dl className="divide-y divide-border-footer rounded glass-subtle border border-border-subtle px-4 py-1 font-body text-body-sm">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Name</dt>
                <dd className="font-medium text-on-surface text-right">
                  {editing.name}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Slug</dt>
                <dd className="font-mono text-mono-sm text-on-surface text-right">
                  {editing.slug}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary">Kind</dt>
                <dd className="font-mono text-mono-sm text-on-surface text-right">
                  {editing.kind}
                </dd>
              </div>
            </dl>

            {modalError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/30 text-status-danger font-body text-body-sm"
              >
                {modalError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setConfirmingDelete(false);
                  setModalError(null);
                }}
                className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary disabled:opacity-60"
              >
                Back
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteCommunity}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-status-danger text-white hover:opacity-90 font-label text-label-sm disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{deleting ? "Deleting..." : "Delete Community"}</span>
              </button>
            </div>
          </div>
        ) : (
        <form onSubmit={handleSaveCommunity} className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-on-surface">Name</label>
            <input
              required
              value={formName}
              aria-invalid={Boolean(nameConflict)}
              onChange={(e) => {
                setFormName(e.target.value);
                if (modalError) setModalError(null);
              }}
              className={`h-10 px-3 rounded glass-input font-body text-body-sm ${
                nameConflict ? "border-status-danger focus:ring-status-danger" : ""
              }`}
            />
            {nameConflict && (
              <p role="alert" className="font-body text-[12px] text-status-danger">
                Name already used by &ldquo;{nameConflict.name}&rdquo;.
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Kind</label>
              <select
                value={formKind}
                onChange={(e) => {
                  setFormKind(e.target.value as CommunityKind);
                  if (modalError) setModalError(null);
                }}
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
                aria-invalid={Boolean(slugConflict)}
                onChange={(e) => {
                  setFormSlug(e.target.value);
                  if (modalError) setModalError(null);
                }}
                placeholder="auto-generated"
                className={`h-10 px-3 rounded glass-input font-mono text-mono-sm ${
                  slugConflict ? "border-status-danger focus:ring-status-danger" : ""
                }`}
              />
              {slugConflict ? (
                <p role="alert" className="font-body text-[12px] text-status-danger">
                  Slug <code className="font-mono">{effectiveSlug}</code> already used by &ldquo;{slugConflict.name}&rdquo;.
                </p>
              ) : (
                trimmedSlug === "" &&
                effectiveSlug && (
                  <p className="font-body text-[11.5px] text-on-surface-muted truncate">
                    URL slug: <code className="font-mono">{effectiveSlug}</code>
                  </p>
                )
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-label text-label-sm text-on-surface">Description</label>
            <textarea
              rows={3}
              value={formDesc}
              onChange={(e) => {
                setFormDesc(e.target.value);
                if (modalError) setModalError(null);
              }}
              className="p-3 rounded glass-input font-body text-body-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 font-label text-label-sm text-on-surface">
            <input
              type="checkbox"
              checked={formActive}
              onChange={(e) => {
                setFormActive(e.target.checked);
                if (modalError) setModalError(null);
              }}
              className="rounded border-border-strong text-primary focus:ring-primary"
            />
            Active community
          </label>
          {modalError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/30 text-status-danger font-body text-body-sm"
            >
              {modalError}
            </div>
          )}
          <div
            className={`flex items-center gap-2 pt-2 ${
              editing ? "justify-between" : "justify-end"
            }`}
          >
            {editing && (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={() => {
                  setModalError(null);
                  setConfirmingDelete(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded glass-input border-status-danger/30 text-status-danger hover:bg-status-danger-bg hover:border-status-danger/50 font-label text-label-sm disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Delete</span>
              </button>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closeEditorModal}
                className="px-4 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !trimmedName || !effectiveSlug || hasConflict}
                className="px-4 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </form>
        )}
      </AdminModal>

      {/* Annual Handover Modal */}
      <AdminModal
        open={Boolean(handoverTarget)}
        title="Annual Leadership Handover"
        subtitle={
          handoverTarget ? `${handoverTarget.name} (${handoverTarget.kind})` : undefined
        }
        closeLabel="Close handover modal"
        onClose={closeHandoverModal}
      >
        {handoverTarget && (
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
                onChange={(e) => {
                  setCoordEmail(e.target.value);
                  if (handoverError) setHandoverError(null);
                }}
                placeholder="hod@example.com"
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              />
            </div>
            {handoverTarget.kind === "club" && (
              <div className="flex flex-col gap-1">
                <label className="font-label text-label-sm text-on-surface">
                  Student Lead Emails (comma-separated)
                </label>
                <textarea
                  rows={2}
                  value={leadEmailsText}
                  onChange={(e) => {
                    setLeadEmailsText(e.target.value);
                    if (handoverError) setHandoverError(null);
                  }}
                  placeholder="lead1@example.com, lead2@example.com"
                  className="p-3 rounded glass-input font-body text-body-sm"
                />
              </div>
            )}
            <p className="font-body text-label-sm text-on-surface-muted">
              All past events, certificates, OD letters, and reports stay preserved under{" "}
              <strong>{handoverTarget.name}</strong>.
            </p>
            {handoverError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded bg-status-danger-bg border border-status-danger/30 text-status-danger font-body text-body-sm"
              >
                {handoverError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeHandoverModal}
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
        )}
      </AdminModal>
    </div>
  );
}
