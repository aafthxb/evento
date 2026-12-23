"""Global & custom RBAC Role management and assignment router."""
from uuid import UUID

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from ninja import Router
from ninja_jwt.authentication import JWTAuth

from config.permissions import (
    ALL_PERMISSIONS,
    _resolve_role_permissions,
    _resolve_user_department_community_id,
    can_manage_roles_in_scope,
    get_actor_grantable_permissions,
    get_role_management_scope,
    get_user_max_role_rank,
    is_admin,
    require_role_management,
)
from core.models import Community, CommunityKind, Profile, Role, ScopeType, UserRole
from core.schemas import (
    MessageOut,
    RoleAssignIn,
    RoleAssignmentOut,
    RoleCreateIn,
    RoleOut,
    RoleUpdateIn,
)
from core.services.audit import log_activity

router = Router(tags=["Roles"])


def _normalize_permissions(raw: dict[str, bool]) -> dict[str, bool]:
    return {
        perm: bool(raw.get(perm, False))
        for perm in sorted(ALL_PERMISSIONS)
        if perm in raw
    }


def _enabled_permissions(perms: dict[str, bool]) -> set[str]:
    return {perm for perm, enabled in perms.items() if enabled}


def _serialize_role(role: Role) -> RoleOut:
    return RoleOut(
        id=role.id,
        name=role.name,
        slug=role.slug,
        rank=role.rank,
        is_custom=role.is_custom,
        permissions_json=role.permissions_json or {},
    )


@router.get("/", response=list[RoleOut], auth=JWTAuth())
@require_role_management
def list_roles(request):
    return [_serialize_role(r) for r in Role.objects.all().order_by("-rank", "is_custom", "name")]


@router.get("/permissions", response=list[str], auth=JWTAuth())
@require_role_management
def list_permissions(request):
    actor: Profile = request.auth
    if is_admin(actor):
        return sorted(ALL_PERMISSIONS)
    return sorted(get_actor_grantable_permissions(actor))


@router.post("/", response={201: RoleOut, 400: MessageOut, 403: MessageOut, 409: MessageOut}, auth=JWTAuth())
@require_role_management
def create_role(request, payload: RoleCreateIn):
    actor: Profile = request.auth
    if not is_admin(actor) and not get_role_management_scope(actor)["is_global"]:
        return 403, {"detail": "Only Principal or Admin can create or edit role definitions."}

    name = payload.name.strip()
    slug = slugify(payload.slug or name).replace("-", "_").strip("_")
    if not slug:
        return 400, {"detail": "A valid role name or slug is required."}
    if Role.objects.filter(Q(slug=slug) | Q(name__iexact=name)).exists():
        return 409, {"detail": "A role with this name or slug already exists."}

    perms = _normalize_permissions(payload.permissions_json)
    if not is_admin(actor):
        actor_rank = get_user_max_role_rank(actor)
        if payload.rank >= actor_rank:
            return 403, {
                "detail": f"You can only create roles with a rank strictly below your rank ({actor_rank})."
            }
        disallowed = _enabled_permissions(perms) - get_actor_grantable_permissions(actor)
        if disallowed:
            return 403, {
                "detail": f"Cannot grant permissions you do not possess: {', '.join(sorted(disallowed))}."
            }

    role = Role.objects.create(
        name=name,
        slug=slug,
        rank=payload.rank,
        is_custom=True,
        permissions_json=perms,
    )
    log_activity(
        actor=actor,
        action="role.create",
        target_type="role",
        target_id=role.id,
        target_label=role.name,
        metadata={"slug": role.slug, "rank": role.rank},
    )
    return 201, _serialize_role(role)


@router.get("/assignments", response=list[RoleAssignmentOut], auth=JWTAuth())
@require_role_management
def list_role_assignments(request, role_id: UUID | None = None):
    actor: Profile = request.auth
    qs = UserRole.objects.select_related("user", "role").order_by(
        "-role__rank", "role__name", "user__full_name"
    )
    if role_id:
        qs = qs.filter(role_id=role_id)
    if not is_admin(actor):
        scope = get_role_management_scope(actor)
        if not scope["is_global"]:
            qs = qs.filter(
                scope_type=ScopeType.COMMUNITY,
                scope_id__in=scope["community_ids"],
            )
    assignments = list(qs)
    comm_ids = {a.scope_id for a in assignments if a.scope_type == ScopeType.COMMUNITY and a.scope_id}
    comm_map = {
        c.id: c.name for c in Community.objects.filter(id__in=comm_ids)
    } if comm_ids else {}

    return [
        RoleAssignmentOut(
            id=a.id,
            user_id=a.user_id,
            user_full_name=a.user.full_name,
            user_email=a.user.email,
            role_id=a.role_id,
            role_slug=a.role.slug,
            role_name=a.role.name,
            role_rank=a.role.rank,
            scope_type=a.scope_type,
            scope_id=a.scope_id,
            community_name=comm_map.get(a.scope_id) if a.scope_id else None,
        )
        for a in assignments
    ]


@router.post("/assignments", response={201: RoleAssignmentOut, 400: MessageOut, 403: MessageOut}, auth=JWTAuth())
@require_role_management
def assign_user_role(request, payload: RoleAssignIn):
    actor: Profile = request.auth
    role = get_object_or_404(Role, id=payload.role_id)

    user = None
    if payload.user_id:
        user = Profile.objects.filter(id=payload.user_id).first()
    elif payload.user_email:
        user = Profile.objects.filter(email__iexact=str(payload.user_email).strip()).first()

    if user is None:
        return 400, {"detail": "User not found. Check the email address and try again."}

    comm = None
    scope_id = None
    community_name = None
    if payload.scope_type == ScopeType.COMMUNITY:
        if not payload.scope_id:
            return 400, {"detail": "Community-scoped role assignments require a community."}
        comm = Community.objects.filter(id=payload.scope_id).first()
        if comm is None:
            return 400, {"detail": "Selected community does not exist."}
        scope_id = comm.id
        community_name = comm.name

    if not is_admin(actor):
        if is_admin(user):
            return 403, {"detail": "You cannot modify roles for an Admin."}
        scope = get_role_management_scope(actor)
        if not can_manage_roles_in_scope(actor, payload.scope_type, scope_id):
            return 403, {"detail": "You do not have permission to assign roles in this scope."}
        if not scope["is_global"]:
            if role.slug != "teacher":
                return 403, {
                    "detail": "HODs can only assign the Teacher role for their own department."
                }
            target_dept_id = _resolve_user_department_community_id(user)
            if target_dept_id is not None and target_dept_id != scope_id:
                return 403, {
                    "detail": "HODs can only assign the Teacher role to users in their own department."
                }
        comm_scope = scope_id if payload.scope_type == ScopeType.COMMUNITY else None
        actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
        if role.rank >= actor_rank:
            return 403, {
                "detail": f"You can only assign roles with a rank strictly below your rank ({actor_rank})."
            }
        target_perms = _resolve_role_permissions(role)
        actor_perms = get_actor_grantable_permissions(actor, community_id=comm_scope)
        disallowed = target_perms - actor_perms
        if disallowed:
            return 403, {
                "detail": f"Cannot assign a role containing permissions you do not possess: {', '.join(sorted(disallowed))}."
            }

    # Community Lead is strictly valid for club communities only (all actors).
    if role.slug == "community_lead" and (
        payload.scope_type != ScopeType.COMMUNITY
        or comm is None
        or comm.kind != CommunityKind.CLUB
    ):
        return 400, {"detail": "Community Lead role can only be assigned to club communities."}

    assignment, _ = UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=payload.scope_type,
        scope_id=scope_id,
    )
    log_activity(
        actor=actor,
        action="role.assign",
        target_type="user_role",
        target_id=assignment.id,
        target_label=f"{user.email} -> {role.name}",
        metadata={
            "user_id": str(user.id),
            "user_email": user.email,
            "role_slug": role.slug,
            "role_name": role.name,
            "scope_type": assignment.scope_type,
            "scope_id": str(scope_id) if scope_id else None,
            "community_name": community_name,
        },
    )
    return 201, RoleAssignmentOut(
        id=assignment.id,
        user_id=user.id,
        user_full_name=user.full_name,
        user_email=user.email,
        role_id=role.id,
        role_slug=role.slug,
        role_name=role.name,
        role_rank=role.rank,
        scope_type=assignment.scope_type,
        scope_id=assignment.scope_id,
        community_name=community_name,
    )


@router.delete("/assignments/{assignment_id}", response={200: MessageOut, 403: MessageOut}, auth=JWTAuth())
@require_role_management
def revoke_user_role(request, assignment_id: UUID):
    actor: Profile = request.auth
    assignment = get_object_or_404(
        UserRole.objects.select_related("user", "role"),
        id=assignment_id,
    )
    if not is_admin(actor):
        if is_admin(assignment.user):
            return 403, {"detail": "You cannot remove roles from an Admin."}
        scope = get_role_management_scope(actor)
        if not can_manage_roles_in_scope(actor, assignment.scope_type, assignment.scope_id):
            return 403, {"detail": "You do not have permission to remove role assignments in this scope."}
        if not scope["is_global"] and assignment.role.slug != "teacher":
            return 403, {
                "detail": "HODs can only remove the Teacher role within their own department."
            }
        comm_scope = assignment.scope_id if assignment.scope_type == ScopeType.COMMUNITY else None
        actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
        if assignment.role.rank >= actor_rank:
            return 403, {
                "detail": f"You can only remove roles with a rank strictly below your rank ({actor_rank})."
            }

    meta = {
        "user_id": str(assignment.user_id),
        "user_email": assignment.user.email,
        "role_slug": assignment.role.slug,
        "role_name": assignment.role.name,
        "scope_type": assignment.scope_type,
        "scope_id": str(assignment.scope_id) if assignment.scope_id else None,
    }
    label = f"{assignment.user.email} -x {assignment.role.name}"
    target_id = assignment.id
    assignment.delete()
    log_activity(
        actor=actor,
        action="role.remove",
        target_type="user_role",
        target_id=target_id,
        target_label=label,
        metadata=meta,
    )
    return 200, {"detail": "Role assignment removed."}


@router.patch("/{role_id}", response={200: RoleOut, 400: MessageOut, 403: MessageOut, 409: MessageOut}, auth=JWTAuth())
@require_role_management
def update_role(request, role_id: UUID, payload: RoleUpdateIn):
    actor: Profile = request.auth
    if not is_admin(actor) and not get_role_management_scope(actor)["is_global"]:
        return 403, {"detail": "Only Principal or Admin can create or edit role definitions."}

    role = get_object_or_404(Role, id=role_id)
    data = payload.model_dump(exclude_unset=True)

    if not is_admin(actor):
        actor_rank = get_user_max_role_rank(actor)
        if role.rank >= actor_rank:
            return 403, {
                "detail": f"You can only edit roles with a rank strictly below your rank ({actor_rank})."
            }
        if "rank" in data and data["rank"] is not None and data["rank"] >= actor_rank:
            return 403, {
                "detail": f"Role rank must be strictly below your rank ({actor_rank})."
            }
        if "permissions_json" in data and data["permissions_json"] is not None:
            normalized_check = _normalize_permissions(data["permissions_json"])
            disallowed = _enabled_permissions(normalized_check) - get_actor_grantable_permissions(actor)
            if disallowed:
                return 403, {
                    "detail": f"Cannot grant permissions you do not possess: {', '.join(sorted(disallowed))}."
                }

    if "name" in data and data["name"] is not None:
        new_name = data["name"].strip()
        if Role.objects.filter(name__iexact=new_name).exclude(id=role.id).exists():
            return 409, {"detail": "Another role already uses this name."}
        role.name = new_name

    if "slug" in data and data["slug"] is not None:
        new_slug = slugify(data["slug"]).replace("-", "_").strip("_")
        if not new_slug:
            return 400, {"detail": "Slug cannot be blank."}
        if Role.objects.filter(slug=new_slug).exclude(id=role.id).exists():
            return 409, {"detail": "Another role already uses this slug."}
        role.slug = new_slug

    if "rank" in data and data["rank"] is not None:
        role.rank = data["rank"]

    if "permissions_json" in data and data["permissions_json"] is not None:
        role.permissions_json = _normalize_permissions(data["permissions_json"])

    role.save()
    log_activity(
        actor=actor,
        action="role.update",
        target_type="role",
        target_id=role.id,
        target_label=role.name,
        metadata={"slug": role.slug, "rank": role.rank},
    )
    return 200, _serialize_role(role)


@router.delete("/{role_id}", response={200: MessageOut, 400: MessageOut, 403: MessageOut}, auth=JWTAuth())
@require_role_management
def delete_role(request, role_id: UUID):
    actor: Profile = request.auth
    if not is_admin(actor) and not get_role_management_scope(actor)["is_global"]:
        return 403, {"detail": "Only Principal or Admin can create or edit role definitions."}

    role = get_object_or_404(Role, id=role_id)
    if not is_admin(actor) and role.rank >= get_user_max_role_rank(actor):
        return 403, {"detail": "You can only delete roles strictly below your own rank."}
    if not role.is_custom:
        return 400, {"detail": "Built-in roles cannot be deleted."}
    role_name = role.name
    role_slug = role.slug
    role_id_val = role.id
    role.delete()
    log_activity(
        actor=actor,
        action="role.delete",
        target_type="role",
        target_id=role_id_val,
        target_label=role_name,
        metadata={"slug": role_slug},
    )
    return 200, {"detail": f"Deleted role {role_name}."}
