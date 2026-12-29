"""Stacked RBAC role hierarchy, normalized RolePermission resolution, and single-pass event permission evaluation."""
from __future__ import annotations

from dataclasses import dataclass
from functools import wraps
from typing import Callable
from uuid import UUID

from ninja.errors import HttpError

from core.models import (
    BaseRole,
    CollaboratorRole,
    Community,
    CommunityKind,
    Event,
    EventCollaborator,
    EventStatus,
    ScopeType,
    UserRole,
)

# All PRD Section 6.2 permissions + event-scoped & admin-level actions
BUILTIN_PERMISSIONS: dict[str, str] = {
    "event.create_proposal": "Create event proposals",
    "event.create_community": "Create community events",
    "event.publish_direct": "Publish events directly without approval",
    "event.approve_community": "Approve or reject community events",
    "event.manage_collaborators": "Manage event collaborators",
    "event.view_manage": "Read-only access to event management & settings pages",
    "event.edit": "Edit event details",
    "event.delete": "Delete events",
    "registration.approve": "Approve event registrations",
    "payment.verify": "Verify event payments",
    "attendance.view_all_past": "View all past event attendance records",
    "ticket.customize": "Customize event ticket templates",
    "attendance.scan": "Scan attendee QR codes for attendance",
    "certificate.manage": "Manage and issue event certificates",
    "od_letter.generate": "Generate on-duty (OD) letters",
    "report.create": "Create post-event reports",
    "communities.manage": "Manage campus departments and clubs",
    "roles.manage": "Manage RBAC roles and role assignments",
    "accounts.create": "Create user accounts and bulk import users",
    "accounts.edit": "Edit other users' profile details",
    "accounts.delete": "Delete user accounts",
    "logs.view": "View system audit logs",
    "users.view_all": "View all users across campus (read-only)",
    "users.view_department": "View users in own department (read-only)",
}

ALL_PERMISSIONS: frozenset[str] = frozenset(BUILTIN_PERMISSIONS.keys())

_ADMIN_SYSTEM_PERMISSIONS: frozenset[str] = frozenset(
    {
        "accounts.create",
        "accounts.edit",
        "accounts.delete",
        "logs.view",
    }
)

_USER_DIRECTORY_PERMISSIONS: frozenset[str] = frozenset(
    {
        "users.view_all",
        "users.view_department",
    }
)

_EVENT_PERMISSIONS: frozenset[str] = (
    ALL_PERMISSIONS
    - {"communities.manage", "roles.manage"}
    - _ADMIN_SYSTEM_PERMISSIONS
    - _USER_DIRECTORY_PERMISSIONS
)

_SCOPED_MANAGE_PERMISSIONS: frozenset[str] = _EVENT_PERMISSIONS - {"event.create_proposal"}

ADMIN_ROLE_SLUGS: frozenset[str] = frozenset({"admin", "super_admin"})

ROLE_DEFAULT_RANKS: dict[str, int] = {
    "student": 10,
    "community_lead": 20,
    "teacher": 30,
    "community_coordinator": 40,
    "hod": 50,
    "principal": 80,
    "admin": 100,
    "super_admin": 100,
}

# Built-in 7 roles matching ranked hierarchy & monotonic permission lattice
BUILTIN_ROLES: dict[str, dict] = {
    "student": {
        "name": "Student",
        "rank": 10,
        "permissions": frozenset({"event.create_proposal"}),
    },
    "community_lead": {
        "name": "Club Lead",
        "rank": 20,
        "permissions": frozenset(
            {
                "event.create_proposal",
                "event.view_manage",
            }
        ),
    },
    "teacher": {
        "name": "Teacher",
        "rank": 30,
        "permissions": frozenset(
            {
                "event.create_proposal",
                "event.create_community",
                "event.publish_direct",
                "event.approve_community",
                "event.manage_collaborators",
                "event.view_manage",
                "event.edit",
                "registration.approve",
                "payment.verify",
                "attendance.view_all_past",
                "ticket.customize",
                "attendance.scan",
                "certificate.manage",
                "od_letter.generate",
                "report.create",
            }
        ),
    },
    "community_coordinator": {
        "name": "Teacher-in-Charge",
        "rank": 40,
        "permissions": frozenset(
            {
                "event.create_proposal",
                "event.create_community",
                "event.publish_direct",
                "event.approve_community",
                "event.manage_collaborators",
                "event.view_manage",
                "event.edit",
                "event.delete",
                "registration.approve",
                "payment.verify",
                "attendance.view_all_past",
                "ticket.customize",
                "attendance.scan",
                "certificate.manage",
                "od_letter.generate",
                "report.create",
            }
        ),
    },
    "hod": {
        "name": "HOD",
        "rank": 50,
        "permissions": _EVENT_PERMISSIONS | {"users.view_department", "roles.manage", "accounts.create"},
    },
    "principal": {
        "name": "Principal",
        "rank": 80,
        "permissions": _EVENT_PERMISSIONS | {"users.view_all", "roles.manage", "accounts.create"},
    },
    "admin": {
        "name": "Admin",
        "rank": 100,
        "permissions": ALL_PERMISSIONS,
    },
}

# Event-scoped collaborator role mapping (PRD Section 8)
EVENT_ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    CollaboratorRole.EDITOR: frozenset(
        {
            "event.edit",
            "ticket.customize",
        }
    ),
    CollaboratorRole.SCANNER: frozenset(
        {
            "attendance.scan",
        }
    ),
    CollaboratorRole.VERIFIER: frozenset(
        {
            "registration.approve",
            "payment.verify",
        }
    ),
    CollaboratorRole.CO_ORGANIZER: frozenset(
        {
            "event.edit",
            "ticket.customize",
            "attendance.scan",
            "registration.approve",
            "payment.verify",
            "certificate.manage",
            "od_letter.generate",
            "report.create",
        }
    ),
}

_DRAFT_EDITABLE_STATUSES: frozenset[str] = frozenset(
    {EventStatus.DRAFT, EventStatus.REJECTED}
)

_CREATOR_EVENT_PERMISSIONS: frozenset[str] = frozenset(
    {
        "event.view_manage",
        "event.edit",
        "event.delete",
        "event.manage_collaborators",
        "registration.approve",
        "payment.verify",
        "ticket.customize",
        "attendance.scan",
        "certificate.manage",
        "od_letter.generate",
        "report.create",
    }
)


def _normalize_uuid(value) -> UUID | None:
    if value is None:
        return None
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _resolve_role_permissions(role) -> set[str]:
    """Return enabled permissions for a Role instance from normalized RolePermission rows."""
    if role is None:
        return set()
    slug = getattr(role, "slug", None)
    if slug in ADMIN_ROLE_SLUGS:
        return set(ALL_PERMISSIONS)
    if hasattr(role, "get_enabled_permission_keys"):
        enabled = role.get_enabled_permission_keys()
        if enabled:
            return {p for p in enabled if p in ALL_PERMISSIONS}
        # Custom roles with zero rows intentionally have zero permissions.
        if getattr(role, "is_custom", False):
            return set()
    if slug in BUILTIN_ROLES:
        return set(BUILTIN_ROLES[slug]["permissions"])
    return set()


def _resolve_user_department_community_id(user) -> UUID | None:
    return getattr(user, "department_id", None)


def _user_assignments_queryset(user):
    return (
        UserRole.objects.filter(user=user)
        .select_related("role", "scope_community")
        .prefetch_related("role__role_permissions")
    )


@dataclass
class UserPermissionContext:
    """Single-pass permission snapshot avoiding repeated DB queries per request."""

    user: object
    assignments: list[UserRole]
    coordinated_dept_ids: set[UUID]
    coordinated_club_ids: set[UUID]
    is_admin: bool
    is_principal: bool
    is_teacher: bool
    teacher_dept_ids: set[UUID]
    hod_dept_ids: set[UUID]
    max_role_rank: int
    role_management_scope: dict
    account_provisioning_scope: dict
    user_directory_scope: dict
    has_global_view_manage: bool
    has_global_approval: bool
    viewable_manage_community_ids: set[UUID]
    scoped_manage_community_ids: set[UUID]
    approvable_comm_ids: set[UUID]
    club_lead_comm_ids: set[UUID]

    def effective_permissions(self, community_id=None) -> set[str]:
        if self.is_admin:
            return set(ALL_PERMISSIONS)
        cid = _normalize_uuid(community_id)
        user_dept_id = _resolve_user_department_community_id(self.user)
        effective: set[str] = set()

        if self.is_principal:
            effective.update(BUILTIN_ROLES["principal"]["permissions"])

        base = getattr(self.user, "base_role", None)
        if base == BaseRole.STUDENT:
            if cid is None or (user_dept_id is not None and cid == user_dept_id):
                effective.add("event.create_proposal")
        elif base == BaseRole.TEACHER:
            effective.update({"event.view_manage", "attendance.view_all_past"})
            if cid is not None and user_dept_id is not None and cid == user_dept_id:
                effective.update(BUILTIN_ROLES["teacher"]["permissions"])
        elif base == BaseRole.HOD:
            effective.add("attendance.view_all_past")
            if cid is not None and user_dept_id is not None and cid == user_dept_id:
                effective.update(BUILTIN_ROLES["hod"]["permissions"])
        elif base in BUILTIN_ROLES:
            effective.update(BUILTIN_ROLES[base]["permissions"])

        if cid is not None:
            if cid in self.coordinated_dept_ids:
                effective.update(BUILTIN_ROLES["hod"]["permissions"])
            if cid in self.coordinated_club_ids:
                effective.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
            if cid in self.club_lead_comm_ids:
                effective.update(BUILTIN_ROLES["community_lead"]["permissions"])

        for a in self.assignments:
            slug = a.role.slug
            is_global = a.scope_type == ScopeType.GLOBAL
            matches_comm = (
                cid is not None
                and a.scope_type == ScopeType.COMMUNITY
                and a.scope_community_id == cid
            )
            if slug in ADMIN_ROLE_SLUGS and is_global:
                return set(ALL_PERMISSIONS)
            elif slug == "principal" and is_global:
                effective.update(BUILTIN_ROLES["principal"]["permissions"])
                effective.update(_resolve_role_permissions(a.role))
            elif slug == "teacher":
                effective.update({"event.view_manage", "attendance.view_all_past"})
                if matches_comm or (is_global and cid is not None and cid == user_dept_id):
                    effective.update(BUILTIN_ROLES["teacher"]["permissions"])
            elif slug == "hod":
                effective.add("attendance.view_all_past")
                if matches_comm or (is_global and cid is not None and cid == user_dept_id):
                    effective.update(BUILTIN_ROLES["hod"]["permissions"])
            elif slug == "community_lead":
                if matches_comm and a.scope_community_id in self.club_lead_comm_ids:
                    effective.update(BUILTIN_ROLES["community_lead"]["permissions"])
            elif slug == "community_coordinator":
                if matches_comm:
                    effective.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
            elif slug == "student":
                if (
                    is_global and (cid is None or (user_dept_id is not None and cid == user_dept_id))
                ) or matches_comm:
                    effective.add("event.create_proposal")
            else:
                if is_global or matches_comm:
                    effective.update(_resolve_role_permissions(a.role))

        if "users.view_all" in effective:
            effective.add("users.view_department")
        return effective

    def grantable_permissions(self, community_id=None) -> set[str]:
        if self.is_admin:
            return set(ALL_PERMISSIONS)
        cid = _normalize_uuid(community_id)
        perms = self.effective_permissions(community_id=cid)
        if cid is None:
            for a in self.assignments:
                if a.scope_type == ScopeType.COMMUNITY:
                    role_perms = _resolve_role_permissions(a.role)
                    if "roles.manage" in role_perms:
                        perms.update(role_perms)
            if self.coordinated_dept_ids:
                perms.update(BUILTIN_ROLES["hod"]["permissions"])
        return perms


def build_user_permission_context(user) -> UserPermissionContext:
    """Compute a user's complete RBAC context in just 2 database queries."""
    if not user or not getattr(user, "is_authenticated", False):
        empty_scope = {"can_manage_roles": False, "is_global": False, "community_ids": set()}
        empty_prov = {
            "can_create_accounts": False,
            "tier": None,
            "allowed_roles": [],
            "is_department_scoped": False,
            "department_ids": set(),
        }
        empty_dir = {"can_view": False, "is_global": False, "community_ids": set()}
        return UserPermissionContext(
            user=user,
            assignments=[],
            coordinated_dept_ids=set(),
            coordinated_club_ids=set(),
            is_admin=False,
            is_principal=False,
            is_teacher=False,
            teacher_dept_ids=set(),
            hod_dept_ids=set(),
            max_role_rank=0,
            role_management_scope=empty_scope,
            account_provisioning_scope=empty_prov,
            user_directory_scope=empty_dir,
            has_global_view_manage=False,
            has_global_approval=False,
            viewable_manage_community_ids=set(),
            scoped_manage_community_ids=set(),
            approvable_comm_ids=set(),
            club_lead_comm_ids=set(),
        )

    assignments = list(_user_assignments_queryset(user))
    coordinated = list(
        Community.objects.filter(coordinator_id=user.id).values_list("id", "kind")
    )
    coordinated_dept_ids = {cid for cid, kind in coordinated if kind == CommunityKind.DEPARTMENT}
    coordinated_club_ids = {cid for cid, kind in coordinated if kind == CommunityKind.CLUB}

    base = getattr(user, "base_role", None)
    user_dept_id = _resolve_user_department_community_id(user)

    is_admin_flag = bool(
        getattr(user, "is_superuser", False) or base in (BaseRole.ADMIN, "super_admin")
    )
    is_principal_flag = base == BaseRole.PRINCIPAL
    has_global_teacher = base == BaseRole.TEACHER
    has_global_hod = base == BaseRole.HOD
    is_teacher_flag = base == BaseRole.TEACHER

    teacher_dept_ids: set[UUID] = set()
    hod_dept_ids: set[UUID] = set(coordinated_dept_ids)
    club_lead_comm_ids: set[UUID] = set()
    role_mgmt_global = False
    role_mgmt_comm_ids: set[UUID] = set(coordinated_dept_ids)
    has_global_accounts_create = False
    custom_create_dept_ids: set[UUID] = set()
    has_global_users_view_all = False
    has_global_users_view_dept = False
    users_view_dept_comm_ids: set[UUID] = set()
    has_global_view_manage = False
    has_global_approval = False
    viewable_manage_comm_ids: set[UUID] = set()
    scoped_manage_comm_ids: set[UUID] = set()
    approvable_comm_ids: set[UUID] = set(coordinated_dept_ids) | set(coordinated_club_ids)
    max_rank = ROLE_DEFAULT_RANKS.get(base, 0) if base else 0

    for a in assignments:
        slug = a.role.slug
        role_rank = int(getattr(a.role, "rank", 0) or 0)
        if role_rank > max_rank:
            max_rank = role_rank

        is_global = a.scope_type == ScopeType.GLOBAL
        scid = a.scope_community_id
        s_kind = a.scope_community.kind if a.scope_community_id and a.scope_community else None

        if slug in ADMIN_ROLE_SLUGS and is_global:
            is_admin_flag = True
        if slug == "principal" and is_global:
            is_principal_flag = True
            role_mgmt_global = True
        if slug == "teacher":
            is_teacher_flag = True
            if is_global:
                has_global_teacher = True
            elif scid:
                teacher_dept_ids.add(scid)
                approvable_comm_ids.add(scid)
                viewable_manage_comm_ids.add(scid)
        if slug == "hod":
            if is_global:
                has_global_hod = True
            elif scid:
                hod_dept_ids.add(scid)
                role_mgmt_comm_ids.add(scid)
                approvable_comm_ids.add(scid)
                scoped_manage_comm_ids.add(scid)
                viewable_manage_comm_ids.add(scid)
        if slug == "community_lead" and scid and s_kind == CommunityKind.CLUB:
            club_lead_comm_ids.add(scid)
            viewable_manage_comm_ids.add(scid)
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS["community_lead"])
        if slug == "community_coordinator" and scid:
            approvable_comm_ids.add(scid)
            scoped_manage_comm_ids.add(scid)
            viewable_manage_comm_ids.add(scid)

        perms = _resolve_role_permissions(a.role)
        if is_global:
            if "roles.manage" in perms and slug not in ("teacher", "hod"):
                role_mgmt_global = True
            if "accounts.create" in perms and slug not in ("teacher", "hod"):
                has_global_accounts_create = True
            if "users.view_all" in perms:
                has_global_users_view_all = True
            if "users.view_department" in perms:
                has_global_users_view_dept = True
            if "event.approve_community" in perms and slug not in ("teacher", "hod"):
                has_global_approval = True
            if "event.view_manage" in perms and slug not in ("teacher", "hod"):
                has_global_view_manage = True
        elif scid:
            if "roles.manage" in perms:
                role_mgmt_comm_ids.add(scid)
            if "accounts.create" in perms and s_kind == CommunityKind.DEPARTMENT:
                custom_create_dept_ids.add(scid)
            if "users.view_department" in perms:
                users_view_dept_comm_ids.add(scid)
            if "event.approve_community" in perms:
                approvable_comm_ids.add(scid)
            if "event.view_manage" in perms:
                viewable_manage_comm_ids.add(scid)
            if slug != "student" and (perms & _SCOPED_MANAGE_PERMISSIONS):
                scoped_manage_comm_ids.add(scid)

    if has_global_teacher and user_dept_id:
        teacher_dept_ids.add(user_dept_id)
        approvable_comm_ids.add(user_dept_id)
    if has_global_hod and user_dept_id:
        hod_dept_ids.add(user_dept_id)
        role_mgmt_comm_ids.add(user_dept_id)
        approvable_comm_ids.add(user_dept_id)
    if coordinated_dept_ids:
        max_rank = max(max_rank, ROLE_DEFAULT_RANKS["hod"])
    if coordinated_club_ids:
        max_rank = max(max_rank, ROLE_DEFAULT_RANKS["community_coordinator"])

    if is_admin_flag:
        max_rank = 100
        role_mgmt_scope = {"can_manage_roles": True, "is_global": True, "community_ids": set()}
        prov_scope = {
            "can_create_accounts": True,
            "tier": "admin",
            "allowed_roles": ["student", "teacher", "hod", "principal"],
            "is_department_scoped": False,
            "department_ids": set(),
        }
        dir_scope = {"can_view": True, "is_global": True, "community_ids": set()}
        has_global_view_manage = True
        has_global_approval = True
    else:
        is_global_rm = is_principal_flag or role_mgmt_global
        role_mgmt_scope = {
            "can_manage_roles": is_global_rm or bool(role_mgmt_comm_ids),
            "is_global": is_global_rm,
            "community_ids": role_mgmt_comm_ids,
        }
        if is_principal_flag:
            prov_scope = {
                "can_create_accounts": True,
                "tier": "principal",
                "allowed_roles": ["student", "teacher", "hod", "principal"],
                "is_department_scoped": False,
                "department_ids": set(),
            }
        elif has_global_accounts_create:
            prov_scope = {
                "can_create_accounts": True,
                "tier": "custom",
                "allowed_roles": ["student", "teacher", "hod", "principal"],
                "is_department_scoped": False,
                "department_ids": set(),
            }
        else:
            combined_dept_ids = hod_dept_ids | custom_create_dept_ids
            if combined_dept_ids:
                prov_scope = {
                    "can_create_accounts": True,
                    "tier": "hod" if hod_dept_ids else "custom",
                    "allowed_roles": ["student", "teacher", "hod"],
                    "is_department_scoped": True,
                    "department_ids": combined_dept_ids,
                }
            else:
                prov_scope = {
                    "can_create_accounts": False,
                    "tier": None,
                    "allowed_roles": [],
                    "is_department_scoped": False,
                    "department_ids": set(),
                }

        if is_global_rm or has_global_users_view_all:
            dir_scope = {"can_view": True, "is_global": True, "community_ids": set()}
        else:
            dir_comm_ids = set(role_mgmt_comm_ids) | set(hod_dept_ids) | set(users_view_dept_comm_ids)
            if has_global_users_view_dept and user_dept_id:
                dir_comm_ids.add(user_dept_id)
            dir_scope = {
                "can_view": bool(dir_comm_ids),
                "is_global": False,
                "community_ids": dir_comm_ids,
            }

        has_global_approval = is_principal_flag or has_global_approval
        has_global_view_manage = is_principal_flag or has_global_view_manage

    return UserPermissionContext(
        user=user,
        assignments=assignments,
        coordinated_dept_ids=coordinated_dept_ids,
        coordinated_club_ids=coordinated_club_ids,
        is_admin=is_admin_flag,
        is_principal=is_principal_flag,
        is_teacher=is_teacher_flag,
        teacher_dept_ids=teacher_dept_ids,
        hod_dept_ids=hod_dept_ids,
        max_role_rank=max_rank,
        role_management_scope=role_mgmt_scope,
        account_provisioning_scope=prov_scope,
        user_directory_scope=dir_scope,
        has_global_view_manage=has_global_view_manage,
        has_global_approval=has_global_approval,
        viewable_manage_community_ids=viewable_manage_comm_ids,
        scoped_manage_community_ids=scoped_manage_comm_ids,
        approvable_comm_ids=approvable_comm_ids,
        club_lead_comm_ids=club_lead_comm_ids,
    )


def _user_role_slugs(user, community_id=None) -> set[str]:
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    ctx = build_user_permission_context(user)
    slugs: set[str] = set()
    if getattr(user, "base_role", None):
        slugs.add(user.base_role)
    cid = _normalize_uuid(community_id)
    for a in ctx.assignments:
        if a.scope_type == ScopeType.GLOBAL:
            slugs.add(a.role.slug)
        elif cid and a.scope_type == ScopeType.COMMUNITY and a.scope_community_id == cid:
            slugs.add(a.role.slug)
    if cid:
        if cid in ctx.coordinated_dept_ids or cid in ctx.coordinated_club_ids:
            slugs.add("community_coordinator")
        if cid in ctx.club_lead_comm_ids:
            slugs.add("community_lead")
    return slugs


def is_admin(user) -> bool:
    """Return True for Django superusers or users holding Admin (`admin`/`super_admin`)."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) in (
        BaseRole.ADMIN,
        "super_admin",
    ):
        return True
    return UserRole.objects.filter(
        user=user,
        role__slug__in=ADMIN_ROLE_SLUGS,
        scope_type=ScopeType.GLOBAL,
    ).exists()


_is_admin = is_admin
is_super_admin = is_admin


def _is_principal(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "base_role", None) == BaseRole.PRINCIPAL:
        return True
    return UserRole.objects.filter(
        user=user,
        role__slug="principal",
        scope_type=ScopeType.GLOBAL,
    ).exists()


is_principal = _is_principal


def is_teacher(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "base_role", None) == BaseRole.TEACHER:
        return True
    return UserRole.objects.filter(user=user, role__slug="teacher").exists()


def get_teacher_department_ids(user) -> set[UUID]:
    return build_user_permission_context(user).teacher_dept_ids


def get_hod_department_ids(user) -> set[UUID]:
    return build_user_permission_context(user).hod_dept_ids


def is_hod_only_role_manager(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    ctx = build_user_permission_context(user)
    if ctx.is_admin or ctx.is_principal:
        return False
    return bool(
        ctx.role_management_scope["can_manage_roles"]
        and not ctx.role_management_scope["is_global"]
        and ctx.hod_dept_ids
    )


def get_user_max_role_rank(user, community_id=None) -> int:
    if not user or not getattr(user, "is_authenticated", False):
        return 0
    ctx = build_user_permission_context(user)
    if ctx.is_admin:
        return 100
    cid = _normalize_uuid(community_id)
    if cid is None:
        return ctx.max_role_rank

    max_rank = 0
    user_dept_id = _resolve_user_department_community_id(user)
    base = getattr(user, "base_role", None)
    if base in ROLE_DEFAULT_RANKS:
        if base in (BaseRole.ADMIN, "super_admin", BaseRole.PRINCIPAL):
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])
        elif base in (BaseRole.HOD, BaseRole.TEACHER, BaseRole.STUDENT) and user_dept_id == cid:
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])

    for a in ctx.assignments:
        role_rank = int(getattr(a.role, "rank", 0) or 0)
        if a.scope_type == ScopeType.GLOBAL:
            max_rank = max(max_rank, role_rank)
        elif a.scope_type == ScopeType.COMMUNITY and a.scope_community_id == cid:
            max_rank = max(max_rank, role_rank)

    if cid in ctx.coordinated_dept_ids:
        max_rank = max(max_rank, ROLE_DEFAULT_RANKS["hod"])
    if cid in ctx.coordinated_club_ids:
        max_rank = max(max_rank, ROLE_DEFAULT_RANKS["community_coordinator"])
    if cid in ctx.club_lead_comm_ids:
        max_rank = max(max_rank, ROLE_DEFAULT_RANKS["community_lead"])
    return max_rank


def get_role_management_scope(user) -> dict:
    return build_user_permission_context(user).role_management_scope


def get_user_directory_scope(user) -> dict:
    return build_user_permission_context(user).user_directory_scope


def can_manage_roles_in_scope(user, scope_type: str, scope_id: UUID | None) -> bool:
    scope = get_role_management_scope(user)
    if not scope["can_manage_roles"]:
        return False
    if scope["is_global"]:
        return True
    normalized_scope_id = _normalize_uuid(scope_id)
    return (
        scope_type == ScopeType.COMMUNITY
        and normalized_scope_id is not None
        and normalized_scope_id in scope["community_ids"]
    )


def get_actor_grantable_permissions(user, community_id=None) -> set[str]:
    return build_user_permission_context(user).grantable_permissions(community_id=community_id)


def _has_global_event_creation_access(user) -> bool:
    ctx = build_user_permission_context(user)
    if ctx.is_admin or ctx.is_principal:
        return True
    for a in ctx.assignments:
        if a.scope_type != ScopeType.GLOBAL:
            continue
        slug = a.role.slug
        if slug in ADMIN_ROLE_SLUGS or slug == "principal":
            return True
        if slug in ("teacher", "hod"):
            continue
        if _resolve_role_permissions(a.role) & {"communities.manage", "event.create_community"}:
            return True
    return False


def can_create_event_for_community(user, community: Community) -> bool:
    if (
        not user
        or not getattr(user, "is_authenticated", False)
        or community is None
        or not getattr(community, "is_active", True)
    ):
        return False

    ctx = build_user_permission_context(user)
    if ctx.is_admin or ctx.is_principal:
        return True
    for a in ctx.assignments:
        if a.scope_type == ScopeType.GLOBAL and a.role.slug not in ("teacher", "hod"):
            if _resolve_role_permissions(a.role) & {"communities.manage", "event.create_community"}:
                return True

    if community.coordinator_id == user.id:
        return True
    if community.kind == CommunityKind.CLUB and community.id in ctx.club_lead_comm_ids:
        return True
    if community.kind == CommunityKind.DEPARTMENT and (
        community.id in ctx.hod_dept_ids or community.id in ctx.teacher_dept_ids
    ):
        return True

    for a in ctx.assignments:
        if a.scope_type == ScopeType.COMMUNITY and a.scope_community_id == community.id:
            if a.role.slug == "community_lead" and community.kind != CommunityKind.CLUB:
                continue
            if _resolve_role_permissions(a.role) & {
                "event.create_proposal",
                "event.create_community",
                "event.edit",
            }:
                return True

    if (
        community.kind == CommunityKind.DEPARTMENT
        and getattr(user, "department_id", None) == community.id
    ):
        return True
    return False


def get_eligible_communities_for_event_creation(user) -> list[Community]:
    if not user or not getattr(user, "is_authenticated", False):
        return []

    active_communities = list(
        Community.objects.select_related("coordinator")
        .prefetch_related("scoped_user_roles__role")
        .filter(is_active=True)
    )
    ctx = build_user_permission_context(user)
    if ctx.is_admin or ctx.is_principal:
        return active_communities
    for a in ctx.assignments:
        if a.scope_type == ScopeType.GLOBAL and a.role.slug not in ("teacher", "hod"):
            if _resolve_role_permissions(a.role) & {"communities.manage", "event.create_community"}:
                return active_communities

    eligible_role_comm_ids: set[UUID] = set()
    for a in ctx.assignments:
        if a.scope_type == ScopeType.COMMUNITY and a.scope_community_id:
            if a.role.slug == "community_lead":
                continue
            if _resolve_role_permissions(a.role) & {
                "event.create_proposal",
                "event.create_community",
                "event.edit",
            }:
                eligible_role_comm_ids.add(a.scope_community_id)

    user_dept_id = getattr(user, "department_id", None)
    eligible: list[Community] = []
    for comm in active_communities:
        is_club_lead = comm.kind == CommunityKind.CLUB and comm.id in ctx.club_lead_comm_ids
        is_dept_faculty = comm.kind == CommunityKind.DEPARTMENT and (
            comm.id in ctx.hod_dept_ids or comm.id in ctx.teacher_dept_ids
        )
        is_member_dept = comm.kind == CommunityKind.DEPARTMENT and user_dept_id == comm.id
        if (
            comm.coordinator_id == user.id
            or is_club_lead
            or is_dept_faculty
            or comm.id in eligible_role_comm_ids
            or is_member_dept
        ):
            eligible.append(comm)
    return eligible


def get_effective_permissions(user, community_id=None) -> set[str]:
    return build_user_permission_context(user).effective_permissions(community_id=community_id)


def has_permission(user, permission: str, community_id=None) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if permission not in ALL_PERMISSIONS:
        return False
    ctx = build_user_permission_context(user)
    if ctx.is_admin:
        return True
    return permission in ctx.effective_permissions(community_id=community_id)


def _resolve_event(event_or_id) -> Event | None:
    if isinstance(event_or_id, Event):
        return event_or_id
    event_uuid = _normalize_uuid(event_or_id)
    if event_uuid is not None:
        return Event.objects.select_related("community").filter(id=event_uuid).first()
    if isinstance(event_or_id, str) and event_or_id.strip():
        return Event.objects.select_related("community").filter(slug=event_or_id.strip()).first()
    return None


def has_global_event_approval_access(user) -> bool:
    return build_user_permission_context(user).has_global_approval


def has_global_event_view_manage_access(user) -> bool:
    return build_user_permission_context(user).has_global_view_manage


def get_scoped_manage_community_ids(user) -> set[UUID]:
    return build_user_permission_context(user).scoped_manage_community_ids


def get_viewable_manage_community_ids(user) -> set[UUID]:
    return build_user_permission_context(user).viewable_manage_community_ids


def get_approvable_community_ids(user) -> set[UUID]:
    return build_user_permission_context(user).approvable_comm_ids


def get_event_permissions_for_user(
    user,
    event_or_id,
    *,
    ctx: UserPermissionContext | None = None,
) -> set[str]:
    """Compute the full set of allowed permissions for `user` on a single `event` in one pass."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    event = _resolve_event(event_or_id)
    if event is None:
        return set()

    # Fast-path admin/principal flags before querying DB
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) in (
        BaseRole.ADMIN,
        "super_admin",
    ):
        return set(ALL_PERMISSIONS)

    perm_ctx = ctx if ctx is not None else build_user_permission_context(user)
    if perm_ctx.is_admin:
        return set(ALL_PERMISSIONS)

    allowed: set[str] = set()
    if perm_ctx.is_principal:
        allowed.update(_EVENT_PERMISSIONS)

    community = event.community
    cid = event.community_id

    # HOD for their department -> all event permissions
    if cid in perm_ctx.hod_dept_ids:
        allowed.update(_EVENT_PERMISSIONS)

    # Club Coordinator for their club
    if community.kind == CommunityKind.CLUB and (
        cid in perm_ctx.coordinated_club_ids
        or any(
            a.role.slug == "community_coordinator"
            and a.scope_type == ScopeType.COMMUNITY
            and a.scope_community_id == cid
            for a in perm_ctx.assignments
        )
    ):
        allowed.update(BUILTIN_ROLES["community_coordinator"]["permissions"])

    # Approving or assigned approver on this event
    teacher_perms = BUILTIN_ROLES["teacher"]["permissions"]
    if event.approved_by_id == user.id or event.approver_id == user.id:
        allowed.update(teacher_perms | {"event.view_manage"})

    # Department Teacher
    if perm_ctx.is_teacher:
        if cid in perm_ctx.teacher_dept_ids:
            allowed.update(
                {
                    "event.approve_community",
                    "event.publish_direct",
                    "event.create_community",
                    "event.create_proposal",
                    "event.view_manage",
                    "attendance.view_all_past",
                }
            )
            if event.created_by_id == user.id:
                allowed.update(teacher_perms)
        else:
            allowed.add("attendance.view_all_past")
            if event.status in (EventStatus.PUBLISHED, EventStatus.COMPLETED):
                allowed.add("event.view_manage")
            if not perm_ctx.teacher_dept_ids and event.created_by_id == user.id:
                allowed.update(teacher_perms)

    # Event creator — full event-level management on their own event
    # (locked to view-only while awaiting approval; never grants self-approval or direct-publish)
    if event.created_by_id == user.id:
        allowed.add("event.view_manage")
        if event.status != EventStatus.PENDING_APPROVAL:
            allowed.update(_CREATOR_EVENT_PERMISSIONS)

    # Club Lead (clubs only)
    if community.kind == CommunityKind.CLUB and cid in perm_ctx.club_lead_comm_ids:
        allowed.update({"event.create_proposal", "event.view_manage"})

    # Custom stacked UserRole assignments
    for a in perm_ctx.assignments:
        if not a.role.is_custom:
            continue
        is_global = a.scope_type == ScopeType.GLOBAL
        matches_comm = a.scope_type == ScopeType.COMMUNITY and a.scope_community_id == cid
        if is_global or matches_comm:
            allowed.update(_resolve_role_permissions(a.role))

    # Faculty read-only past-event participant list
    eff = perm_ctx.effective_permissions(community_id=cid)
    if "attendance.view_all_past" in eff:
        allowed.add("attendance.view_all_past")

    # Strict per-event collaborator check
    for collab_role in EventCollaborator.objects.filter(
        event_id=event.id, user_id=user.id
    ).values_list("event_role", flat=True):
        allowed.update(EVENT_ROLE_PERMISSIONS.get(collab_role, frozenset()))

    return allowed & ALL_PERMISSIONS


def can_approve_event(user, event_or_id) -> bool:
    return has_event_permission(user, event_or_id, "event.approve_community")


def has_event_permission(user, event_or_id, permission: str) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if permission not in ALL_PERMISSIONS:
        return False
    return permission in get_event_permissions_for_user(user, event_or_id)


def _get_request_user(request):
    user = getattr(request, "auth", None)
    if user and getattr(user, "is_authenticated", False):
        return user
    user = getattr(request, "user", None)
    if user and getattr(user, "is_authenticated", False):
        return user
    return None


def require_admin(func: Callable) -> Callable:
    @wraps(func)
    def wrapper(request, *args, **kwargs):
        user = _get_request_user(request)
        if not user:
            raise HttpError(401, "Authentication required.")
        if not is_admin(user):
            raise HttpError(403, "Admin privileges are required.")
        return func(request, *args, **kwargs)

    return wrapper


def get_account_provisioning_scope(user) -> dict:
    return build_user_permission_context(user).account_provisioning_scope


def validate_role_assignment_for_actor(
    actor,
    role,
    scope_type: str,
    comm: Community | None,
    scope_id: UUID | None,
    target_user=None,
    target_department_id: UUID | None = None,
    allow_equal_rank_for_hod: bool = False,
) -> tuple[int, str] | None:
    """Validate whether `actor` may assign/revoke `role` in `(scope_type, scope_id)` for `target_user`."""
    if role.slug == "community_lead" and (
        scope_type != ScopeType.COMMUNITY
        or comm is None
        or comm.kind != CommunityKind.CLUB
    ):
        return 400, "Club Lead role can only be assigned to club communities."

    ctx = build_user_permission_context(actor)
    if ctx.is_admin:
        return None

    if role.slug in ADMIN_ROLE_SLUGS:
        return 403, "Only Admin can assign or remove Admin roles."
    if target_user is not None and is_admin(target_user):
        return 403, "You cannot modify roles for an Admin."

    scope = ctx.role_management_scope
    if not scope["can_manage_roles"]:
        return 403, "You do not have permission to assign roles."

    if scope["is_global"]:
        comm_scope = scope_id if scope_type == ScopeType.COMMUNITY else None
        actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
        if ctx.is_principal:
            if role.rank > actor_rank:
                return 403, f"You can only assign roles equal to or below your rank ({actor_rank})."
        else:
            if role.rank >= actor_rank:
                return 403, f"You can only assign roles with a rank strictly below your rank ({actor_rank})."
        target_perms = _resolve_role_permissions(role)
        actor_perms = ctx.grantable_permissions(community_id=comm_scope)
        disallowed = target_perms - actor_perms
        if disallowed:
            return (
                403,
                f"Cannot assign a role containing permissions you do not possess: {', '.join(sorted(disallowed))}.",
            )
        return None

    # Department-scoped manager (HOD or community-scoped roles.manage)
    allowed_dept_ids = set(scope["community_ids"])
    if scope_type != ScopeType.COMMUNITY or comm is None:
        return 403, "HODs can only assign community-scoped roles within their own department."

    if comm.kind == CommunityKind.DEPARTMENT:
        if comm.id not in allowed_dept_ids:
            return 403, "HODs can only assign roles within their own department."
    elif comm.kind == CommunityKind.CLUB:
        # HODs may only assign Club Lead (or Coordinator strictly on a club they coordinate).
        if role.slug == "community_lead":
            pass
        elif role.slug == "community_coordinator" and comm.id in ctx.coordinated_club_ids:
            pass
        elif role.is_custom and comm.id in allowed_dept_ids:
            pass
        else:
            return (
                403,
                f"The '{role.name}' role cannot be assigned to an unrelated club community by an HOD.",
            )
    else:
        return 403, "You do not have permission to assign roles in this scope."

    resolved_target_dept_id = target_department_id
    if target_user is not None:
        resolved_target_dept_id = _resolve_user_department_community_id(target_user)
        if resolved_target_dept_id is None or resolved_target_dept_id not in allowed_dept_ids:
            return 403, "HODs can only manage roles for users in their own department."
    elif resolved_target_dept_id is not None and resolved_target_dept_id not in allowed_dept_ids:
        return 403, "HODs can only manage roles for users in their own department."

    actor_rank = max(
        (get_user_max_role_rank(actor, community_id=d) for d in allowed_dept_ids),
        default=0,
    )
    if allow_equal_rank_for_hod:
        if role.rank > actor_rank or role.rank >= ROLE_DEFAULT_RANKS["principal"]:
            return (
                403,
                f"You can only assign roles equal to or below your rank ({actor_rank}) and below Principal rank.",
            )
    elif role.rank >= actor_rank:
        return 403, f"You can only assign roles with a rank strictly below your rank ({actor_rank})."

    perm_dept_id = (
        resolved_target_dept_id
        if resolved_target_dept_id in allowed_dept_ids
        else (next(iter(allowed_dept_ids)) if allowed_dept_ids else None)
    )
    target_perms = _resolve_role_permissions(role)
    actor_perms = ctx.grantable_permissions(community_id=perm_dept_id)
    disallowed = target_perms - actor_perms
    if disallowed:
        return (
            403,
            f"Cannot assign a role containing permissions you do not possess: {', '.join(sorted(disallowed))}.",
        )
    return None


def require_account_provisioning(func: Callable) -> Callable:
    @wraps(func)
    def wrapper(request, *args, **kwargs):
        user = _get_request_user(request)
        if not user:
            raise HttpError(401, "Authentication required.")
        if not get_account_provisioning_scope(user)["can_create_accounts"]:
            raise HttpError(
                403,
                "Only HOD, Principal, Admin, or users with accounts.create permission can create new users.",
            )
        return func(request, *args, **kwargs)

    return wrapper


def require_user_directory_access(func: Callable) -> Callable:
    @wraps(func)
    def wrapper(request, *args, **kwargs):
        user = _get_request_user(request)
        if not user:
            raise HttpError(401, "Authentication required.")
        if not get_user_directory_scope(user)["can_view"]:
            raise HttpError(
                403,
                "Missing required permission: roles.manage, users.view_all, or users.view_department",
            )
        return func(request, *args, **kwargs)

    return wrapper


def require_role_management(func: Callable) -> Callable:
    @wraps(func)
    def wrapper(request, *args, **kwargs):
        user = _get_request_user(request)
        if not user:
            raise HttpError(401, "Authentication required.")
        if is_admin(user) or get_role_management_scope(user)["can_manage_roles"]:
            return func(request, *args, **kwargs)
        raise HttpError(403, "Missing required permission: roles.manage")

    return wrapper


def require_permission(permission: str, community_kwarg: str | None = None) -> Callable:
    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(request, *args, **kwargs):
            user = _get_request_user(request)
            if not user:
                raise HttpError(401, "Authentication required.")
            community_id = kwargs.get(community_kwarg) if community_kwarg else None
            if not has_permission(user, permission, community_id=community_id):
                raise HttpError(403, f"Missing required permission: {permission}")
            return func(request, *args, **kwargs)

        return wrapper

    return decorator


def require_event_permission(permission: str, event_kwarg: str = "event_id") -> Callable:
    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(request, *args, **kwargs):
            user = _get_request_user(request)
            if not user:
                raise HttpError(401, "Authentication required.")
            event_ref = kwargs.get(event_kwarg)
            if event_ref is None:
                raise HttpError(400, f"Missing event identifier parameter: {event_kwarg}")
            if not has_event_permission(user, event_ref, permission):
                raise HttpError(403, f"Missing event permission: {permission}")
            return func(request, *args, **kwargs)

        return wrapper

    return decorator


def require_roles(*role_slugs: str) -> Callable:
    allowed = set(role_slugs)

    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(request, *args, **kwargs):
            user = _get_request_user(request)
            if not user:
                raise HttpError(401, "Authentication required.")
            if is_admin(user):
                return func(request, *args, **kwargs)
            if not (_user_role_slugs(user) & allowed):
                raise HttpError(403, "Insufficient role privileges.")
            return func(request, *args, **kwargs)

        return wrapper

    return decorator
