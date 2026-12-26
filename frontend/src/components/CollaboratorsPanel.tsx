"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MailPlus, Trash2, UserCheck, Clock, X } from "lucide-react";

import { useToast } from "@/components/ToastProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  eventsApi,
  type CollaboratorRole,
  type EventCollaborator,
} from "@/lib/api";

const ROLE_OPTIONS: { value: CollaboratorRole; label: string; desc: string }[] = [
  { value: "editor", label: "Editor", desc: "Edit details & templates (cannot delete event)" },
  { value: "scanner", label: "Scanner", desc: "QR camera scanner & manual check-in" },
  { value: "verifier", label: "Verifier", desc: "Approve waitlist & verify UTR payments" },
  { value: "co_organizer", label: "Co-Organizer", desc: "Editor + Scanner + Verifier + Reports" },
];

interface CollaboratorsPanelProps {
  eventId: string;
  canManage: boolean;
}

export function CollaboratorsPanel({ eventId, canManage }: CollaboratorsPanelProps) {
  const toast = useToast();
  const [items, setItems] = useState<EventCollaborator[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<CollaboratorRole>("editor");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await eventsApi.listCollaborators(eventId);
      setItems(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load team collaborators.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const created = await eventsApi.inviteCollaborator(eventId, email.trim(), role);
      setEmail("");
      toast.success(
        created.is_pending
          ? `Invite saved for ${created.email} (links automatically when their account is created).`
          : `Added ${created.user_name || created.email} as ${created.event_role}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to invite collaborator.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (collab: EventCollaborator) => {
    setError(null);
    try {
      await eventsApi.removeCollaborator(eventId, collab.id);
      toast.success(`Removed ${collab.email} from this event.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to remove collaborator.");
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="glass-panel rounded-md p-5 flex flex-col gap-4">
        <div>
          <h2 className="font-headline text-headline-sm text-on-surface">
            Invite Team Collaborator
          </h2>
          <p className="font-body text-body-sm text-on-surface-muted">
            Access is strictly isolated to this single event. Unregistered emails stay pending until
            account creation.
          </p>
        </div>

        {canManage ? (
          <form onSubmit={handleInvite} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-6 flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@example.com"
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              />
            </div>
            <div className="md:col-span-4 flex flex-col gap-1">
              <label className="font-label text-label-sm text-on-surface">Event Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as CollaboratorRole)}
                className="h-10 px-3 rounded glass-input font-body text-body-sm"
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm disabled:opacity-60"
              >
                <MailPlus className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? "Adding..." : "Invite"}</span>
              </button>
            </div>
          </form>
        ) : (
          <p className="font-body text-body-sm text-on-surface-muted">
            Only the event approver, HOD/Coordinator, Principal, or Admin can invite or remove
            collaborators.
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-border-footer">
          {ROLE_OPTIONS.map((opt) => (
            <div key={opt.value} className="rounded bg-surface/60 border border-border-footer p-2.5">
              <div className="font-label text-label-sm text-on-surface">{opt.label}</div>
              <div className="font-body text-[11px] text-on-surface-muted mt-0.5">{opt.desc}</div>
            </div>
          ))}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded bg-status-danger-bg border border-status-danger/20 text-status-danger font-body text-body-sm flex items-start justify-between gap-2"
        >
          <span className="min-w-0">{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="p-0.5 rounded hover:bg-status-danger/10 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <section className="glass-panel rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between">
          <h3 className="font-headline text-headline-sm text-on-surface">Assigned Collaborators</h3>
          <span className="font-body text-body-sm text-on-surface-muted tabular-nums">
            {items.length} member(s)
          </span>
        </div>

        {loading ? (
          <div className="overflow-x-auto" aria-busy="true" aria-label="Loading collaborators">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                  <th className="py-2.5 px-5">Email / User</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  {canManage && <th className="py-2.5 px-5 text-right">Remove</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-footer">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx}>
                    <td className="py-3 px-5">
                      <div className="flex flex-col gap-1.5">
                        <Skeleton className="h-4 w-36" />
                        <Skeleton className="h-3 w-44" />
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <Skeleton className="h-5 w-24 rounded-sm" />
                    </td>
                    <td className="py-3 px-4">
                      <Skeleton className="h-5 w-20 rounded-sm" />
                    </td>
                    {canManage && (
                      <td className="py-3 px-5 text-right">
                        <Skeleton className="h-7 w-7 rounded inline-block" />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : items.length === 0 ? (
          <div className="p-6 text-center font-body text-body-sm text-on-surface-muted">
            No event collaborators invited yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                  <th className="py-2.5 px-5">Email / User</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  {canManage && <th className="py-2.5 px-5 text-right">Remove</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-footer font-body text-body-sm">
                {items.map((collab) => (
                  <tr key={collab.id}>
                    <td className="py-3 px-5">
                      <div className="font-medium text-on-surface">
                        {collab.user_name || collab.email}
                      </div>
                      {collab.user_name && (
                        <div className="text-label-sm text-on-surface-muted">{collab.email}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-mono-sm text-primary capitalize">
                      {collab.event_role.replace("_", " ")}
                    </td>
                    <td className="py-3 px-4">
                      {collab.is_pending ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-warning-bg text-status-warning font-label text-label-sm">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>Pending account</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-status-live-bg text-status-live font-label text-label-sm">
                          <UserCheck className="w-3 h-3" aria-hidden="true" />
                          <span>Active</span>
                        </span>
                      )}
                    </td>
                    {canManage && (
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemove(collab)}
                          aria-label={`Remove ${collab.email}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input text-status-danger hover:border-status-danger font-label text-label-sm"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
