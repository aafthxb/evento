import type { EventDetail, Profile } from "@/lib/api";

const ADMIN_ROLE_SLUGS = new Set(["admin", "super_admin"]);

export function isAdmin(user: Profile | null | undefined): boolean {
  if (!user) return false;
  if (user.is_superuser) return true;
  if (ADMIN_ROLE_SLUGS.has(user.base_role)) return true;
  return Boolean(
    user.roles?.some(
      (role) => role.scope_type === "global" && ADMIN_ROLE_SLUGS.has(role.role_slug)
    )
  );
}

export function isPrincipal(user: Profile | null | undefined): boolean {
  if (!user) return false;
  if (user.base_role === "principal") return true;
  return Boolean(
    user.roles?.some(
      (role) => role.scope_type === "global" && role.role_slug === "principal"
    )
  );
}

export function canEditRoleDefinitions(
  user: Profile | null | undefined
): boolean {
  return isAdmin(user);
}

export function canViewAuditLogs(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("logs.view"))
  );
}

export function canManageCommunities(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("communities.manage"))
  );
}

export function canManageRoles(user: Profile | null | undefined): boolean {
  return Boolean(user && (isAdmin(user) || user.can_manage_roles));
}

/** Read-only Users directory access (roles.manage, users.view_all, or users.view_department). */
export function canViewUserDirectory(
  user: Profile | null | undefined
): boolean {
  return Boolean(
    user &&
      (isAdmin(user) ||
        user.can_manage_roles ||
        user.permissions.includes("users.view_all") ||
        user.permissions.includes("users.view_department"))
  );
}

export function canAccessCommunitiesAndRoles(
  user: Profile | null | undefined
): boolean {
  return canManageCommunities(user) || canManageRoles(user);
}

export function canViewManagedEvents(
  user: Profile | null | undefined
): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("event.view_manage"))
  );
}

export function canCreateAccounts(user: Profile | null | undefined): boolean {
  return Boolean(
    user &&
      (isAdmin(user) ||
        user.can_create_accounts ||
        user.permissions.includes("accounts.create"))
  );
}

export function canEditAccounts(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("accounts.edit"))
  );
}

export function canDeleteAccounts(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("accounts.delete"))
  );
}

export function getCreatableAccountRoles(
  user: Profile | null | undefined
): string[] {
  if (!user) return [];
  if (user.creatable_account_roles && user.creatable_account_roles.length > 0) {
    return user.creatable_account_roles;
  }
  if (isAdmin(user) || isPrincipal(user)) {
    return ["student", "teacher", "hod", "principal"];
  }
  if (user.permissions.includes("accounts.create")) {
    if (
      user.base_role === "hod" ||
      (user.account_creation_department_ids?.length ?? 0) > 0
    ) {
      return ["student", "teacher", "hod"];
    }
    return ["student", "teacher", "hod", "principal"];
  }
  return [];
}

export function getAccountCreationDepartmentIds(
  user: Profile | null | undefined
): string[] {
  return user?.account_creation_department_ids ?? [];
}

export function isEventCreator(
  event: Pick<EventDetail, "created_by_id"> | null | undefined,
  user: Pick<Profile, "id"> | null | undefined
): boolean {
  return Boolean(event?.created_by_id && user?.id && event.created_by_id === user.id);
}

export function canManageOwnEvent(
  event: Pick<EventDetail, "created_by_id" | "status"> | null | undefined,
  user: Pick<Profile, "id"> | null | undefined
): boolean {
  return isEventCreator(event, user) && event?.status !== "pending_approval";
}

export function canApproveEventGuests(
  event:
    | Pick<EventDetail, "created_by_id" | "can_verify" | "can_edit">
    | null
    | undefined,
  user: Pick<Profile, "id"> | null | undefined
): boolean {
  if (!event) return false;
  if (event.can_verify || event.can_edit) return true;
  return Boolean(user?.id && event.created_by_id === user.id);
}
