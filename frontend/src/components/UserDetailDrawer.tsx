"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRightLeft,
  Shield,
  UserMinus,
  UserX,
  X,
} from "lucide-react";

import type { RoleAssignment } from "@/lib/api";

export interface GroupedUser {
  userId: string;
  fullName: string;
  email: string;
  baseRole: string;
  accountType: string;
  isSuperuser: boolean;
  departmentId: string | null;
  departmentName: string;
  avatarUrl: string | null;
  programLevel: string | null;
  yearOfStudy: number | null;
  rollNumber: string | null;
  designation: string | null;
  staffId: string | null;
  phone: string;
  hasRole: boolean;
  /** Active RoleAssignment rows for this user, sorted by role_rank desc, role_name asc, community_name asc */
  roleAssignments: RoleAssignment[];
  /** Highest-rank active RoleAssignment if assigned, else the unassigned placeholder row */
  primaryAssignment: RoleAssignment;
  /** Highest role_rank among active assignments, or -1 if unassigned */
  highestRank: number;
}

export function getUserInitials(fullName: string, email: string): string {
  const cleaned = fullName.trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  const emailName = email.split("@")[0]?.trim();
  return emailName ? emailName.slice(0, 2).toUpperCase() : "U";
}

export function formatAccountTypeLabel(accountType: string): string {
  const normalized = accountType.trim().toLowerCase();
  if (normalized === "staff") return "Staff";
  if (normalized === "student") return "Student";
  return normalized ? normalized.charAt(0).toUpperCase() + normalized.slice(1) : "—";
}

export function formatDesignationLabel(designation: string | null): string | null {
  if (!designation) return null;
  const normalized = designation.trim().toLowerCase();
  if (normalized === "teacher") return "Teacher / Faculty";
  if (normalized === "hod") return "HOD";
  if (normalized === "principal") return "Principal";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function formatYearOfStudy(year: number | null): string | null {
  if (!year || !Number.isFinite(year)) return null;
  if (year === 1) return "1st Year";
  if (year === 2) return "2nd Year";
  if (year === 3) return "3rd Year";
  return `${year}th Year`;
}

export function formatProgramAndYear(
  programLevel: string | null,
  yearOfStudy: number | null
): string {
  const parts: string[] = [];
  if (programLevel && programLevel.trim()) parts.push(programLevel.trim());
  const yearLabel = formatYearOfStudy(yearOfStudy);
  if (yearLabel) parts.push(yearLabel);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export function formatScopeLabel(assignment: RoleAssignment): string {
  return assignment.scope_type === "community"
    ? assignment.community_name || "Community"
    : "Global";
}

export interface UserDetailDrawerProps {
  user: GroupedUser | null;
  isSelf: boolean;
  isAdminUser: boolean;
  assignableRolesCount: number;
  canModifyAssignment: (a: RoleAssignment) => boolean;
  canChangeUserRole: boolean;
  modifiableAssignments: RoleAssignment[];
  revokingAssignmentId: string | null;
  suspendClose: boolean;
  onClose: () => void;
  onChangeRole: (assignment: RoleAssignment) => void;
  onRevokeAssignment: (assignment: RoleAssignment) => void;
  onDeleteAccount: (target: GroupedUser) => void;
}

export function UserDetailDrawer({
  user,
  isSelf,
  isAdminUser,
  assignableRolesCount,
  canModifyAssignment,
  canChangeUserRole,
  modifiableAssignments,
  revokingAssignmentId,
  suspendClose,
  onClose,
  onChangeRole,
  onRevokeAssignment,
  onDeleteAccount,
}: UserDetailDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [showRemovePicker, setShowRemovePicker] = useState(false);

  const open = Boolean(user);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setImgFailed(false);
    setShowRemovePicker(false);
  }, [user?.userId, user?.avatarUrl]);

  useEffect(() => {
    if (modifiableAssignments.length <= 1) {
      setShowRemovePicker(false);
    }
  }, [modifiableAssignments.length]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !suspendClose) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, suspendClose, onClose]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!mounted || !user) return null;

  const accountTypeLabel = formatAccountTypeLabel(user.accountType);
  const designationLabel = formatDesignationLabel(user.designation);
  const initials = getUserInitials(user.fullName, user.email);
  const canRemoveAny = user.hasRole && modifiableAssignments.length > 0;
  const changeRoleTarget = modifiableAssignments[0] ?? user.primaryAssignment;
  const showFooterActions = canChangeUserRole || canRemoveAny || isAdminUser;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !suspendClose) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[45] flex items-end md:items-stretch md:justify-end bg-slate-900/25 backdrop-blur-sm"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Details for ${user.fullName}`}
        className="glass-modal w-full max-h-[90dvh] rounded-t-2xl border-t border-white/60 pb-[env(safe-area-inset-bottom)] md:pb-0 md:h-full md:max-h-none md:w-full md:max-w-md lg:max-w-[460px] md:rounded-none md:rounded-l-xl md:border-t-0 md:border-l flex flex-col overflow-hidden"
      >
        {/* Mobile sheet handle */}
        <div className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="h-1 w-10 rounded-full bg-on-surface-muted/30" aria-hidden="true" />
        </div>

        {/* Sticky Header */}
        <div className="px-5 py-4 border-b border-border-subtle/80 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-full bg-primary-container border border-border-strong text-primary font-label text-label-md font-semibold flex items-center justify-center shrink-0 overflow-hidden">
              {user.avatarUrl && !imgFailed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatarUrl}
                  alt={user.fullName}
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                initials
              )}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="font-headline text-headline-md text-on-surface truncate">
                  {user.fullName}
                </h2>
                {isSelf && (
                  <span className="px-1.5 py-0.5 rounded-sm bg-surface-subtle border border-border-subtle text-[10px] font-label text-on-surface-secondary shrink-0">
                    (You)
                  </span>
                )}
              </div>
              <p className="font-mono text-[12px] text-on-surface-muted truncate">
                {user.email}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close user details"
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-surface-subtle text-on-surface-muted hover:text-on-surface transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-5">
          {/* Status & RBAC Summary Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {user.hasRole ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-status-live-bg border border-status-live/25 text-status-live font-label text-label-sm">
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {user.roleAssignments.length === 1
                    ? "Assigned"
                    : `${user.roleAssignments.length} Roles`}
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-status-warning-bg border border-status-warning/25 text-status-warning font-label text-label-sm">
                No Role
              </span>
            )}
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface-subtle border border-border-subtle text-on-surface-secondary font-label text-label-sm">
              {accountTypeLabel}
            </span>
            {user.isSuperuser && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-primary-container border border-border-strong text-primary font-label text-label-sm">
                Superuser
              </span>
            )}
            {user.hasRole && user.highestRank >= 0 && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-surface/80 border border-border-subtle text-on-surface-secondary font-mono text-[11px] tabular-nums">
                Rank {user.highestRank}
              </span>
            )}
          </div>

          {/* Profile Details */}
          <section className="flex flex-col gap-2">
            <h3 className="font-label text-label-sm text-on-surface-secondary uppercase tracking-wide">
              Profile Details
            </h3>
            <dl className="divide-y divide-border-footer rounded-md glass-subtle border border-border-subtle px-4 py-0.5 font-body text-body-sm">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary shrink-0">Account Type</dt>
                <dd className="font-medium text-on-surface text-right">
                  {designationLabel
                    ? `${accountTypeLabel} · ${designationLabel}`
                    : accountTypeLabel}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary shrink-0">Department</dt>
                <dd className="font-medium text-on-surface text-right">
                  {user.departmentName || "—"}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary shrink-0">Program / Year</dt>
                <dd className="font-medium text-on-surface text-right">
                  {formatProgramAndYear(user.programLevel, user.yearOfStudy)}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary shrink-0">Roll Number</dt>
                <dd className="font-mono text-mono-sm text-on-surface text-right">
                  {user.rollNumber || "—"}
                </dd>
              </div>
              {user.staffId && (
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Staff ID</dt>
                  <dd className="font-mono text-mono-sm text-on-surface text-right">
                    {user.staffId}
                  </dd>
                </div>
              )}
              {user.phone && (
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-on-surface-secondary shrink-0">Phone</dt>
                  <dd className="font-mono text-mono-sm text-on-surface text-right">
                    {user.phone}
                  </dd>
                </div>
              )}
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-on-surface-secondary shrink-0">Role Status</dt>
                <dd className="text-right">
                  {user.hasRole ? (
                    <span className="font-medium text-status-live">Active</span>
                  ) : (
                    <span className="font-medium text-status-warning">
                      Unassigned (No Role)
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </section>

          {/* Current Role(s) & Scope */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-label text-label-sm text-on-surface-secondary uppercase tracking-wide">
                Roles &amp; Scope
              </h3>
              <span className="font-body text-[12px] text-on-surface-muted tabular-nums">
                {user.roleAssignments.length}{" "}
                {user.roleAssignments.length === 1 ? "assignment" : "assignments"}
              </span>
            </div>

            {!user.hasRole ? (
              <div className="p-3.5 rounded-md bg-status-warning-bg border border-status-warning/25 text-status-warning font-body text-body-sm">
                This user currently has no assigned RBAC role (<strong>No Role</strong>).
                Their account remains active and can be assigned a role anytime.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {user.roleAssignments.map((assignment) => {
                  const modifiable = canModifyAssignment(assignment);
                  const scopeLabel = formatScopeLabel(assignment);
                  const isRevokingThis =
                    Boolean(assignment.id) && revokingAssignmentId === assignment.id;
                  return (
                    <div
                      key={assignment.id ?? `${assignment.role_id}-${scopeLabel}`}
                      className="p-3.5 rounded-md bg-surface/80 border border-border-subtle flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-on-surface text-body-sm">
                              {assignment.role_name || "Role"}
                            </span>
                            {assignment.role_rank !== null && (
                              <span className="font-mono text-[11px] text-on-surface-muted tabular-nums">
                                (Rank {assignment.role_rank})
                              </span>
                            )}
                          </div>
                          {assignment.role_slug && (
                            <div className="font-mono text-[11px] text-on-surface-muted truncate mt-0.5">
                              {assignment.role_slug}
                            </div>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-sm bg-primary-container/70 border border-border-subtle text-primary font-label text-[11px] shrink-0">
                          {scopeLabel}
                        </span>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1 border-t border-border-footer">
                        {modifiable ? (
                          <>
                            {assignableRolesCount > 0 && (
                              <button
                                type="button"
                                onClick={() => onChangeRole(assignment)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input font-label text-[11px] text-on-surface-secondary hover:border-primary hover:text-primary"
                              >
                                <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                                <span>Change</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isRevokingThis || revokingAssignmentId !== null}
                              onClick={() => onRevokeAssignment(assignment)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-input font-label text-[11px] text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50"
                            >
                              <UserMinus className="w-3 h-3" aria-hidden="true" />
                              <span>{isRevokingThis ? "Removing…" : "Remove"}</span>
                            </button>
                          </>
                        ) : (
                          <span className="font-label text-[11px] text-on-surface-muted">
                            Restricted
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Sticky Footer Actions */}
        {showFooterActions && (
          <div className="px-5 py-4 border-t border-border-subtle/80 bg-surface/65 flex flex-col gap-3 shrink-0">
            {showRemovePicker && modifiableAssignments.length > 1 && (
              <div className="p-3 rounded-md glass-subtle border border-border-subtle flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-label text-label-sm text-on-surface">
                    Select role assignment to remove
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRemovePicker(false)}
                    className="font-label text-[11px] text-primary hover:underline"
                  >
                    Cancel
                  </button>
                </div>
                <div className="flex flex-col gap-1.5">
                  {modifiableAssignments.map((assignment) => {
                    const isRevokingThis =
                      Boolean(assignment.id) && revokingAssignmentId === assignment.id;
                    return (
                      <div
                        key={assignment.id ?? assignment.role_id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-surface/85 border border-border-subtle"
                      >
                        <span className="font-body text-[12px] text-on-surface truncate">
                          {assignment.role_name} · {formatScopeLabel(assignment)}
                        </span>
                        <button
                          type="button"
                          disabled={isRevokingThis || revokingAssignmentId !== null}
                          onClick={() => onRevokeAssignment(assignment)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded glass-input font-label text-[11px] text-on-surface-secondary hover:border-primary hover:text-primary shrink-0 disabled:opacity-50"
                        >
                          <UserMinus className="w-3 h-3" aria-hidden="true" />
                          <span>{isRevokingThis ? "Removing…" : "Remove"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {canChangeUserRole && (
                <button
                  type="button"
                  onClick={() => onChangeRole(changeRoleTarget)}
                  className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm transition-colors"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Change Role</span>
                </button>
              )}
              {canRemoveAny && (
                <button
                  type="button"
                  disabled={revokingAssignmentId !== null}
                  onClick={() => {
                    if (modifiableAssignments.length === 1) {
                      onRevokeAssignment(modifiableAssignments[0]);
                    } else {
                      setShowRemovePicker((prev) => !prev);
                    }
                  }}
                  className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded glass-input font-label text-label-sm text-on-surface-secondary hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {modifiableAssignments.length === 1 &&
                    revokingAssignmentId === modifiableAssignments[0].id
                      ? "Removing…"
                      : "Remove Role"}
                  </span>
                </button>
              )}
            </div>

            {isAdminUser && (
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  disabled={isSelf}
                  title={
                    isSelf
                      ? "You cannot delete your own account"
                      : `Delete account ${user.email}`
                  }
                  onClick={() => onDeleteAccount(user)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded glass-input font-label text-label-sm text-status-danger hover:border-status-danger/40 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Delete Account</span>
                </button>
                {isSelf && (
                  <p className="text-center font-body text-[11px] text-on-surface-muted">
                    Disabled for your signed-in account (You).
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
