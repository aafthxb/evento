"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowRightLeft, Building2, Pencil, Plus, Users, X } from "lucide-react";

import { PaginationBar } from "@/components/PaginationBar";
import { SlidingTabs } from "@/components/ui/SlidingTabs";

import {
  ApiError,
  authApi,
  communitiesApi,
  getAccessToken,
  type Community,
  type CommunityKind,
  type Profile,
} from "@/lib/api";

export function AdminCommunitiesPanel() {
  const [communities, setCommunities] = useState<Community[]>([]);
  const [kindFilter, setKindFilter] = useState<"all" | CommunityKind>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [user, setUser] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create / Edit modal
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

  const canManage = Boolean(
    user && (user.base_role === "admin" || user.permissions.includes("communities.manage"))
  );

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await communitiesApi.list({
        kind: kindFilter === "all" ? undefined : kindFilter,
        activeOnly: false,
      });
      setCommunities(list);
    } catch {
      setError("Could not load communities. Verify the Django API is running.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindFilter]);

  useEffect(() => {
    if (!getAccessToken()) return;
    authApi
      .me()
      .then((profile) => setUser(profile))
      .catch(() => setUser(null));
  }, []);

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
      await loadData();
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
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to assign leadership.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-on-surface">
            Communities &amp; Roles
          </h1>
          <p className="font-body text-body-md text-on-surface-secondary">
            Manage unified departments and student clubs, plus one-click annual leadership handovers.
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

          {canManage && (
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

      {/* Unified Departments & Clubs Table */}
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
            {communities.length} communities
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center font-body text-body-sm text-on-surface-muted">
            Loading communities...
          </div>
        ) : communities.length === 0 ? (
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
                  {canManage && <th className="py-2.5 px-5 md:w-48 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody
                key={`${kindFilter}-${page}-${pageSize}`}
                className="divide-y divide-border-footer font-body text-body-sm animate-backdrop-fade [animation-duration:180ms]"
              >
                {communities
                  .slice((Math.min(page, Math.max(1, Math.ceil(communities.length / pageSize))) - 1) * pageSize, Math.min(page, Math.max(1, Math.ceil(communities.length / pageSize))) * pageSize)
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
                          <div className="font-medium text-on-surface truncate">{comm.name}</div>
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
                    {canManage && (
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
            page={Math.min(page, Math.max(1, Math.ceil(communities.length / pageSize)))}
            pageSize={pageSize}
            totalItems={communities.length}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
          />
        </>
        )}
      </section>

      {!canManage && (
        <p className="font-body text-body-sm text-on-surface-muted">
          Read-only view. Sign in as an Admin with{" "}
          <code className="font-mono text-mono-sm">communities.manage</code> to create communities or
          perform annual leadership handovers.
        </p>
      )}

      {/* Create / Edit Community Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 bg-on-surface/30 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md glass-panel rounded-md p-6 flex flex-col gap-4">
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
        </div>
      )}

      {/* Annual Handover Modal */}
      {handoverTarget && (
        <div className="fixed inset-0 z-50 bg-on-surface/30 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md glass-panel rounded-md p-6 flex flex-col gap-4">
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
        </div>
      )}
    </div>
  );
}
