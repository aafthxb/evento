"""Global & custom RBAC Role management and assignment router."""
from uuid import UUID

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from ninja import Router
from ninja_jwt.authentication import JWTAuth

from config.permissions import ALL_PERMISSIONS, require_permission
from core.models import Community, Profile, Role, ScopeType, UserRole
from core.schemas import (
    MessageOut,
    RoleAssignIn,
    RoleAssignmentOut,
    RoleCreateIn,
    RoleOut,
    RoleUpdateIn,
)

router = Router(tags=["Roles"])


def _normalize_permissions(raw: dict[str, bool]) -> dict[str, bool]:
    return {
        perm: bool(raw.get(perm, False))
        for perm in sorted(ALL_PERMISSIONS)
        if perm in raw
    }


def _serialize_role(role: Role) -> RoleOut:
    return RoleOut(
        id=role.id,
        name=role.name,
        slug=role.slug,
        is_custom=role.is_custom,
        permissions_json=role.permissions_json or {},
    )


@router.get("/", response=list[RoleOut], auth=JWTAuth())
@require_permission("roles.manage")
def list_roles(request):
    return [_serialize_role(r) for r in Role.objects.all()]


@router.get("/permissions", response=list[str], auth=JWTAuth())
@require_permission("roles.manage")
def list_permissions(request):
    return sorted(ALL_PERMISSIONS)


@router.post("/", response={201: RoleOut, 400: MessageOut, 409: MessageOut}, auth=JWTAuth())
@require_permission("roles.manage")
def create_role(request, payload: RoleCreateIn):
    name = payload.name.strip()
    slug = slugify(payload.slug or name).replace("-", "_").strip("_")
    if not slug:
        return 400, {"detail": "A valid role name or slug is required."}
    if Role.objects.filter(Q(slug=slug) | Q(name__iexact=name)).exists():
        return 409, {"detail": "A role with this name or slug already exists."}

    role = Role.objects.create(
        name=name,
        slug=slug,
        is_custom=True,
        permissions_json=_normalize_permissions(payload.permissions_json),
    )
    return 201, _serialize_role(role)


@router.patch("/{role_id}", response={200: RoleOut, 400: MessageOut, 409: MessageOut}, auth=JWTAuth())
@require_permission("roles.manage")
def update_role(request, role_id: UUID, payload: RoleUpdateIn):
    role = get_object_or_404(Role, id=role_id)
    data = payload.model_dump(exclude_unset=True)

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

    if "permissions_json" in data and data["permissions_json"] is not None:
        role.permissions_json = _normalize_permissions(data["permissions_json"])

    role.save()
    return 200, _serialize_role(role)


@router.delete("/{role_id}", response={200: MessageOut, 400: MessageOut}, auth=JWTAuth())
@require_permission("roles.manage")
def delete_role(request, role_id: UUID):
    role = get_object_or_404(Role, id=role_id)
    if not role.is_custom:
        return 400, {"detail": "Built-in roles cannot be deleted."}
    role.delete()
    return 200, {"detail": f"Deleted role {role.name}."}


@router.get("/assignments", response=list[RoleAssignmentOut], auth=JWTAuth())
@require_permission("roles.manage")
def list_role_assignments(request, role_id: UUID | None = None):
    qs = UserRole.objects.select_related("user", "role").order_by("role__name", "user__full_name")
    if role_id:
        qs = qs.filter(role_id=role_id)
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
            scope_type=a.scope_type,
            scope_id=a.scope_id,
            community_name=comm_map.get(a.scope_id) if a.scope_id else None,
        )
        for a in assignments
    ]


@router.post("/assignments", response={201: RoleAssignmentOut, 400: MessageOut}, auth=JWTAuth())
@require_permission("roles.manage")
def assign_user_role(request, payload: RoleAssignIn):
    role = get_object_or_404(Role, id=payload.role_id)

    user = None
    if payload.user_id:
        user = Profile.objects.filter(id=payload.user_id).first()
    elif payload.user_email:
        user = Profile.objects.filter(email__iexact=str(payload.user_email).strip()).first()

    if user is None:
        return 400, {"detail": "User not found. Check the email address and try again."}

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

    assignment, _ = UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=payload.scope_type,
        scope_id=scope_id,
    )
    return 201, RoleAssignmentOut(
        id=assignment.id,
        user_id=user.id,
        user_full_name=user.full_name,
        user_email=user.email,
        role_id=role.id,
        role_slug=role.slug,
        role_name=role.name,
        scope_type=assignment.scope_type,
        scope_id=assignment.scope_id,
        community_name=community_name,
    )


@router.delete("/assignments/{assignment_id}", response={200: MessageOut}, auth=JWTAuth())
@require_permission("roles.manage")
def revoke_user_role(request, assignment_id: UUID):
    assignment = get_object_or_404(UserRole, id=assignment_id)
    assignment.delete()
    return 200, {"detail": "Role assignment removed."}
