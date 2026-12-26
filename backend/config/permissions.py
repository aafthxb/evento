"""Stacked RBAC role hierarchy, custom role flags, and strict event_id collaborator scoping."""
from functools import wraps
from typing import Callable
from uuid import UUID

from django.utils.text import slugify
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
# NOTE: Editors explicitly cannot delete the event or manage/remove creator/approver.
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


def _normalize_uuid(value) -> UUID | None:
    if value is None:
        return None
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _extract_permissions_from_json(permissions_json: dict | list | None) -> set[str]:
    """Support both {'key': True/False} dict flags and ['key', ...] list formats."""
    if not permissions_json:
        return set()
    if isinstance(permissions_json, list):
        return {str(item) for item in permissions_json if str(item) in ALL_PERMISSIONS}
    if isinstance(permissions_json, dict):
        return {
            key
            for key, enabled in permissions_json.items()
            if enabled is True and key in ALL_PERMISSIONS
        }
    return set()


def _extract_role_overrides(permissions_json: dict | None) -> set[str]:
    """Keys explicitly set to False on a custom role dict (informational)."""
    if not isinstance(permissions_json, dict):
        return set()
    return {key for key, enabled in permissions_json.items() if enabled is False}


def _user_role_slugs(user, community_id=None) -> set[str]:
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    slugs: set[str] = set()
    if getattr(user, "base_role", None):
        slugs.add(user.base_role)
    cid = _normalize_uuid(community_id)
    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        if assignment.scope_type == ScopeType.GLOBAL:
            slugs.add(assignment.role.slug)
        elif cid and assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id == cid:
            slugs.add(assignment.role.slug)
    if cid:
        community = Community.objects.filter(id=cid).only("kind", "coordinator_id", "lead_user_ids").first()
        if community:
            if community.coordinator_id == user.id:
                slugs.add("community_coordinator")
            if community.kind == CommunityKind.CLUB:
                lead_ids = {str(x) for x in (community.lead_user_ids or [])}
                if str(user.id) in lead_ids:
                    slugs.add("community_lead")
    return slugs


def _resolve_role_permissions(role) -> set[str]:
    """Return enabled permissions for a Role model instance.

    Only falls back to BUILTIN_ROLES when permissions_json is empty/None.
    """
    raw = getattr(role, "permissions_json", None)
    if raw:
        return _extract_permissions_from_json(raw)
    slug = getattr(role, "slug", None)
    if slug in ADMIN_ROLE_SLUGS:
        return set(ALL_PERMISSIONS)
    if slug in BUILTIN_ROLES:
        return set(BUILTIN_ROLES[slug]["permissions"])
    return set()


def _compact_identifier(value: str) -> str:
    return "".join(ch for ch in value.lower() if ch.isalnum())


def _matches_user_department(user, community: Community) -> bool:
    """Return True when `user` belongs to the given department `community`."""
    if community is None or community.kind != CommunityKind.DEPARTMENT:
        return False
    user_dept_id = getattr(user, "department_id", None)
    if user_dept_id:
        return user_dept_id == community.id

    raw_dept = (getattr(user, "department_name", "") or "").strip()
    if not raw_dept:
        return False

    raw_lower = raw_dept.lower()
    comm_name_lower = (community.name or "").strip().lower()
    comm_slug_lower = (community.slug or "").strip().lower()
    if raw_lower in {comm_name_lower, comm_slug_lower}:
        return True
    if slugify(raw_dept) and slugify(raw_dept) == comm_slug_lower:
        return True

    raw_compact = _compact_identifier(raw_dept)
    if raw_compact and raw_compact in {
        _compact_identifier(community.name or ""),
        _compact_identifier(community.slug or ""),
    }:
        return True
    return False


def _resolve_user_department_community_id(user) -> UUID | None:
    user_dept_id = getattr(user, "department_id", None)
    if user_dept_id:
        return user_dept_id
    raw_dept = (getattr(user, "department_name", "") or "").strip()
    if not raw_dept:
        return None
    for dept in Community.objects.filter(
        kind=CommunityKind.DEPARTMENT,
        is_active=True,
    ).only("id", "name", "slug", "kind"):
        if _matches_user_department(user, dept):
            return dept.id
    return None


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


# Backwards-compatible aliases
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
    """Return True when `user` has base_role Teacher or any Teacher UserRole assignment."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "base_role", None) == BaseRole.TEACHER:
        return True
    return UserRole.objects.filter(user=user, role__slug="teacher").exists()


def get_teacher_department_ids(user) -> set[UUID]:
    """Return department UUIDs where `user` holds Teacher authority."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    dept_ids: set[UUID] = set()
    has_global_teacher = getattr(user, "base_role", None) == BaseRole.TEACHER
    assignments = UserRole.objects.filter(
        user=user,
        role__slug="teacher",
    ).values_list("scope_type", "scope_id")
    for scope_type, scope_id in assignments:
        if scope_type == ScopeType.COMMUNITY and scope_id is not None:
            dept_ids.add(scope_id)
        elif scope_type == ScopeType.GLOBAL:
            has_global_teacher = True
    if has_global_teacher:
        user_dept_id = _resolve_user_department_community_id(user)
        if user_dept_id is not None:
            dept_ids.add(user_dept_id)
    return dept_ids


def get_hod_department_ids(user) -> set[UUID]:
    """Return department UUIDs where `user` holds HOD authority."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    dept_ids: set[UUID] = set()
    has_global_hod = getattr(user, "base_role", None) == BaseRole.HOD
    assignments = UserRole.objects.filter(
        user=user,
        role__slug="hod",
    ).values_list("scope_type", "scope_id")
    for scope_type, scope_id in assignments:
        if scope_type == ScopeType.COMMUNITY and scope_id is not None:
            dept_ids.add(scope_id)
        elif scope_type == ScopeType.GLOBAL:
            has_global_hod = True
    for coord_dept_id in Community.objects.filter(
        coordinator_id=user.id,
        kind=CommunityKind.DEPARTMENT,
    ).values_list("id", flat=True):
        dept_ids.add(coord_dept_id)
    if has_global_hod:
        user_dept_id = _resolve_user_department_community_id(user)
        if user_dept_id is not None:
            dept_ids.add(user_dept_id)
    return dept_ids


def is_hod_only_role_manager(user) -> bool:
    """Return True if `user` can manage roles solely as a department-scoped HOD."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if is_admin(user) or _is_principal(user):
        return False
    scope = get_role_management_scope(user)
    return bool(scope["can_manage_roles"] and not scope["is_global"] and get_hod_department_ids(user))


def get_user_max_role_rank(user, community_id=None) -> int:
    """Compute actor's highest effective role rank (optionally scoped to a community)."""
    if not user or not getattr(user, "is_authenticated", False):
        return 0
    if is_admin(user):
        return 100

    cid = _normalize_uuid(community_id)
    max_rank = 0
    user_dept_id = _resolve_user_department_community_id(user) if cid is not None else None

    base = getattr(user, "base_role", None)
    if base in ROLE_DEFAULT_RANKS:
        if cid is None:
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])
        elif base in (BaseRole.ADMIN, "super_admin", BaseRole.PRINCIPAL):
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])
        elif base in (BaseRole.HOD, BaseRole.TEACHER, BaseRole.STUDENT) and user_dept_id == cid:
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])

    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        role_rank = int(getattr(assignment.role, "rank", 0) or 0)
        if cid is None:
            max_rank = max(max_rank, role_rank)
        elif assignment.scope_type == ScopeType.GLOBAL:
            max_rank = max(max_rank, role_rank)
        elif assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id == cid:
            max_rank = max(max_rank, role_rank)

    comm_qs = Community.objects.all()
    if cid is not None:
        comm_qs = comm_qs.filter(id=cid)
    for comm in comm_qs.only("id", "kind", "coordinator_id", "lead_user_ids"):
        if comm.coordinator_id == user.id:
            coord_rank = (
                ROLE_DEFAULT_RANKS["hod"]
                if comm.kind == CommunityKind.DEPARTMENT
                else ROLE_DEFAULT_RANKS["community_coordinator"]
            )
            max_rank = max(max_rank, coord_rank)
        if comm.kind == CommunityKind.CLUB:
            lead_ids = {str(x) for x in (comm.lead_user_ids or [])}
            if str(user.id) in lead_ids:
                max_rank = max(max_rank, ROLE_DEFAULT_RANKS["community_lead"])

    return max_rank


def get_role_management_scope(user) -> dict:
    """Return whether and where `user` is permitted to manage roles."""
    if not user or not getattr(user, "is_authenticated", False):
        return {
            "can_manage_roles": False,
            "is_global": False,
            "community_ids": set(),
        }
    if is_admin(user):
        return {
            "can_manage_roles": True,
            "is_global": True,
            "community_ids": set(),
        }

    is_global = _is_principal(user)
    community_ids: set[UUID] = set(get_hod_department_ids(user))

    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        slug = assignment.role.slug
        if slug in ADMIN_ROLE_SLUGS and assignment.scope_type == ScopeType.GLOBAL:
            is_global = True
            continue
        if slug == "principal" and assignment.scope_type == ScopeType.GLOBAL:
            is_global = True
            continue
        if slug == "hod":
            if assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
                community_ids.add(assignment.scope_id)
            else:
                own_dept_id = _resolve_user_department_community_id(user)
                if own_dept_id is not None:
                    community_ids.add(own_dept_id)
            continue
        perms = _resolve_role_permissions(assignment.role)
        if "roles.manage" not in perms:
            continue
        if assignment.scope_type == ScopeType.GLOBAL:
            is_global = True
        elif assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
            community_ids.add(assignment.scope_id)

    return {
        "can_manage_roles": is_global or bool(community_ids),
        "is_global": is_global,
        "community_ids": community_ids,
    }


def get_user_directory_scope(user) -> dict:
    """Return read-only Users directory visibility for `user`.

    - Admin / superuser / `roles.manage` (global) / `users.view_all` -> campus-wide.
    - `users.view_department` (HOD etc.) and community-scoped `roles.manage` -> only
      users belonging to the returned `community_ids`.
    """
    empty = {"can_view": False, "is_global": False, "community_ids": set()}
    if not user or not getattr(user, "is_authenticated", False):
        return empty
    role_scope = get_role_management_scope(user)
    if is_admin(user) or role_scope["is_global"] or has_permission(user, "users.view_all"):
        return {"can_view": True, "is_global": True, "community_ids": set()}

    community_ids: set[UUID] = set(role_scope["community_ids"])
    community_ids |= get_hod_department_ids(user)
    for assignment in UserRole.objects.filter(user=user).select_related("role"):
        if "users.view_department" not in _resolve_role_permissions(assignment.role):
            continue
        if assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
            community_ids.add(assignment.scope_id)
        elif assignment.scope_type == ScopeType.GLOBAL:
            own_dept_id = _resolve_user_department_community_id(user)
            if own_dept_id is not None:
                community_ids.add(own_dept_id)
    return {
        "can_view": bool(community_ids),
        "is_global": False,
        "community_ids": community_ids,
    }


def can_manage_roles_in_scope(user, scope_type: str, scope_id: UUID | None) -> bool:
    """Return True if `user` can manage roles within `(scope_type, scope_id)`."""
    scope = get_role_management_scope(user)
    if not scope["can_manage_roles"]:
        return False
    if is_admin(user) or scope["is_global"]:
        return True
    normalized_scope_id = _normalize_uuid(scope_id)
    return (
        scope_type == ScopeType.COMMUNITY
        and normalized_scope_id is not None
        and normalized_scope_id in scope["community_ids"]
    )


def get_actor_grantable_permissions(user, community_id=None) -> set[str]:
    """Return the set of permissions the actor possesses and may grant to lower roles."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if is_admin(user):
        return set(ALL_PERMISSIONS)

    cid = _normalize_uuid(community_id)
    perms = get_effective_permissions(user, community_id=cid)

    if cid is None:
        assignments = UserRole.objects.filter(
            user=user,
            scope_type=ScopeType.COMMUNITY,
        ).select_related("role")
        for assignment in assignments:
            role_perms = _resolve_role_permissions(assignment.role)
            if "roles.manage" in role_perms:
                perms.update(role_perms)
        if Community.objects.filter(
            coordinator_id=user.id,
            kind=CommunityKind.DEPARTMENT,
        ).exists():
            perms.update(BUILTIN_ROLES["hod"]["permissions"])

    return perms


def _has_global_event_creation_access(user) -> bool:
    """Return True if `user` holds campus-wide authority to draft events in any community."""
    if is_admin(user) or _is_principal(user):
        return True
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.GLOBAL,
    ).select_related("role"):
        slug = assignment.role.slug
        if slug in ADMIN_ROLE_SLUGS or slug == "principal":
            return True
        # Teacher and HOD global roles remain scoped to their own department.
        if slug in ("teacher", "hod"):
            continue
        role_perms = _resolve_role_permissions(assignment.role)
        if role_perms & {"communities.manage", "event.create_community"}:
            return True
    return False


def can_create_event_for_community(user, community: Community) -> bool:
    """Return True if user is authorized to draft/create an event under `community`.

    Authorized when user is:
    - Admin, Principal, or holds a global role granting `communities.manage` /
      `event.create_community` (excluding dept-scoped teacher/hod), OR
    - Department HOD / Teacher for their respective department(s), OR
    - Community coordinator (Teacher in Charge) for the community, OR
    - Club Lead for an assigned CLUB (`kind == "club"` only), OR
    - Holds a community-scoped UserRole granting event creation/editing on `community`, OR
    - A member whose profile department matches an active department community.
    """
    if (
        not user
        or not getattr(user, "is_authenticated", False)
        or community is None
        or not getattr(community, "is_active", True)
    ):
        return False

    if _has_global_event_creation_access(user):
        return True

    if community.coordinator_id == user.id:
        return True

    if community.kind == CommunityKind.CLUB:
        lead_ids = {str(x) for x in (community.lead_user_ids or [])}
        if str(user.id) in lead_ids:
            return True

    if community.kind == CommunityKind.DEPARTMENT:
        if community.id in get_hod_department_ids(user) or community.id in get_teacher_department_ids(user):
            return True

    assignments = UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id=community.id,
    ).select_related("role")
    for assignment in assignments:
        # Club Lead is strictly valid for clubs only
        if assignment.role.slug == "community_lead" and community.kind != CommunityKind.CLUB:
            continue
        role_perms = _resolve_role_permissions(assignment.role)
        if role_perms & {"event.create_proposal", "event.create_community", "event.edit"}:
            return True

    if _matches_user_department(user, community):
        return True

    return False


def get_eligible_communities_for_event_creation(user) -> list[Community]:
    """Return all active communities for which `user` can create an event draft."""
    if not user or not getattr(user, "is_authenticated", False):
        return []

    active_communities = list(
        Community.objects.select_related("coordinator").filter(is_active=True)
    )
    if _has_global_event_creation_access(user):
        return active_communities

    hod_dept_ids = get_hod_department_ids(user)
    teacher_dept_ids = get_teacher_department_ids(user)
    eligible_role_comm_ids: set[UUID] = set()
    eligible_club_lead_ids: set[UUID] = set()

    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id__isnull=False,
    ).select_related("role"):
        if assignment.role.slug == "community_lead":
            eligible_club_lead_ids.add(assignment.scope_id)
            continue
        role_perms = _resolve_role_permissions(assignment.role)
        if role_perms & {
            "event.create_proposal",
            "event.create_community",
            "event.edit",
        }:
            eligible_role_comm_ids.add(assignment.scope_id)

    user_id_str = str(user.id)
    eligible: list[Community] = []
    for comm in active_communities:
        lead_ids = (
            {str(x) for x in (comm.lead_user_ids or [])}
            if comm.kind == CommunityKind.CLUB
            else set()
        )
        is_club_lead = comm.kind == CommunityKind.CLUB and (
            user_id_str in lead_ids or comm.id in eligible_club_lead_ids
        )
        is_dept_faculty = comm.kind == CommunityKind.DEPARTMENT and (
            comm.id in hod_dept_ids or comm.id in teacher_dept_ids
        )
        if (
            comm.coordinator_id == user.id
            or is_club_lead
            or is_dept_faculty
            or comm.id in eligible_role_comm_ids
            or _matches_user_department(user, comm)
        ):
            eligible.append(comm)
    return eligible


def get_effective_permissions(user, community_id=None) -> set[str]:
    """Resolve effective permission keys as the union of all stacked roles for `user`."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if is_admin(user):
        return set(ALL_PERMISSIONS)

    cid = _normalize_uuid(community_id)
    user_dept_id = _resolve_user_department_community_id(user)
    effective: set[str] = set()

    if _is_principal(user):
        effective.update(BUILTIN_ROLES["principal"]["permissions"])

    base = getattr(user, "base_role", None)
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

    target_comm_kind: str | None = None
    if cid is not None:
        target_comm = Community.objects.filter(id=cid).only(
            "kind", "coordinator_id", "lead_user_ids"
        ).first()
        if target_comm:
            target_comm_kind = target_comm.kind
            if target_comm.coordinator_id == user.id:
                coord_key = (
                    "hod"
                    if target_comm.kind == CommunityKind.DEPARTMENT
                    else "community_coordinator"
                )
                effective.update(BUILTIN_ROLES[coord_key]["permissions"])
            if target_comm.kind == CommunityKind.CLUB:
                lead_ids = {str(x) for x in (target_comm.lead_user_ids or [])}
                if str(user.id) in lead_ids:
                    effective.update(BUILTIN_ROLES["community_lead"]["permissions"])

    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        role = assignment.role
        slug = role.slug
        is_global = assignment.scope_type == ScopeType.GLOBAL
        matches_community = (
            cid is not None
            and assignment.scope_type == ScopeType.COMMUNITY
            and assignment.scope_id == cid
        )

        if slug in ADMIN_ROLE_SLUGS and is_global:
            return set(ALL_PERMISSIONS)
        elif slug == "principal" and is_global:
            effective.update(BUILTIN_ROLES["principal"]["permissions"])
            effective.update(_resolve_role_permissions(role))
        elif slug == "teacher":
            effective.update({"event.view_manage", "attendance.view_all_past"})
            if matches_community or (is_global and cid is not None and cid == user_dept_id):
                effective.update(BUILTIN_ROLES["teacher"]["permissions"])
        elif slug == "hod":
            effective.add("attendance.view_all_past")
            if matches_community or (is_global and cid is not None and cid == user_dept_id):
                effective.update(BUILTIN_ROLES["hod"]["permissions"])
        elif slug == "community_lead":
            if matches_community and target_comm_kind == CommunityKind.CLUB:
                effective.update(BUILTIN_ROLES["community_lead"]["permissions"])
        elif slug == "community_coordinator":
            if matches_community:
                effective.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
        elif slug == "student":
            if (is_global and (cid is None or (user_dept_id is not None and cid == user_dept_id))) or matches_community:
                effective.add("event.create_proposal")
        else:
            if is_global or matches_community:
                effective.update(_resolve_role_permissions(role))

    # `users.view_all` implies read access to a single department's users.
    if "users.view_all" in effective:
        effective.add("users.view_department")

    return effective


def has_permission(user, permission: str, community_id=None) -> bool:
    """Check whether user holds a global or community-scoped permission."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if is_admin(user):
        return True
    if permission not in ALL_PERMISSIONS:
        return False

    cid = _normalize_uuid(community_id)
    return permission in get_effective_permissions(user, community_id=cid)


def _resolve_event(event_or_id) -> Event | None:
    if isinstance(event_or_id, Event):
        return event_or_id
    event_uuid = _normalize_uuid(event_or_id)
    if event_uuid is not None:
        return Event.objects.select_related("community").filter(id=event_uuid).first()
    if isinstance(event_or_id, str) and event_or_id.strip():
        return Event.objects.select_related("community").filter(slug=event_or_id.strip()).first()
    return None


def _get_event_access_snapshot(user) -> dict:
    """Fetch a user's role assignments & coordinator communities in minimal queries."""
    assignments = list(
        UserRole.objects.filter(user=user).select_related("role")
    )
    is_admin_flag = bool(
        getattr(user, "is_superuser", False)
        or getattr(user, "base_role", None) in (BaseRole.ADMIN, "super_admin")
    )
    is_principal_flag = getattr(user, "base_role", None) == BaseRole.PRINCIPAL
    has_global_approval = False
    has_global_view_manage = getattr(user, "base_role", None) == BaseRole.TEACHER
    has_global_hod = getattr(user, "base_role", None) == BaseRole.HOD
    has_global_teacher = getattr(user, "base_role", None) == BaseRole.TEACHER
    approvable_comm_ids: set[UUID] = set()

    for assignment in assignments:
        slug = assignment.role.slug
        is_global = assignment.scope_type == ScopeType.GLOBAL
        if slug in ADMIN_ROLE_SLUGS and is_global:
            is_admin_flag = True
        elif slug == "principal" and is_global:
            is_principal_flag = True
        elif slug == "teacher":
            has_global_view_manage = True
            if assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
                approvable_comm_ids.add(assignment.scope_id)
            elif is_global:
                has_global_teacher = True
        elif slug == "hod":
            if assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
                approvable_comm_ids.add(assignment.scope_id)
            elif is_global:
                has_global_hod = True
        else:
            perms = _resolve_role_permissions(assignment.role)
            if is_global:
                if "event.approve_community" in perms:
                    has_global_approval = True
                if "event.view_manage" in perms:
                    has_global_view_manage = True
            elif assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
                if "event.approve_community" in perms:
                    approvable_comm_ids.add(assignment.scope_id)

    for comm_id in Community.objects.filter(coordinator_id=user.id).values_list("id", flat=True):
        approvable_comm_ids.add(comm_id)

    if has_global_hod or has_global_teacher:
        dept_id = _resolve_user_department_community_id(user)
        if dept_id is not None:
            approvable_comm_ids.add(dept_id)

    return {
        "is_admin": is_admin_flag,
        "is_principal": is_principal_flag,
        "has_global_approval": is_admin_flag or is_principal_flag or has_global_approval,
        "has_global_view_manage": is_admin_flag or is_principal_flag or has_global_view_manage,
        "approvable_comm_ids": approvable_comm_ids,
        "assignments": assignments,
    }


def has_global_event_approval_access(user) -> bool:
    """Return True if `user` can approve events campus-wide across all communities."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) in (
        BaseRole.ADMIN,
        "super_admin",
        BaseRole.PRINCIPAL,
    ):
        return True
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.GLOBAL,
    ).select_related("role"):
        slug = assignment.role.slug
        if slug in ADMIN_ROLE_SLUGS or slug == "principal":
            return True
        if slug in ("teacher", "hod"):
            continue
        if "event.approve_community" in _resolve_role_permissions(assignment.role):
            return True
    return False


def has_global_event_view_manage_access(user) -> bool:
    """Return True if `user` holds global read-only access to event management."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) in (
        BaseRole.ADMIN,
        "super_admin",
        BaseRole.PRINCIPAL,
    ):
        return True
    for assignment in UserRole.objects.filter(user=user).select_related("role"):
        slug = assignment.role.slug
        if slug in ADMIN_ROLE_SLUGS and assignment.scope_type == ScopeType.GLOBAL:
            return True
        if slug == "principal" and assignment.scope_type == ScopeType.GLOBAL:
            return True
        if slug in ("hod", "teacher"):
            continue
        if (
            assignment.scope_type == ScopeType.GLOBAL
            and "event.view_manage" in _resolve_role_permissions(assignment.role)
        ):
            return True
    return False


_SCOPED_MANAGE_PERMISSIONS: frozenset[str] = (
    _EVENT_PERMISSIONS - {"event.create_proposal"}
)


def get_scoped_manage_community_ids(user) -> set[UUID]:
    """Return community UUIDs where `user` holds a scoped role with event management permissions beyond proposals."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    community_ids: set[UUID] = set()
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id__isnull=False,
    ).select_related("role"):
        if assignment.role.slug == "student":
            continue
        if _resolve_role_permissions(assignment.role) & _SCOPED_MANAGE_PERMISSIONS:
            community_ids.add(assignment.scope_id)
    return community_ids


def get_viewable_manage_community_ids(user) -> set[UUID]:
    """Return community UUIDs where `user` holds community-scoped `event.view_manage`."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    community_ids: set[UUID] = set()
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id__isnull=False,
    ).select_related("role"):
        if "event.view_manage" in _resolve_role_permissions(assignment.role):
            community_ids.add(assignment.scope_id)
    return community_ids


def get_approvable_community_ids(user) -> set[UUID]:
    """Return community UUIDs where `user` holds scoped `event.approve_community`."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    return _get_event_access_snapshot(user)["approvable_comm_ids"]


def can_approve_event(user, event_or_id) -> bool:
    """Return True if `user` is authorized to approve or reject the given event."""
    return has_event_permission(user, event_or_id, "event.approve_community")


def has_event_permission(user, event_or_id, permission: str) -> bool:
    """Strictly check permissions for a SINGLE event using stacked RBAC union semantics.

    Evaluation order:
    1. Admin (superuser / admin / super_admin global role) -> all permissions.
    2. Principal (global) -> all event permissions.
    3. HOD (for their department) -> all event permissions.
    4. Club Coordinator (for their club) -> community_coordinator permissions.
    5. Approving or Assigned Approver (`event.approved_by_id == user.id` or `event.approver_id == user.id`)
       -> teacher permissions + view_manage on this specific event (no event.delete).
    6. Department Teacher:
       - own department: create/approve/publish/view_manage/attendance.view_all_past, plus full
         teacher perms if they created the event.
       - other departments/communities: read-only `event.view_manage` ONLY on published/completed
         events, plus `attendance.view_all_past` (and creator edit if unassigned teacher with zero
         teacher departments).
    7. Event creator (`event.created_by_id == user.id`): always `event.view_manage`; edit/delete/
       ticket.customize ONLY while `status in (draft, rejected)`.
    8. Club Lead (clubs only `kind == "club"`): `event.create_proposal` & `event.view_manage`.
    9. Custom stacked `UserRole` assignments (global or matching `event.community_id`).
    10. Faculty read-only past event list (`attendance.view_all_past`).
    11. Strict per-event collaborator (`EventCollaborator` matching both `event_id` and `user_id`).
    """
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if permission not in ALL_PERMISSIONS:
        return False

    event = _resolve_event(event_or_id)
    if event is None:
        return False

    # Fast-path admin / principal flags before hitting UserRole
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) in (
        BaseRole.ADMIN,
        "super_admin",
    ):
        return True
    if permission in _EVENT_PERMISSIONS and getattr(user, "base_role", None) == BaseRole.PRINCIPAL:
        return True

    # Fetch user's assignments once for all stacked role checks
    assignments = list(UserRole.objects.filter(user=user).select_related("role"))

    # 1. Admin via global UserRole
    if any(
        a.role.slug in ADMIN_ROLE_SLUGS and a.scope_type == ScopeType.GLOBAL
        for a in assignments
    ):
        return True

    # 2. Principal via global UserRole
    if permission in _EVENT_PERMISSIONS and any(
        a.role.slug == "principal" and a.scope_type == ScopeType.GLOBAL
        for a in assignments
    ):
        return True

    community = event.community

    # 3. HOD for their department
    if permission in _EVENT_PERMISSIONS:
        is_hod_for_event = any(
            a.role.slug == "hod"
            and a.scope_type == ScopeType.COMMUNITY
            and a.scope_id == event.community_id
            for a in assignments
        ) or (
            community.kind == CommunityKind.DEPARTMENT and community.coordinator_id == user.id
        )
        if not is_hod_for_event:
            has_global_hod = getattr(user, "base_role", None) == BaseRole.HOD or any(
                a.role.slug == "hod" and a.scope_type == ScopeType.GLOBAL
                for a in assignments
            )
            if has_global_hod and _resolve_user_department_community_id(user) == event.community_id:
                is_hod_for_event = True
        if is_hod_for_event:
            return True

    # 4. Club Coordinator
    if community.kind == CommunityKind.CLUB:
        is_club_coord = community.coordinator_id == user.id or any(
            a.role.slug == "community_coordinator"
            and a.scope_type == ScopeType.COMMUNITY
            and a.scope_id == event.community_id
            for a in assignments
        )
        if is_club_coord and permission in BUILTIN_ROLES["community_coordinator"]["permissions"]:
            return True

    # 5. Approving / Assigned Approver (approved_by_id or approver_id)
    teacher_perms = BUILTIN_ROLES["teacher"]["permissions"]
    if (
        event.approved_by_id == user.id or event.approver_id == user.id
    ) and permission in (teacher_perms | {"event.view_manage"}):
        return True

    # 6. Department Teacher
    user_is_teacher = getattr(user, "base_role", None) == BaseRole.TEACHER or any(
        a.role.slug == "teacher" for a in assignments
    )
    if user_is_teacher:
        teacher_dept_ids = {
            a.scope_id
            for a in assignments
            if a.role.slug == "teacher"
            and a.scope_type == ScopeType.COMMUNITY
            and a.scope_id is not None
        }
        has_global_teacher = getattr(user, "base_role", None) == BaseRole.TEACHER or any(
            a.role.slug == "teacher" and a.scope_type == ScopeType.GLOBAL
            for a in assignments
        )
        if has_global_teacher:
            user_dept_id = _resolve_user_department_community_id(user)
            if user_dept_id is not None:
                teacher_dept_ids.add(user_dept_id)

        if event.community_id in teacher_dept_ids:
            if permission in {
                "event.approve_community",
                "event.publish_direct",
                "event.create_community",
                "event.create_proposal",
                "event.view_manage",
                "attendance.view_all_past",
            }:
                return True
            if event.created_by_id == user.id and permission in teacher_perms:
                return True
        else:
            if permission == "attendance.view_all_past":
                return True
            if (
                permission == "event.view_manage"
                and event.status in (EventStatus.PUBLISHED, EventStatus.COMPLETED)
            ):
                return True
            if (
                not teacher_dept_ids
                and event.created_by_id == user.id
                and permission in teacher_perms
            ):
                return True

    # 7. Event creator (Student / Club Lead / general) — editable only in draft or rejected
    if event.created_by_id == user.id:
        if permission == "event.view_manage":
            return True
        if event.status in _DRAFT_EDITABLE_STATUSES and permission in {
            "event.edit",
            "event.delete",
            "ticket.customize",
        }:
            return True

    # 9. Club Lead (clubs only)
    if community.kind == CommunityKind.CLUB:
        lead_ids = {str(x) for x in (community.lead_user_ids or [])}
        is_club_lead = str(user.id) in lead_ids or any(
            a.role.slug == "community_lead"
            and a.scope_type == ScopeType.COMMUNITY
            and a.scope_id == event.community_id
            for a in assignments
        )
        if is_club_lead and permission in {"event.create_proposal", "event.view_manage"}:
            return True

    # 10. Custom stacked UserRole assignments (global or matching event.community_id)
    for assignment in assignments:
        if not assignment.role.is_custom:
            continue
        is_global = assignment.scope_type == ScopeType.GLOBAL
        matches_comm = (
            assignment.scope_type == ScopeType.COMMUNITY
            and assignment.scope_id == event.community_id
        )
        if (is_global or matches_comm) and permission in _resolve_role_permissions(assignment.role):
            return True

    # 11. Faculty read-only past-event participant list
    if permission == "attendance.view_all_past":
        if permission in get_effective_permissions(user, community_id=event.community_id):
            return True

    # 12. Strict per-event collaborator check (MUST match BOTH event_id and user_id)
    collab_qs = EventCollaborator.objects.filter(event_id=event.id, user_id=user.id)
    for collab in collab_qs:
        allowed = EVENT_ROLE_PERMISSIONS.get(collab.event_role, frozenset())
        if permission in allowed:
            return True

    return False


def _get_request_user(request):
    user = getattr(request, "auth", None)
    if user and getattr(user, "is_authenticated", False):
        return user
    user = getattr(request, "user", None)
    if user and getattr(user, "is_authenticated", False):
        return user
    return None


def require_admin(func: Callable) -> Callable:
    """Django Ninja endpoint decorator restricted strictly to Admin users."""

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
    """Return hierarchical account provisioning permissions and department scope."""
    empty = {
        "can_create_accounts": False,
        "tier": None,
        "allowed_roles": [],
        "is_department_scoped": False,
        "department_ids": set(),
    }
    if not user or not getattr(user, "is_authenticated", False):
        return empty
    if is_admin(user):
        return {
            "can_create_accounts": True,
            "tier": "admin",
            "allowed_roles": ["student", "teacher", "hod", "principal"],
            "is_department_scoped": False,
            "department_ids": set(),
        }
    if _is_principal(user):
        return {
            "can_create_accounts": True,
            "tier": "principal",
            "allowed_roles": ["student", "teacher", "hod", "principal"],
            "is_department_scoped": False,
            "department_ids": set(),
        }
    if has_permission(user, "accounts.create"):
        return {
            "can_create_accounts": True,
            "tier": "custom",
            "allowed_roles": ["student", "teacher", "hod", "principal"],
            "is_department_scoped": False,
            "department_ids": set(),
        }
    hod_dept_ids = get_hod_department_ids(user)
    custom_scope_ids: set[UUID] = set()
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id__isnull=False,
    ).select_related("role"):
        if "accounts.create" in _resolve_role_permissions(assignment.role):
            custom_scope_ids.add(assignment.scope_id)
    custom_dept_ids: set[UUID] = set()
    if custom_scope_ids:
        custom_dept_ids = set(
            Community.objects.filter(
                id__in=custom_scope_ids,
                kind=CommunityKind.DEPARTMENT,
            ).values_list("id", flat=True)
        )
    combined_dept_ids = hod_dept_ids | custom_dept_ids
    if combined_dept_ids:
        return {
            "can_create_accounts": True,
            "tier": "hod" if hod_dept_ids else "custom",
            "allowed_roles": ["student", "teacher", "hod"],
            "is_department_scoped": True,
            "department_ids": combined_dept_ids,
        }
    return {
        "can_create_accounts": False,
        "tier": None,
        "allowed_roles": [],
        "is_department_scoped": False,
        "department_ids": set(),
    }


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
    """Validate whether `actor` may assign/revoke `role` in `(scope_type, scope_id)` for `target_user`.

    Returns `None` when allowed, or `(http_status_code, error_detail)`.
    """
    # Club Lead is strictly valid for club communities only (all actors).
    if role.slug == "community_lead" and (
        scope_type != ScopeType.COMMUNITY
        or comm is None
        or comm.kind != CommunityKind.CLUB
    ):
        return 400, "Club Lead role can only be assigned to club communities."

    if is_admin(actor):
        return None

    # Non-Admins can never assign Admin roles or modify Admin accounts.
    if role.slug in ADMIN_ROLE_SLUGS:
        return 403, "Only Admin can assign or remove Admin roles."
    if target_user is not None and is_admin(target_user):
        return 403, "You cannot modify roles for an Admin."

    scope = get_role_management_scope(actor)
    if not scope["can_manage_roles"]:
        return 403, "You do not have permission to assign roles."

    if scope["is_global"]:
        comm_scope = scope_id if scope_type == ScopeType.COMMUNITY else None
        actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
        if _is_principal(actor):
            if role.rank > actor_rank:
                return 403, f"You can only assign roles equal to or below your rank ({actor_rank})."
        else:
            if role.rank >= actor_rank:
                return 403, f"You can only assign roles with a rank strictly below your rank ({actor_rank})."
        target_perms = _resolve_role_permissions(role)
        actor_perms = get_actor_grantable_permissions(actor, community_id=comm_scope)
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
        if role.slug not in {"community_lead", "community_coordinator"} and not role.is_custom:
            return 403, f"The '{role.name}' role cannot be assigned to a club community by an HOD."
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
    actor_perms = get_actor_grantable_permissions(actor, community_id=perm_dept_id)
    disallowed = target_perms - actor_perms
    if disallowed:
        return (
            403,
            f"Cannot assign a role containing permissions you do not possess: {', '.join(sorted(disallowed))}.",
        )
    return None


def require_account_provisioning(func: Callable) -> Callable:
    """Django Ninja endpoint decorator requiring HOD, Principal, Admin, or `accounts.create`."""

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
    """Endpoint decorator allowing `roles.manage`, `users.view_all`, or `users.view_department`."""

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
    """Django Ninja endpoint decorator requiring Admin or scoped `roles.manage`."""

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
    """Django Ninja endpoint decorator enforcing global or community-scoped permission."""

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
    """Django Ninja endpoint decorator enforcing strict event_id-scoped permission."""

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
    """Django Ninja endpoint decorator requiring at least one of the listed role slugs."""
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
