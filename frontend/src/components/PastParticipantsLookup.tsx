"use client";

import { useEffect, useState } from "react";
import { Lock, Search, Users } from "lucide-react";

import { useAuth } from "@/components/AuthProvider";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  ApiError,
  eventsApi,
  type PastParticipant,
} from "@/lib/api";

interface PastParticipantsLookupProps {
  eventId: string;
  isPast: boolean;
}

export function PastParticipantsLookup({ eventId, isPast }: PastParticipantsLookupProps) {
  const { user } = useAuth();
  const [participants, setParticipants] = useState<PastParticipant[]>([]);
  const [search, setSearch] = useState("");
  const [programLevel, setProgramLevel] = useState<"" | "UG" | "PG">("");
  const [statusFilter, setStatusFilter] = useState<"" | "attended" | "partial" | "registered">("");
  const [loading, setLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canRead = Boolean(
    user &&
      ((isPast && user.permissions.includes("attendance.view_all_past")) ||
        user.base_role === "admin" ||
        user.base_role === "principal" ||
        user.base_role === "hod" ||
        user.base_role === "teacher")
  );

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    setLoading(true);
    setForbidden(false);
    setError(null);
    eventsApi
      .listParticipants(eventId, {
        search: search.trim() || undefined,
        programLevel: programLevel || undefined,
        status: statusFilter || undefined,
        verifiedOnly: isPast,
      })
      .then((rows) => {
        if (active) setParticipants(rows);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 403) {
          setForbidden(true);
        } else {
          setError("Could not load participant list.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canRead, eventId, search, programLevel, statusFilter, isPast]);

  if (!canRead || forbidden) {
    return null;
  }

  return (
    <section className="glass-panel rounded-md overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded bg-primary-container text-primary flex items-center justify-center shrink-0">
            <Users className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-headline text-headline-sm text-on-surface flex items-center gap-1.5">
              <span>Verified Participant Lookup</span>
              <Lock className="w-3.5 h-3.5 text-on-surface-muted" aria-hidden="true" />
            </h2>
            <p className="font-body text-label-sm text-on-surface-muted">
              Faculty read-only access for verified event attendees
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-on-surface-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, phone, email, roll number..."
              className="h-9 pl-8 pr-3 rounded glass-input font-body text-body-sm text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary w-56"
            />
          </div>
          <select
            value={programLevel}
            onChange={(e) => setProgramLevel(e.target.value as "" | "UG" | "PG")}
            aria-label="Filter by program level"
            className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary"
          >
            <option value="">All UG/PG</option>
            <option value="UG">UG</option>
            <option value="PG">PG</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "" | "attended" | "partial" | "registered")
            }
            aria-label="Filter by attendance status"
            className="h-9 px-2.5 rounded glass-input font-label text-label-sm text-on-surface-secondary"
          >
            <option value="">All Statuses</option>
            <option value="attended">Attended</option>
            <option value="partial">Partial</option>
            <option value="registered">Registered</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="px-5 py-3 text-status-danger font-body text-body-sm bg-status-danger-bg">
          {error}
        </div>
      )}

      {loading ? (
        <div className="overflow-x-auto" aria-busy="true" aria-label="Loading participants">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                <th className="py-2.5 px-4">Student</th>
                <th className="py-2.5 px-3">Cohort</th>
                <th className="py-2.5 px-3">Roll Number</th>
                <th className="py-2.5 px-3">Tier</th>
                <th className="py-2.5 px-3">Scans</th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-footer">
              {Array.from({ length: 5 }).map((_, idx) => (
                <tr key={idx}>
                  <td className="py-2.5 px-4">
                    <div className="flex flex-col gap-1.5">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-3 w-40" />
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <Skeleton className="h-4 w-24" />
                  </td>
                  <td className="py-2.5 px-3">
                    <Skeleton className="h-4 w-16" />
                  </td>
                  <td className="py-2.5 px-3">
                    <Skeleton className="h-4 w-20" />
                  </td>
                  <td className="py-2.5 px-3">
                    <Skeleton className="h-4 w-16" />
                  </td>
                  <td className="py-2.5 px-3">
                    <Skeleton className="h-5 w-20 rounded-sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : participants.length === 0 ? (
        <div className="p-6 text-center font-body text-body-sm text-on-surface-muted">
          No verified participants match this filter.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle bg-surface-subtle/40 font-label text-label-sm text-on-surface-secondary">
                <th className="py-2.5 px-4">Student</th>
                <th className="py-2.5 px-3">Cohort</th>
                <th className="py-2.5 px-3">Roll Number</th>
                <th className="py-2.5 px-3">Tier</th>
                <th className="py-2.5 px-3">Scans</th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-footer font-body text-body-sm">
              {participants.map((p) => (
                <tr key={p.registration_id}>
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-on-surface">{p.full_name}</div>
                    <div className="text-label-sm text-on-surface-muted">{p.email}</div>
                  </td>
                  <td className="py-2.5 px-3 text-on-surface-secondary whitespace-nowrap">
                    {[p.program_level, p.department_name, p.year_of_study ? `Y${p.year_of_study}` : ""]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-mono-sm text-on-surface-secondary">
                    {p.roll_number || "—"}
                  </td>
                  <td className="py-2.5 px-3 text-on-surface-secondary whitespace-nowrap">
                    {p.ticket_name || "General"}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-on-surface-secondary whitespace-nowrap">
                    {p.morning_scanned_at
                      ? `AM ${new Date(p.morning_scanned_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}`
                      : "—"}
                    {p.afternoon_scanned_at
                      ? ` · PM ${new Date(p.afternoon_scanned_at).toLocaleTimeString("en-IN", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}`
                      : ""}
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`px-2 py-0.5 rounded-sm font-label text-label-sm capitalize ${
                        p.status === "attended"
                          ? "bg-status-live-bg text-status-live"
                          : p.status === "partial"
                            ? "bg-status-warning-bg text-status-warning"
                            : "bg-primary-container text-primary"
                      }`}
                    >
                      {p.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
