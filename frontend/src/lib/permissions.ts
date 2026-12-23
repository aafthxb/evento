import type { Profile } from "@/lib/api";

export function canManageCommunities(user: Profile | null | undefined): boolean {
  return Boolean(
    user && (user.is_superuser || user.permissions.includes("communities.manage"))
  );
}

export function canManageRoles(user: Profile | null | undefined): boolean {
  return Boolean(user && (user.is_superuser || user.can_manage_roles));
}

export function canAccessCommunitiesAndRoles(
  user: Profile | null | undefined
): boolean {
  return canManageCommunities(user) || canManageRoles(user);
}
