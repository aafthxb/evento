"""Unified Communities router (departments & student clubs)."""
from typing import Literal
from uuid import UUID

from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.db.models.deletion import ProtectedError
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from ninja import Router
from ninja.errors import HttpError
from ninja_jwt.authentication import JWTAuth

from config.permissions import require_permission
from core.models import Community, CommunityKind, Profile, Role, ScopeType, UserRole
from core.schemas import (
    CommunityCreateIn,
    CommunityLeadershipIn,
    CommunityOut,
    CommunityUpdateIn,
    MessageOut,
    UserDirectoryOut,
)
from core.services.audit import log_activity
from core.services.cache import (
    PUBLIC_COMMUNITIES_CACHE_CONTROL,
    PUBLIC_COMMUNITIES_NAMESPACE,
    PUBLIC_COMMUNITIES_TTL,
    invalidate_public_communities_cache,
    make_catalog_key,
)
from core.services.media_validation import validate_image_url

router = Router(tags=["Communities"])


def _serialize_community(comm: Community) -> CommunityOut:
    return CommunityOut(
        id=comm.id,
        name=comm.name,
        slug=comm.slug,
        kind=comm.kind,
        description=comm.description,
        logo_url=comm.logo_url,
        is_active=comm.is_active,
        coordinator_id=comm.coordinator_id,
        coordinator_name=comm.coordinator.full_name if comm.coordinator_id else None,
        lead_user_ids=(
            [str(uid) for uid in (comm.lead_user_ids or [])]
            if comm.kind == CommunityKind.CLUB
            else []
        ),
        created_at=comm.created_at,
        updated_at=comm.updated_at,
    )


def _parse_lead_uuids(raw_ids) -> list[UUID]:
    parsed: list[UUID] = []
    for raw in raw_ids or []:
        try:
            parsed.append(UUID(str(raw)))
        except (TypeError, ValueError):
            continue
    return list(dict.fromkeys(parsed))


def _resolve_community_by_slug_or_id(slug_or_id: str) -> Community | None:
    qs = Community.objects.select_related("coordinator")
    comm = None
    try:
        comm_uuid = UUID(slug_or_id)
        comm = qs.filter(id=comm_uuid).first()
    except ValueError:
        pass
    if comm is None:
        comm = qs.filter(slug=slug_or_id).first()
    return comm


def _check_community_conflicts(
    *,
    name: str | None = None,
    slug: str | None = None,
    exclude_id: UUID | None = None,
) -> tuple[int, dict[str, str]] | None:
    qs = Community.objects.all()
    if exclude_id is not None:
        qs = qs.exclude(id=exclude_id)
    if name and qs.filter(name__iexact=name).exists():
        return 409, {"detail": f"A community with the name '{name}' already exists."}
    if slug and qs.filter(slug__iexact=slug).exists():
        return 409, {"detail": f"A community with the slug '{slug}' already exists."}
    return None


def _sync_leadership_roles(comm: Community, coordinator_id: UUID | None, lead_ids: list[UUID]) -> None:
    """Sync community-scoped coordinator/lead UserRole entries on handover or kind change."""
    coord_slug = "hod" if comm.kind == CommunityKind.DEPARTMENT else "community_coordinator"
    coord_role = Role.objects.filter(slug=coord_slug).first()
    lead_role = Role.objects.filter(slug="community_lead").first()

    # Clear both coordinator role variants so club <-> department transitions leave no stale role.
    UserRole.objects.filter(
        role__slug__in=["hod", "community_coordinator"],
        scope_type=ScopeType.COMMUNITY,
        scope_id=comm.id,
    ).delete()
    if coord_role and coordinator_id:
        UserRole.objects.get_or_create(
            user_id=coordinator_id,
            role=coord_role,
            scope_type=ScopeType.COMMUNITY,
            scope_id=comm.id,
        )

    if lead_role:
        UserRole.objects.filter(
            role=lead_role,
            scope_type=ScopeType.COMMUNITY,
            scope_id=comm.id,
        ).delete()
        if comm.kind == CommunityKind.CLUB:
            for uid in lead_ids:
                UserRole.objects.get_or_create(
                    user_id=uid,
                    role=lead_role,
                    scope_type=ScopeType.COMMUNITY,
                    scope_id=comm.id,
                )


@router.get("/", response=list[CommunityOut])
def list_communities(
    request,
    response: HttpResponse,
    kind: Literal["department", "club"] | None = None,
    active_only: bool = True,
    search: str | None = None,
):
    normalized_search = (search or "").strip().lower()
    cache_key = make_catalog_key(
        PUBLIC_COMMUNITIES_NAMESPACE,
        op="list",
        kind=kind,
        active_only=active_only,
        search=normalized_search,
    )
    cached = cache.get(cache_key)
    if cached is not None:
        response["Cache-Control"] = PUBLIC_COMMUNITIES_CACHE_CONTROL
        return cached

    qs = Community.objects.select_related("coordinator").all()
    if kind:
        qs = qs.filter(kind=kind)
    if active_only:
        qs = qs.filter(is_active=True)
    if search:
        term = search.strip()
        qs = qs.filter(Q(name__icontains=term) | Q(slug__icontains=term) | Q(description__icontains=term))
    result = [_serialize_community(c).model_dump() for c in qs]
    cache.set(cache_key, result, timeout=PUBLIC_COMMUNITIES_TTL)
    response["Cache-Control"] = PUBLIC_COMMUNITIES_CACHE_CONTROL
    return result


@router.get("/directory/users", response=list[UserDirectoryOut], auth=JWTAuth())
@require_permission("communities.manage")
def list_directory_users(request, search: str | None = None):
    """Admin user directory helper for one-click community leadership handovers."""
    qs = Profile.objects.filter(is_active=True).select_related("department").order_by("full_name", "email")
    if search:
        term = search.strip()
        qs = qs.filter(Q(full_name__icontains=term) | Q(email__icontains=term))
    return [
        UserDirectoryOut(
            id=u.id,
            full_name=u.full_name,
            email=u.email,
            base_role=u.base_role,
            department_name=u.department_name or (u.department.name if u.department_id else ""),
        )
        for u in qs[:100]
    ]


@router.get("/{slug_or_id}", response={200: CommunityOut, 404: MessageOut})
def get_community(request, response: HttpResponse, slug_or_id: str):
    cache_key = make_catalog_key(
        PUBLIC_COMMUNITIES_NAMESPACE,
        op="detail",
        slug_or_id=slug_or_id.strip().lower(),
    )
    cached = cache.get(cache_key)
    if cached is not None:
        response["Cache-Control"] = PUBLIC_COMMUNITIES_CACHE_CONTROL
        return 200, cached

    comm = _resolve_community_by_slug_or_id(slug_or_id)
    if comm is None:
        return 404, {"detail": "Community not found."}
    payload = _serialize_community(comm).model_dump()
    cache.set(cache_key, payload, timeout=PUBLIC_COMMUNITIES_TTL)
    response["Cache-Control"] = PUBLIC_COMMUNITIES_CACHE_CONTROL
    return 200, payload


@router.post("/", response={201: CommunityOut, 400: MessageOut, 409: MessageOut}, auth=JWTAuth())
@require_permission("communities.manage")
def create_community(request, payload: CommunityCreateIn):
    name = payload.name.strip()
    if not name:
        return 400, {"detail": "Community name cannot be empty."}
    raw_slug = (payload.slug or "").strip()
    slug = slugify(raw_slug) if raw_slug else slugify(name)
    if not slug:
        return 400, {"detail": "A valid slug or name is required."}
    conflict = _check_community_conflicts(name=name, slug=slug)
    if conflict is not None:
        return conflict

    coordinator = None
    if payload.coordinator_id:
        coordinator = Profile.objects.filter(id=payload.coordinator_id).first()
        if coordinator is None:
            return 400, {"detail": "Coordinator user not found."}

    lead_ids: list[UUID] = []
    if payload.kind == CommunityKind.CLUB and payload.lead_user_ids:
        existing_ids = set(
            Profile.objects.filter(id__in=payload.lead_user_ids).values_list("id", flat=True)
        )
        missing = [str(uid) for uid in payload.lead_user_ids if uid not in existing_ids]
        if missing:
            raise HttpError(400, f"Lead user(s) not found: {', '.join(missing)}")
        lead_ids = list(dict.fromkeys(payload.lead_user_ids))

    logo_url, _ = validate_image_url(
        payload.logo_url,
        field_label="Community logo URL",
        allow_data_uri=False,
    )

    try:
        with transaction.atomic():
            comm = Community.objects.create(
                name=name,
                slug=slug,
                kind=payload.kind,
                description=payload.description.strip(),
                logo_url=logo_url,
                is_active=payload.is_active,
                coordinator=coordinator,
                lead_user_ids=[str(uid) for uid in lead_ids],
            )
            _sync_leadership_roles(comm, coordinator.id if coordinator else None, lead_ids)
    except DjangoValidationError as exc:
        return 400, {"detail": "; ".join(exc.messages)}
    except IntegrityError:
        conflict = _check_community_conflicts(name=name, slug=slug)
        if conflict is not None:
            return conflict
        return 409, {"detail": "A community with this name or slug already exists."}

    invalidate_public_communities_cache()
    log_activity(
        actor=request.auth,
        action="community.create",
        target_type="community",
        target_id=comm.id,
        target_label=comm.name,
        metadata={"kind": comm.kind, "slug": comm.slug},
    )
    return 201, _serialize_community(comm)


@router.patch(
    "/{slug_or_id}",
    response={200: CommunityOut, 400: MessageOut, 404: MessageOut, 409: MessageOut},
    auth=JWTAuth(),
)
@require_permission("communities.manage")
def update_community(request, slug_or_id: str, payload: CommunityUpdateIn):
    comm = _resolve_community_by_slug_or_id(slug_or_id)
    if comm is None:
        return 404, {"detail": "Community not found."}

    data = payload.model_dump(exclude_unset=True)
    previous_kind = comm.kind
    previous_name = comm.name

    if "name" in data and data["name"] is not None:
        new_name = data["name"].strip()
        if not new_name:
            return 400, {"detail": "Community name cannot be empty."}
        conflict = _check_community_conflicts(name=new_name, exclude_id=comm.id)
        if conflict is not None:
            return conflict
        comm.name = new_name
    if "slug" in data and data["slug"] is not None:
        raw_slug = data["slug"].strip()
        new_slug = slugify(raw_slug) if raw_slug else slugify(comm.name)
        if not new_slug:
            return 400, {"detail": "Slug must contain letters or numbers."}
        conflict = _check_community_conflicts(slug=new_slug, exclude_id=comm.id)
        if conflict is not None:
            return conflict
        comm.slug = new_slug
    if "kind" in data and data["kind"] is not None:
        new_kind = data["kind"]
        if (
            previous_kind == CommunityKind.DEPARTMENT
            and new_kind == CommunityKind.CLUB
            and comm.department_members.exists()
        ):
            return 400, {
                "detail": "Cannot change kind to club while members are assigned to this department."
            }
        comm.kind = new_kind
    if "description" in data and data["description"] is not None:
        comm.description = data["description"].strip()
    if "logo_url" in data:
        logo_url, _ = validate_image_url(
            data["logo_url"],
            field_label="Community logo URL",
            allow_data_uri=False,
        )
        comm.logo_url = logo_url
    if "is_active" in data and data["is_active"] is not None:
        comm.is_active = data["is_active"]

    if comm.kind == CommunityKind.DEPARTMENT and comm.lead_user_ids:
        comm.lead_user_ids = []

    try:
        with transaction.atomic():
            comm.full_clean()
            comm.save()
            if comm.kind != previous_kind:
                _sync_leadership_roles(
                    comm,
                    comm.coordinator_id,
                    _parse_lead_uuids(comm.lead_user_ids)
                    if comm.kind == CommunityKind.CLUB
                    else [],
                )
            if comm.kind == CommunityKind.DEPARTMENT and comm.name != previous_name:
                Profile.objects.filter(department=comm).update(department_name=comm.name)
    except DjangoValidationError as exc:
        return 400, {"detail": "; ".join(exc.messages)}
    except IntegrityError:
        conflict = _check_community_conflicts(
            name=comm.name,
            slug=comm.slug,
            exclude_id=comm.id,
        )
        if conflict is not None:
            return conflict
        return 409, {"detail": "A community with this name or slug already exists."}

    invalidate_public_communities_cache()
    log_activity(
        actor=request.auth,
        action="community.update",
        target_type="community",
        target_id=comm.id,
        target_label=comm.name,
        metadata={"fields": sorted(data.keys()), "kind": comm.kind},
    )
    return 200, _serialize_community(comm)


@router.post("/{community_id}/leadership", response={200: CommunityOut, 400: MessageOut}, auth=JWTAuth())
@require_permission("communities.manage")
def assign_leadership(request, community_id: UUID, payload: CommunityLeadershipIn):
    """One-click annual handover for department HOD or club Coordinator & Leads (by UUID or email)."""
    comm = get_object_or_404(Community, id=community_id)

    coordinator = None
    if payload.coordinator_id:
        coordinator = Profile.objects.filter(id=payload.coordinator_id).first()
        if coordinator is None:
            return 400, {"detail": "Coordinator user not found."}
    elif payload.coordinator_email:
        coordinator = Profile.objects.filter(email__iexact=str(payload.coordinator_email).strip()).first()
        if coordinator is None:
            return 400, {"detail": f"No user found with email {payload.coordinator_email}."}

    lead_ids: list[UUID] = []
    if comm.kind == CommunityKind.CLUB:
        if payload.lead_emails is not None:
            normalized_emails = [str(e).strip().lower() for e in payload.lead_emails if str(e).strip()]
            if normalized_emails:
                found_users = list(Profile.objects.filter(email__in=normalized_emails))
                found_emails = {u.email.lower() for u in found_users}
                missing_emails = [e for e in normalized_emails if e not in found_emails]
                if missing_emails:
                    return 400, {"detail": f"Lead user(s) not found: {', '.join(missing_emails)}"}
                lead_ids.extend(u.id for u in found_users)

        if payload.lead_user_ids:
            existing_ids = set(
                Profile.objects.filter(id__in=payload.lead_user_ids).values_list("id", flat=True)
            )
            missing = [str(uid) for uid in payload.lead_user_ids if uid not in existing_ids]
            if missing:
                return 400, {"detail": f"Lead user(s) not found: {', '.join(missing)}"}
            lead_ids.extend(payload.lead_user_ids)

        lead_ids = list(dict.fromkeys(lead_ids))

    with transaction.atomic():
        comm.coordinator = coordinator
        comm.lead_user_ids = [str(uid) for uid in lead_ids]
        comm.save(update_fields=["coordinator", "lead_user_ids", "updated_at"])
        _sync_leadership_roles(comm, coordinator.id if coordinator else None, lead_ids)

    invalidate_public_communities_cache()
    log_activity(
        actor=request.auth,
        action="community.handover",
        target_type="community",
        target_id=comm.id,
        target_label=comm.name,
        metadata={
            "kind": comm.kind,
            "coordinator_email": coordinator.email if coordinator else None,
            "lead_count": len(lead_ids),
        },
    )
    return 200, _serialize_community(comm)


@router.delete(
    "/{slug_or_id}",
    response={200: MessageOut, 404: MessageOut, 409: MessageOut},
    auth=JWTAuth(),
)
@require_permission("communities.manage")
def delete_community(request, slug_or_id: str):
    """Delete a community when no events depend on it, cleaning up roles and profile links."""
    comm = _resolve_community_by_slug_or_id(slug_or_id)
    if comm is None:
        return 404, {"detail": "Community not found."}

    event_count = comm.events.count()
    if event_count > 0:
        return 409, {
            "detail": (
                f"Cannot delete '{comm.name}' because {event_count} "
                f"event{'s are' if event_count != 1 else ' is'} linked to it. "
                "Archive (deactivate) the community instead, or delete its events first."
            )
        }

    comm_id = comm.id
    comm_name = comm.name
    comm_slug = comm.slug
    comm_kind = comm.kind

    try:
        with transaction.atomic():
            removed_roles_count, _ = UserRole.objects.filter(
                scope_type=ScopeType.COMMUNITY,
                scope_id=comm.id,
            ).delete()
            detached_profiles_count = Profile.objects.filter(department=comm).update(
                department=None,
                department_name="",
            )
            comm.delete()
    except ProtectedError:
        return 409, {
            "detail": (
                f"Cannot delete '{comm_name}' because it is still referenced by "
                "protected records. Archive it instead."
            )
        }

    invalidate_public_communities_cache()
    log_activity(
        actor=request.auth,
        action="community.delete",
        target_type="community",
        target_id=comm_id,
        target_label=comm_name,
        metadata={
            "kind": comm_kind,
            "slug": comm_slug,
            "detached_profiles_count": detached_profiles_count,
            "removed_role_assignments_count": removed_roles_count,
        },
    )
    return 200, {"detail": f"Deleted community {comm_name}."}
