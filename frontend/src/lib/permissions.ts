import type { Profile } from "@/lib/api";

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

export function canViewAuditLogs(user: Profile | null | undefined): boolean {
  return isAdmin(user);
}

export function canManageCommunities(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (isAdmin(user) || user.permissions.includes("communities.manage"))
  );
}

export function canManageRoles(user: Profile | null | undefined): boolean {
  return Boolean(user && (isAdmin(user) || user.can_manage_roles));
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
