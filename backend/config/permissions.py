"""7-role RBAC, custom role flags, and strict event_id collaborator scoping."""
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
    ScopeType,
    UserRole,
)

# All 15 PRD Section 6.2 permissions + event-scoped actions
ALL_PERMISSIONS: frozenset[str] = frozenset(
    {
        "event.create_proposal",
        "event.create_community",
        "event.publish_direct",
        "event.approve_community",
        "event.manage_collaborators",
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
        "communities.manage",
        "roles.manage",
    }
)

ROLE_DEFAULT_RANKS: dict[str, int] = {
    "student": 10,
    "community_lead": 20,
    "teacher": 30,
    "community_coordinator": 40,
    "hod": 50,
    "principal": 80,
    "admin": 100,
}

# Built-in 7 roles matching ranked hierarchy & monotonic permission lattice
BUILTIN_ROLES: dict[str, dict] = {
    "student": {
        "name": "Student",
        "rank": 10,
        "permissions": frozenset({"event.create_proposal"}),
    },
    "community_lead": {
        "name": "Student Community Lead",
        "rank": 20,
        "permissions": frozenset(
            {
                "event.create_proposal",
                "event.create_community",
                "event.manage_collaborators",
                "event.edit",
                "registration.approve",
                "payment.verify",
                "ticket.customize",
                "attendance.scan",
                "certificate.manage",
                "od_letter.generate",
                "report.create",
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
                "event.manage_collaborators",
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
        "permissions": ALL_PERMISSIONS - {"communities.manage"},
    },
    "principal": {
        "name": "Principal",
        "rank": 80,
        "permissions": ALL_PERMISSIONS - {"communities.manage"},
    },
    "admin": {
        "name": "Super Admin",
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

# Permissions that always apply globally for Principal/Admin or faculty read-access
_COMMUNITY_SCOPED_PERMISSIONS: frozenset[str] = frozenset(
    {
        "event.create_community",
        "event.approve_community",
        "event.manage_collaborators",
        "event.edit",
        "event.delete",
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
    if slug in BUILTIN_ROLES:
        return set(BUILTIN_ROLES[slug]["permissions"])
    return set()


def is_super_admin(user) -> bool:
    """Return True strictly for Django superusers (unrestricted global access)."""
    return bool(
        user
        and getattr(user, "is_authenticated", False)
        and getattr(user, "is_superuser", False)
    )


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


def _is_admin(user) -> bool:
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if getattr(user, "is_superuser", False) or getattr(user, "base_role", None) == BaseRole.ADMIN:
        return True
    return UserRole.objects.filter(
        user=user,
        role__slug="admin",
        scope_type=ScopeType.GLOBAL,
    ).exists()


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


def get_user_max_role_rank(user, community_id=None) -> int:
    """Compute actor's highest effective role rank (optionally scoped to a community)."""
    if not user or not getattr(user, "is_authenticated", False):
        return 0
    if is_super_admin(user):
        return 100

    cid = _normalize_uuid(community_id)
    max_rank = 0
    user_dept_id = _resolve_user_department_community_id(user) if cid is not None else None

    base = getattr(user, "base_role", None)
    if base in ROLE_DEFAULT_RANKS:
        if cid is None:
            max_rank = max(max_rank, ROLE_DEFAULT_RANKS[base])
        elif base in (BaseRole.ADMIN, BaseRole.PRINCIPAL):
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
    if is_super_admin(user):
        return {
            "can_manage_roles": True,
            "is_global": True,
            "community_ids": set(),
        }

    is_global = getattr(user, "base_role", None) in (BaseRole.ADMIN, BaseRole.PRINCIPAL)
    community_ids: set[UUID] = set()

    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        perms = _resolve_role_permissions(assignment.role)
        if "roles.manage" not in perms:
            continue
        if assignment.scope_type == ScopeType.GLOBAL:
            is_global = True
        elif assignment.scope_type == ScopeType.COMMUNITY and assignment.scope_id:
            community_ids.add(assignment.scope_id)

    for dept_id in Community.objects.filter(
        coordinator_id=user.id,
        kind=CommunityKind.DEPARTMENT,
    ).values_list("id", flat=True):
        community_ids.add(dept_id)

    if getattr(user, "base_role", None) == BaseRole.HOD:
        dept_id = _resolve_user_department_community_id(user)
        if dept_id is not None:
            community_ids.add(dept_id)

    return {
        "can_manage_roles": is_global or bool(community_ids),
        "is_global": is_global,
        "community_ids": community_ids,
    }


def can_manage_roles_in_scope(user, scope_type: str, scope_id: UUID | None) -> bool:
    """Return True if `user` can manage roles within `(scope_type, scope_id)`."""
    scope = get_role_management_scope(user)
    if not scope["can_manage_roles"]:
        return False
    if is_super_admin(user) or scope["is_global"]:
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
    if is_super_admin(user):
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
    if is_super_admin(user) or _is_admin(user) or _is_principal(user):
        return True
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.GLOBAL,
    ).select_related("role"):
        if assignment.role.slug in ("admin", "principal"):
            return True
        role_perms = _resolve_role_permissions(assignment.role)
        if role_perms & {"communities.manage", "event.create_community"}:
            return True
    return False


def can_create_event_for_community(user, community: Community) -> bool:
    """Return True if user is authorized to draft/create an event under `community`.

    Authorized when user is:
    - Super Admin, Admin, Principal, or holds a global role granting `communities.manage`
      or `event.create_community` (full access across all active communities), OR
    - Community coordinator (Teacher in Charge / HOD), Community Lead, or holds a
      community-scoped UserRole granting event creation/editing on `community`, OR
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

    assignments = UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id=community.id,
    ).select_related("role")
    for assignment in assignments:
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

    eligible_role_community_ids: set[UUID] = set()
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
    ).select_related("role"):
        if assignment.scope_id is not None:
            role_perms = _resolve_role_permissions(assignment.role)
            if role_perms & {
                "event.create_proposal",
                "event.create_community",
                "event.edit",
            }:
                eligible_role_community_ids.add(assignment.scope_id)

    user_id_str = str(user.id)
    eligible: list[Community] = []
    for comm in active_communities:
        lead_ids = (
            {str(x) for x in (comm.lead_user_ids or [])}
            if comm.kind == CommunityKind.CLUB
            else set()
        )
        if (
            comm.coordinator_id == user.id
            or user_id_str in lead_ids
            or comm.id in eligible_role_community_ids
            or _matches_user_department(user, comm)
        ):
            eligible.append(comm)
    return eligible


def get_effective_permissions(user, community_id=None) -> set[str]:
    """Resolve effective permission keys for a user, optionally scoped to a community."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if _is_admin(user):
        return set(ALL_PERMISSIONS)

    cid = _normalize_uuid(community_id)
    effective: set[str] = set()
    base = getattr(user, "base_role", None)
    if base in BUILTIN_ROLES:
        base_perms = set(BUILTIN_ROLES[base]["permissions"])
        if base == BaseRole.HOD:
            user_dept_id = _resolve_user_department_community_id(user)
            if cid is None or user_dept_id is None or cid != user_dept_id:
                base_perms.discard("roles.manage")
        effective.update(base_perms)

    assignments = UserRole.objects.filter(user=user).select_related("role")
    for assignment in assignments:
        is_global = assignment.scope_type == ScopeType.GLOBAL
        matches_community = (
            cid is not None
            and assignment.scope_type == ScopeType.COMMUNITY
            and assignment.scope_id == cid
        )
        if not (is_global or matches_community):
            continue
        effective.update(_resolve_role_permissions(assignment.role))

    if cid is not None:
        community = Community.objects.filter(id=cid).only("kind", "coordinator_id", "lead_user_ids").first()
        if community:
            if community.coordinator_id == user.id:
                effective.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
            if community.kind == CommunityKind.CLUB:
                lead_ids = {str(x) for x in (community.lead_user_ids or [])}
                if str(user.id) in lead_ids:
                    effective.update(BUILTIN_ROLES["community_lead"]["permissions"])

    return effective


def has_permission(user, permission: str, community_id=None) -> bool:
    """Check whether user holds a global or community-scoped permission."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if _is_admin(user):
        return True
    if permission not in ALL_PERMISSIONS:
        return False

    cid = _normalize_uuid(community_id)
    if cid is not None:
        return permission in get_effective_permissions(user, community_id=cid)

    return permission in get_effective_permissions(user, community_id=None)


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
    """Return True if `user` can approve events campus-wide across all communities."""
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if _is_admin(user) or _is_principal(user):
        return True
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.GLOBAL,
    ).select_related("role"):
        if "event.approve_community" in _resolve_role_permissions(assignment.role):
            return True
    return False


def get_approvable_community_ids(user) -> set[UUID]:
    """Return community UUIDs where `user` holds scoped `event.approve_community`."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()

    community_ids: set[UUID] = set()
    for assignment in UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id__isnull=False,
    ).select_related("role"):
        if "event.approve_community" in _resolve_role_permissions(assignment.role):
            community_ids.add(assignment.scope_id)

    for comm_id in Community.objects.filter(coordinator_id=user.id).values_list("id", flat=True):
        community_ids.add(comm_id)

    if getattr(user, "base_role", None) == BaseRole.HOD:
        dept_id = _resolve_user_department_community_id(user)
        if dept_id is not None:
            community_ids.add(dept_id)

    return community_ids


def can_approve_event(user, event_or_id) -> bool:
    """Return True if `user` is authorized to approve or reject the given event."""
    return has_event_permission(user, event_or_id, "event.approve_community")


def _get_community_scoped_role_permissions(user, community_id: UUID) -> set[str]:
    """Return permissions granted specifically by leadership/UserRole on this community."""
    perms: set[str] = set()
    assignments = UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id=community_id,
    ).select_related("role")
    for assignment in assignments:
        perms.update(_resolve_role_permissions(assignment.role))

    community = Community.objects.filter(id=community_id).only("kind", "coordinator_id", "lead_user_ids").first()
    if community:
        if community.coordinator_id == user.id:
            perms.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
        if community.kind == CommunityKind.CLUB:
            lead_ids = {str(x) for x in (community.lead_user_ids or [])}
            if str(user.id) in lead_ids:
                perms.update(BUILTIN_ROLES["community_lead"]["permissions"])

    if getattr(user, "base_role", None) == BaseRole.HOD:
        user_dept_id = _resolve_user_department_community_id(user)
        if user_dept_id is not None and user_dept_id == community_id:
            perms.update(BUILTIN_ROLES["hod"]["permissions"])

    return perms


def has_event_permission(user, event_or_id, permission: str) -> bool:
    """Strictly check permissions for a SINGLE event (PRD Section 8 & Section 29).

    Access is granted if any of the following holds:
    1. User is Admin (global superuser / admin role).
    2. User is the event creator or designated approver.
    3. User holds the permission via community-scoped UserRole / leadership on event.community.
       (For HOD delegation: HOD approves via their community scope; a delegated Teacher
        only gets approval/management rights when assigned via community-scoped UserRole
        or event.approver / EventCollaborator.)
    4. User is a faculty member with global `attendance.view_all_past` for read-only past list.
    5. User is explicitly listed in `event_collaborators` FOR THIS `event_id` with an
       event_role granting `permission` (never leaks across events; `editor` cannot delete
       or manage collaborators).
    """
    if not user or not getattr(user, "is_authenticated", False):
        return False
    if _is_admin(user):
        return True
    if permission not in ALL_PERMISSIONS:
        return False

    event = _resolve_event(event_or_id)
    if event is None:
        return False

    # Creator owns the event, except approval/direct-publish rights (must come from role/scope)
    _CREATOR_EXCLUDED = {
        "communities.manage",
        "roles.manage",
        "event.approve_community",
        "event.publish_direct",
    }
    if event.created_by_id == user.id and permission in (ALL_PERMISSIONS - _CREATOR_EXCLUDED):
        return True

    # Assigned approver can approve, manage collaborators, edit, and verify
    if event.approver_id == user.id and permission in {
        "event.approve_community",
        "event.manage_collaborators",
        "event.edit",
        "registration.approve",
        "payment.verify",
        "attendance.view_all_past",
        "od_letter.generate",
        "report.create",
    }:
        return True

    # Faculty / Principal read access to past event participant lists
    if permission == "attendance.view_all_past":
        if permission in get_effective_permissions(user, community_id=event.community_id):
            return True

    # Community-scoped HOD / Coordinator / delegated teacher UserRole
    if permission in _COMMUNITY_SCOPED_PERMISSIONS:
        community_perms = _get_community_scoped_role_permissions(user, event.community_id)
        if permission in community_perms:
            return True
        if permission == "event.approve_community" and has_global_event_approval_access(user):
            return True
        # Global Principal oversight on approval/read/OD/report
        if _is_principal(user) and permission in {
            "event.approve_community",
            "attendance.view_all_past",
            "od_letter.generate",
            "report.create",
        }:
            return True

    # Strict per-event collaborator check (MUST match event_id!)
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


def require_role_management(func: Callable) -> Callable:
    """Django Ninja endpoint decorator requiring superuser or scoped `roles.manage`."""

    @wraps(func)
    def wrapper(request, *args, **kwargs):
        user = _get_request_user(request)
        if not user:
            raise HttpError(401, "Authentication required.")
        if is_super_admin(user) or get_role_management_scope(user)["can_manage_roles"]:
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
            if _is_admin(user):
                return func(request, *args, **kwargs)
            if not (_user_role_slugs(user) & allowed):
                raise HttpError(403, "Insufficient role privileges.")
            return func(request, *args, **kwargs)

        return wrapper

    return decorator
