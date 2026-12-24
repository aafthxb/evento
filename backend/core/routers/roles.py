"""Global & custom RBAC Role management and assignment router."""
from uuid import UUID

from django.db import transaction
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
    has_permission,
    get_user_directory_scope,
    is_admin,
    require_role_management,
    require_user_directory_access,
)
from core.models import Community, CommunityKind, Profile, Role, ScopeType, UserRole
from core.schemas import (
    MessageOut,
    RoleAssignIn,
    RoleAssignmentBulkIn,
    RoleAssignmentBulkItemOut,
    RoleAssignmentBulkOut,
    RoleAssignmentOut,
    RoleAssignmentUpdateIn,
    RoleCreateIn,
    RoleOut,
    RoleUpdateIn,
)
from core.services.accounts import AccountProvisionError, delete_user_account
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
@require_user_directory_access
def list_role_assignments(request, role_id: UUID | None = None):
    """Read-only Users directory: campus-wide or scoped to the viewer's department(s)."""
    actor: Profile = request.auth
    dir_scope = get_user_directory_scope(actor)
    is_global_viewer = dir_scope["is_global"]
    allowed_comm_ids = set(dir_scope["community_ids"])

    visible_user_ids: set[UUID] = set()
    if not is_global_viewer:
        member_q = Q(department_id__in=allowed_comm_ids)
        for dept_name in Community.objects.filter(
            id__in=allowed_comm_ids, kind=CommunityKind.DEPARTMENT
        ).values_list("name", flat=True):
            member_q |= Q(department_name__iexact=dept_name)
        member_q |= Q(
            role_assignments__scope_type=ScopeType.COMMUNITY,
            role_assignments__scope_id__in=allowed_comm_ids,
        )
        visible_user_ids = set(
            Profile.objects.filter(member_q).values_list("id", flat=True)
        )

    qs = UserRole.objects.select_related("user", "user__department", "role").order_by(
        "-role__rank", "role__name", "user__full_name", "user__email"
    )
    if role_id:
        qs = qs.filter(role_id=role_id)
    if not is_global_viewer:
        qs = qs.filter(user_id__in=visible_user_ids)
    assignments = list(qs)
    comm_ids = {a.scope_id for a in assignments if a.scope_type == ScopeType.COMMUNITY and a.scope_id}
    comm_map = {
        c.id: c.name for c in Community.objects.filter(id__in=comm_ids)
    } if comm_ids else {}

    assigned_rows = [
        _serialize_assignment(
            a,
            community_name=comm_map.get(a.scope_id) if a.scope_id else None,
        )
        for a in assignments
    ]

    if role_id is not None:
        return assigned_rows

    unassigned_profiles = list(
        Profile.objects.filter(role_assignments__isnull=True)
        .select_related("department")
        .order_by("full_name", "email")
    )
    unassigned_rows: list[RoleAssignmentOut] = []
    for profile in unassigned_profiles:
        if not is_global_viewer and profile.id not in visible_user_ids:
            continue
        unassigned_rows.append(_serialize_unassigned_user(profile))

    return assigned_rows + unassigned_rows


def _serialize_assignment(
    assignment: UserRole,
    community_name: str | None = None,
) -> RoleAssignmentOut:
    user = assignment.user
    return RoleAssignmentOut(
        id=assignment.id,
        user_id=user.id,
        user_full_name=user.full_name,
        user_email=user.email,
        user_base_role=user.base_role,
        user_account_type=user.account_type,
        user_is_superuser=bool(user.is_superuser),
        user_department_id=user.department_id,
        user_department_name=user.department_name or (user.department.name if user.department_id else ""),
        user_avatar_url=user.avatar_url,
        user_program_level=user.program_level,
        user_year_of_study=user.year_of_study,
        user_roll_number=user.roll_number,
        user_designation=user.designation,
        user_staff_id=user.staff_id,
        user_phone=user.phone or "",
        has_role=True,
        role_id=assignment.role_id,
        role_slug=assignment.role.slug,
        role_name=assignment.role.name,
        role_rank=assignment.role.rank,
        scope_type=assignment.scope_type,
        scope_id=assignment.scope_id,
        community_name=community_name,
    )


def _serialize_unassigned_user(user: Profile) -> RoleAssignmentOut:
    return RoleAssignmentOut(
        id=None,
        user_id=user.id,
        user_full_name=user.full_name,
        user_email=user.email,
        user_base_role=user.base_role,
        user_account_type=user.account_type,
        user_is_superuser=bool(user.is_superuser),
        user_department_id=user.department_id,
        user_department_name=user.department_name or (user.department.name if user.department_id else ""),
        user_avatar_url=user.avatar_url,
        user_program_level=user.program_level,
        user_year_of_study=user.year_of_study,
        user_roll_number=user.roll_number,
        user_designation=user.designation,
        user_staff_id=user.staff_id,
        user_phone=user.phone or "",
        has_role=False,
        role_id=None,
        role_slug=None,
        role_name=None,
        role_rank=None,
        scope_type=None,
        scope_id=None,
        community_name=None,
    )


def _resolve_scope_community(
    scope_type: str,
    scope_id: UUID | None,
) -> tuple[Community | None, UUID | None, str | None, tuple[int, str] | None]:
    if scope_type == ScopeType.COMMUNITY:
        if not scope_id:
            return None, None, None, (400, "Community-scoped role assignments require a community.")
        comm = Community.objects.filter(id=scope_id).first()
        if comm is None:
            return None, None, None, (400, "Selected community does not exist.")
        return comm, comm.id, comm.name, None
    return None, None, None, None


def _validate_target_role_and_scope(
    actor: Profile,
    role: Role,
    scope_type: str,
    comm: Community | None,
    scope_id: UUID | None,
) -> tuple[int, str] | None:
    if not is_admin(actor):
        scope = get_role_management_scope(actor)
        if not can_manage_roles_in_scope(actor, scope_type, scope_id):
            return 403, "You do not have permission to assign roles in this scope."
        if not scope["is_global"] and role.slug != "teacher":
            return 403, "HODs can only assign the Teacher role for their own department."
        comm_scope = scope_id if scope_type == ScopeType.COMMUNITY else None
        actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
        if role.rank >= actor_rank:
            return 403, f"You can only assign roles with a rank strictly below your rank ({actor_rank})."
        target_perms = _resolve_role_permissions(role)
        actor_perms = get_actor_grantable_permissions(actor, community_id=comm_scope)
        disallowed = target_perms - actor_perms
        if disallowed:
            return 403, f"Cannot assign a role containing permissions you do not possess: {', '.join(sorted(disallowed))}."

    # Club Lead is strictly valid for club communities only (all actors).
    if role.slug == "community_lead" and (
        scope_type != ScopeType.COMMUNITY
        or comm is None
        or comm.kind != CommunityKind.CLUB
    ):
        return 400, "Club Lead role can only be assigned to club communities."
    return None


def _validate_target_user_for_role(
    actor: Profile,
    user: Profile,
    scope_type: str,
    scope_id: UUID | None,
) -> tuple[int, str] | None:
    if not is_admin(actor):
        if is_admin(user):
            return 403, "You cannot modify roles for an Admin."
        scope = get_role_management_scope(actor)
        if not scope["is_global"] and scope_type == ScopeType.COMMUNITY:
            target_dept_id = _resolve_user_department_community_id(user)
            if target_dept_id is not None and target_dept_id != scope_id:
                return 403, "HODs can only assign the Teacher role to users in their own department."
    return None


def _validate_revoke_permission(actor: Profile, assignment: UserRole) -> tuple[int, str] | None:
    if is_admin(actor):
        return None
    if is_admin(assignment.user):
        return 403, "You cannot remove roles from an Admin."
    scope = get_role_management_scope(actor)
    if not can_manage_roles_in_scope(actor, assignment.scope_type, assignment.scope_id):
        return 403, "You do not have permission to remove role assignments in this scope."
    if not scope["is_global"] and assignment.role.slug != "teacher":
        return 403, "HODs can only remove the Teacher role within their own department."
    comm_scope = assignment.scope_id if assignment.scope_type == ScopeType.COMMUNITY else None
    actor_rank = get_user_max_role_rank(actor, community_id=comm_scope)
    if assignment.role.rank >= actor_rank:
        return 403, f"You can only remove roles with a rank strictly below your rank ({actor_rank})."
    return None


def _apply_role_change(
    actor: Profile,
    assignment: UserRole,
    new_role: Role,
    new_scope_type: str,
    new_scope_id: UUID | None,
    community_name: str | None,
    *,
    bulk: bool = False,
) -> UserRole:
    old_meta = {
        "previous_role_slug": assignment.role.slug,
        "previous_role_name": assignment.role.name,
        "previous_scope_type": assignment.scope_type,
        "previous_scope_id": str(assignment.scope_id) if assignment.scope_id else None,
    }
    user_obj = assignment.user
    with transaction.atomic():
        dup_filter = UserRole.objects.filter(
            user=user_obj,
            role=new_role,
            scope_type=new_scope_type,
        ).exclude(id=assignment.id)
        if new_scope_id is not None:
            existing = dup_filter.filter(scope_id=new_scope_id).select_related("user", "role").first()
        else:
            existing = dup_filter.filter(scope_id__isnull=True).select_related("user", "role").first()

        if existing is not None:
            assignment.delete()
            resulting = existing
            merged = True
        else:
            assignment.role = new_role
            assignment.scope_type = new_scope_type
            assignment.scope_id = new_scope_id
            assignment.save()
            resulting = assignment
            merged = False

    log_activity(
        actor=actor,
        action="role.update_assignment",
        target_type="user_role",
        target_id=resulting.id,
        target_label=f"{user_obj.email} -> {new_role.name}",
        metadata={
            **old_meta,
            "user_id": str(user_obj.id),
            "user_email": user_obj.email,
            "role_slug": new_role.slug,
            "role_name": new_role.name,
            "scope_type": new_scope_type,
            "scope_id": str(new_scope_id) if new_scope_id else None,
            "community_name": community_name,
            "merged_duplicate": merged,
            "bulk": bulk,
        },
    )
    return resulting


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

    comm, scope_id, community_name, err = _resolve_scope_community(
        payload.scope_type, payload.scope_id
    )
    if err:
        return err[0], {"detail": err[1]}

    user_err = _validate_target_user_for_role(actor, user, payload.scope_type, scope_id)
    if user_err:
        return user_err[0], {"detail": user_err[1]}

    role_err = _validate_target_role_and_scope(actor, role, payload.scope_type, comm, scope_id)
    if role_err:
        return role_err[0], {"detail": role_err[1]}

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
    return 201, _serialize_assignment(assignment, community_name=community_name)


@router.post(
    "/assignments/bulk",
    response={200: RoleAssignmentBulkOut, 400: MessageOut, 403: MessageOut},
    auth=JWTAuth(),
)
@require_role_management
def bulk_assignment_action(request, payload: RoleAssignmentBulkIn):
    """Perform bulk role change, role unassignment, or safe account deletion."""
    actor: Profile = request.auth
    action = payload.action
    assignment_ids = list(dict.fromkeys(payload.assignment_ids))
    results: list[RoleAssignmentBulkItemOut] = []
    succeeded = 0
    failed = 0

    if action == "unassign":
        if not assignment_ids:
            return 400, {"detail": "Select at least one role assignment."}
        for aid in assignment_ids:
            assignment = (
                UserRole.objects.select_related("user", "role").filter(id=aid).first()
            )
            if assignment is None:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(aid),
                        status="failed",
                        reason="Assignment not found.",
                    )
                )
                continue
            label = f"{assignment.user.full_name} ({assignment.role.name})"
            err = _validate_revoke_permission(actor, assignment)
            if err:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(aid),
                        label=label,
                        status="failed",
                        reason=err[1],
                    )
                )
                continue
            meta = {
                "user_id": str(assignment.user_id),
                "user_email": assignment.user.email,
                "role_slug": assignment.role.slug,
                "role_name": assignment.role.name,
                "scope_type": assignment.scope_type,
                "scope_id": str(assignment.scope_id) if assignment.scope_id else None,
                "bulk": True,
            }
            audit_label = f"{assignment.user.email} -x {assignment.role.name}"
            assignment.delete()
            log_activity(
                actor=actor,
                action="role.remove",
                target_type="user_role",
                target_id=aid,
                target_label=audit_label,
                metadata=meta,
            )
            succeeded += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(aid),
                    label=label,
                    status="succeeded",
                    reason="Role unassigned.",
                )
            )
        detail = f"Unassigned {succeeded} role assignment(s)."
        if failed:
            detail += f" {failed} failed."
        return 200, RoleAssignmentBulkOut(
            action=action,
            processed_count=len(assignment_ids),
            succeeded_count=succeeded,
            failed_count=failed,
            detail=detail,
            results=results,
        )

    if action == "add_role":
        target_user_ids: list[UUID] = list(dict.fromkeys(payload.user_ids))
        if assignment_ids:
            seen = set(target_user_ids)
            for uid in UserRole.objects.filter(id__in=assignment_ids).values_list(
                "user_id", flat=True
            ):
                if uid not in seen:
                    seen.add(uid)
                    target_user_ids.append(uid)

        if not target_user_ids:
            return 400, {"detail": "Select at least one user."}
        if not payload.role_id:
            return 400, {"detail": "Target role is required."}
        new_role = Role.objects.filter(id=payload.role_id).first()
        if new_role is None:
            return 400, {"detail": "Selected role does not exist."}
        comm, scope_id, community_name, scope_err = _resolve_scope_community(
            payload.scope_type, payload.scope_id
        )
        if scope_err:
            return scope_err[0], {"detail": scope_err[1]}
        role_err = _validate_target_role_and_scope(
            actor, new_role, payload.scope_type, comm, scope_id
        )
        if role_err:
            return role_err[0], {"detail": role_err[1]}

        for uid in target_user_ids:
            target_user = Profile.objects.filter(id=uid).first()
            if target_user is None:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(uid),
                        status="failed",
                        reason="User not found.",
                    )
                )
                continue
            label = f"{target_user.full_name} ({target_user.email})"
            user_err = _validate_target_user_for_role(
                actor, target_user, payload.scope_type, scope_id
            )
            if user_err:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(uid),
                        label=label,
                        status="failed",
                        reason=user_err[1],
                    )
                )
                continue
            assignment, created = UserRole.objects.get_or_create(
                user=target_user,
                role=new_role,
                scope_type=payload.scope_type,
                scope_id=scope_id,
            )
            log_activity(
                actor=actor,
                action="role.assign",
                target_type="user_role",
                target_id=assignment.id,
                target_label=f"{target_user.email} -> {new_role.name}",
                metadata={
                    "user_id": str(target_user.id),
                    "user_email": target_user.email,
                    "role_slug": new_role.slug,
                    "role_name": new_role.name,
                    "scope_type": assignment.scope_type,
                    "scope_id": str(scope_id) if scope_id else None,
                    "community_name": community_name,
                    "bulk": True,
                    "already_assigned": not created,
                },
            )
            succeeded += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(uid),
                    label=label,
                    status="succeeded",
                    reason=(
                        f"Assigned {new_role.name}."
                        if created
                        else f"Already had {new_role.name}."
                    ),
                )
            )

        detail = f"Added {new_role.name} to {succeeded} user(s)."
        if failed:
            detail += f" {failed} failed."
        return 200, RoleAssignmentBulkOut(
            action=action,
            processed_count=len(target_user_ids),
            succeeded_count=succeeded,
            failed_count=failed,
            detail=detail,
            results=results,
        )

    if action == "change_role":
        user_ids = list(dict.fromkeys(payload.user_ids))
        if not assignment_ids and not user_ids:
            return 400, {"detail": "Select at least one user or role assignment."}
        if not payload.role_id:
            return 400, {"detail": "Target role is required."}
        new_role = Role.objects.filter(id=payload.role_id).first()
        if new_role is None:
            return 400, {"detail": "Selected role does not exist."}
        comm, scope_id, community_name, scope_err = _resolve_scope_community(
            payload.scope_type, payload.scope_id
        )
        if scope_err:
            return scope_err[0], {"detail": scope_err[1]}
        role_err = _validate_target_role_and_scope(
            actor, new_role, payload.scope_type, comm, scope_id
        )
        if role_err:
            return role_err[0], {"detail": role_err[1]}

        for aid in assignment_ids:
            assignment = (
                UserRole.objects.select_related("user", "role").filter(id=aid).first()
            )
            if assignment is None:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(aid),
                        status="failed",
                        reason="Assignment not found.",
                    )
                )
                continue
            label = f"{assignment.user.full_name} ({assignment.user.email})"
            revoke_err = _validate_revoke_permission(actor, assignment)
            if revoke_err:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(aid),
                        label=label,
                        status="failed",
                        reason=revoke_err[1],
                    )
                )
                continue
            user_err = _validate_target_user_for_role(
                actor, assignment.user, payload.scope_type, scope_id
            )
            if user_err:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(aid),
                        label=label,
                        status="failed",
                        reason=user_err[1],
                    )
                )
                continue
            _apply_role_change(
                actor,
                assignment,
                new_role,
                payload.scope_type,
                scope_id,
                community_name,
                bulk=True,
            )
            succeeded += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(aid),
                    label=label,
                    status="succeeded",
                    reason=f"Changed to {new_role.name}.",
                )
            )

        for uid in user_ids:
            target_user = Profile.objects.filter(id=uid).first()
            if target_user is None:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(uid),
                        status="failed",
                        reason="User not found.",
                    )
                )
                continue
            label = f"{target_user.full_name} ({target_user.email})"
            user_err = _validate_target_user_for_role(
                actor, target_user, payload.scope_type, scope_id
            )
            if user_err:
                failed += 1
                results.append(
                    RoleAssignmentBulkItemOut(
                        id=str(uid),
                        label=label,
                        status="failed",
                        reason=user_err[1],
                    )
                )
                continue
            assignment, _ = UserRole.objects.get_or_create(
                user=target_user,
                role=new_role,
                scope_type=payload.scope_type,
                scope_id=scope_id,
            )
            log_activity(
                actor=actor,
                action="role.assign",
                target_type="user_role",
                target_id=assignment.id,
                target_label=f"{target_user.email} -> {new_role.name}",
                metadata={
                    "user_id": str(target_user.id),
                    "user_email": target_user.email,
                    "role_slug": new_role.slug,
                    "role_name": new_role.name,
                    "scope_type": assignment.scope_type,
                    "scope_id": str(scope_id) if scope_id else None,
                    "community_name": community_name,
                    "bulk": True,
                },
            )
            succeeded += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(uid),
                    label=label,
                    status="succeeded",
                    reason=f"Assigned {new_role.name}.",
                )
            )

        processed = len(assignment_ids) + len(user_ids)
        detail = f"Updated {succeeded} user role(s) to {new_role.name}."
        if failed:
            detail += f" {failed} failed."
        return 200, RoleAssignmentBulkOut(
            action=action,
            processed_count=processed,
            succeeded_count=succeeded,
            failed_count=failed,
            detail=detail,
            results=results,
        )

    # action == "delete_accounts"
    if not has_permission(actor, "accounts.delete"):
        return 403, {"detail": "Missing required permission: accounts.delete"}

    target_user_ids: list[UUID] = list(dict.fromkeys(payload.user_ids))
    if assignment_ids:
        seen = set(target_user_ids)
        for uid in UserRole.objects.filter(id__in=assignment_ids).values_list(
            "user_id", flat=True
        ):
            if uid not in seen:
                seen.add(uid)
                target_user_ids.append(uid)

    if not target_user_ids:
        return 400, {"detail": "Select at least one user account to delete."}
    if target_user_ids == [actor.id]:
        return 400, {"detail": "You cannot delete your own account."}

    for uid in target_user_ids:
        target = Profile.objects.filter(id=uid).first()
        if target is None:
            failed += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(uid),
                    status="failed",
                    reason="Account not found.",
                )
            )
            continue
        label = f"{target.full_name} ({target.email})"
        try:
            delete_user_account(actor, target, bulk=True)
        except AccountProvisionError as exc:
            failed += 1
            results.append(
                RoleAssignmentBulkItemOut(
                    id=str(uid),
                    label=label,
                    status="failed",
                    reason=exc.detail,
                )
            )
            continue
        succeeded += 1
        results.append(
            RoleAssignmentBulkItemOut(
                id=str(uid),
                label=label,
                status="succeeded",
                reason="Account deleted.",
            )
        )

    detail = f"Deleted {succeeded} account(s)."
    if failed:
        detail += f" {failed} failed."
    return 200, RoleAssignmentBulkOut(
        action=action,
        processed_count=len(target_user_ids),
        succeeded_count=succeeded,
        failed_count=failed,
        detail=detail,
        results=results,
    )


@router.patch(
    "/assignments/{assignment_id}",
    response={200: RoleAssignmentOut, 400: MessageOut, 403: MessageOut, 404: MessageOut},
    auth=JWTAuth(),
)
@require_role_management
def update_user_role_assignment(
    request,
    assignment_id: UUID,
    payload: RoleAssignmentUpdateIn,
):
    """Change the role and/or scope of an existing user role assignment."""
    actor: Profile = request.auth
    assignment = get_object_or_404(
        UserRole.objects.select_related("user", "role"),
        id=assignment_id,
    )
    revoke_err = _validate_revoke_permission(actor, assignment)
    if revoke_err:
        return revoke_err[0], {"detail": revoke_err[1]}

    new_role = get_object_or_404(Role, id=payload.role_id)
    comm, scope_id, community_name, scope_err = _resolve_scope_community(
        payload.scope_type, payload.scope_id
    )
    if scope_err:
        return scope_err[0], {"detail": scope_err[1]}

    user_err = _validate_target_user_for_role(
        actor, assignment.user, payload.scope_type, scope_id
    )
    if user_err:
        return user_err[0], {"detail": user_err[1]}

    role_err = _validate_target_role_and_scope(
        actor, new_role, payload.scope_type, comm, scope_id
    )
    if role_err:
        return role_err[0], {"detail": role_err[1]}

    resulting = _apply_role_change(
        actor, assignment, new_role, payload.scope_type, scope_id, community_name
    )
    return 200, _serialize_assignment(resulting, community_name=community_name)


@router.delete("/assignments/{assignment_id}", response={200: MessageOut, 403: MessageOut}, auth=JWTAuth())
@require_role_management
def revoke_user_role(request, assignment_id: UUID):
    actor: Profile = request.auth
    assignment = get_object_or_404(
        UserRole.objects.select_related("user", "role"),
        id=assignment_id,
    )
    err = _validate_revoke_permission(actor, assignment)
    if err:
        return err[0], {"detail": err[1]}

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
