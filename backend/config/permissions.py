"""7-role RBAC, custom role flags, and strict event_id collaborator scoping."""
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

# Built-in 7 roles matching PRD Section 6.1
BUILTIN_ROLES: dict[str, dict] = {
    "student": {
        "name": "Student",
        "permissions": frozenset({"event.create_proposal"}),
    },
    "community_lead": {
        "name": "Community Lead",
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
        "name": "Community Coordinator",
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
    "principal": {
        "name": "Principal",
        "permissions": frozenset(
            {
                "event.approve_community",
                "attendance.view_all_past",
                "od_letter.generate",
                "report.create",
            }
        ),
    },
    "admin": {
        "name": "Admin",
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
        community = Community.objects.filter(id=cid).only("coordinator_id", "lead_user_ids").first()
        if community:
            if community.coordinator_id == user.id:
                slugs.add("community_coordinator")
            lead_ids = {str(x) for x in (community.lead_user_ids or [])}
            if str(user.id) in lead_ids:
                slugs.add("community_lead")
    return slugs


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


def can_create_event_for_community(user, community: Community) -> bool:
    """Return True if user is authorized to draft/create an event under `community`.

    Authorized when user is:
    - Super Admin or Principal (full access across all communities/departments), OR
    - Community coordinator (Teacher in Charge / HOD), Community Lead, or holds a
      community-scoped UserRole granting event creation/editing on `community`, OR
    - A member whose department matches a department community.
    """
    if not user or not getattr(user, "is_authenticated", False) or community is None:
        return False

    if _is_admin(user) or _is_principal(user):
        return True

    if community.coordinator_id == user.id:
        return True

    lead_ids = {str(x) for x in (community.lead_user_ids or [])}
    if str(user.id) in lead_ids:
        return True

    assignments = UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id=community.id,
    ).select_related("role")
    for assignment in assignments:
        role_perms = _extract_permissions_from_json(assignment.role.permissions_json)
        if not role_perms and assignment.role.slug in BUILTIN_ROLES:
            role_perms = set(BUILTIN_ROLES[assignment.role.slug]["permissions"])
        if role_perms & {"event.create_proposal", "event.create_community", "event.edit"}:
            return True

    if community.kind == CommunityKind.DEPARTMENT:
        if getattr(user, "department_id", None) == community.id:
            return True
        dept_name = (getattr(user, "department_name", "") or "").strip().lower()
        if not getattr(user, "department_id", None) and dept_name and dept_name == community.name.strip().lower():
            return True

    return False


def get_effective_permissions(user, community_id=None) -> set[str]:
    """Resolve effective permission keys for a user, optionally scoped to a community."""
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if _is_admin(user):
        return set(ALL_PERMISSIONS)

    effective: set[str] = set()
    base = getattr(user, "base_role", None)
    if base in BUILTIN_ROLES:
        effective.update(BUILTIN_ROLES[base]["permissions"])

    cid = _normalize_uuid(community_id)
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
        role_perms = _extract_permissions_from_json(assignment.role.permissions_json)
        if not role_perms and assignment.role.slug in BUILTIN_ROLES:
            role_perms = set(BUILTIN_ROLES[assignment.role.slug]["permissions"])
        effective.update(role_perms)

    if cid is not None:
        community = Community.objects.filter(id=cid).only("coordinator_id", "lead_user_ids").first()
        if community:
            if community.coordinator_id == user.id:
                effective.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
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


def _get_community_scoped_role_permissions(user, community_id: UUID) -> set[str]:
    """Return permissions granted specifically by leadership/UserRole on this community."""
    perms: set[str] = set()
    assignments = UserRole.objects.filter(
        user=user,
        scope_type=ScopeType.COMMUNITY,
        scope_id=community_id,
    ).select_related("role")
    for assignment in assignments:
        role_perms = _extract_permissions_from_json(assignment.role.permissions_json)
        if not role_perms and assignment.role.slug in BUILTIN_ROLES:
            role_perms = set(BUILTIN_ROLES[assignment.role.slug]["permissions"])
        perms.update(role_perms)

    community = Community.objects.filter(id=community_id).only("coordinator_id", "lead_user_ids").first()
    if community:
        if community.coordinator_id == user.id:
            perms.update(BUILTIN_ROLES["community_coordinator"]["permissions"])
        lead_ids = {str(x) for x in (community.lead_user_ids or [])}
        if str(user.id) in lead_ids:
            perms.update(BUILTIN_ROLES["community_lead"]["permissions"])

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
        # Global HOD / Principal base role oversight on approval/read/OD/report
        if user.base_role == BaseRole.PRINCIPAL and permission in {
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
