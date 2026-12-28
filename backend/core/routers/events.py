"""Events, approval routing, collaborator delegation, and past-event participant lookup router."""
from typing import Literal
from uuid import UUID

from django.core.cache import cache
from django.db.models import Count, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.text import slugify
from ninja import File, Form, Router, UploadedFile
from ninja.errors import HttpError

from config.auth import PassiffyJWTAuth
from config.permissions import (
    build_user_permission_context,
    can_approve_event,
    can_create_event_for_community,
    get_eligible_communities_for_event_creation,
    has_event_permission,
    has_permission,
    require_event_permission,
)
from config.upload_policy import GENERAL_IMAGE_MAX_BYTES
from core.models import (
    Community,
    CommunityKind,
    Event,
    EventCollaborator,
    EventStatus,
    Profile,
    Registration,
    RegistrationStatus,
    ScopeType,
    UserRole,
)
from core.schemas import (
    CollaboratorInviteIn,
    CollaboratorOut,
    CommunityOut,
    EventApprovalIn,
    EventCreateIn,
    EventDetailOut,
    EventSummaryOut,
    EventUpdateIn,
    MessageOut,
    PastParticipantOut,
    UploadResultOut,
)
from core.services.audit import log_activity
from core.services.cache import (
    PUBLIC_EVENTS_CACHE_CONTROL,
    PUBLIC_EVENTS_NAMESPACE,
    PUBLIC_EVENTS_TTL,
    invalidate_public_events_cache,
    make_catalog_key,
)
from core.services.events import (
    COUNTED_REGISTRATION_STATUSES,
    compute_timeline_bucket,
    generate_unique_slug,
    resolve_default_approver,
    serialize_event_detail,
    serialize_event_summary,
)
from core.services.media_validation import read_uploaded_file_bytes, validate_image_url
from core.services.security import sanitize_rich_html, validate_safe_url
from core.services.notifications import (
    notify_event_approved,
    notify_event_pending_approval,
    notify_event_rejected,
)
from core.services.storage import upload_media_file

router = Router(tags=["Events"])

_PUBLIC_STATUSES = (EventStatus.PUBLISHED, EventStatus.COMPLETED)
_VERIFIED_PARTICIPANT_STATUSES = (
    RegistrationStatus.REGISTERED,
    RegistrationStatus.PARTIAL,
    RegistrationStatus.ATTENDED,
)


def _sanitize_social_links(raw: dict | None) -> dict[str, str]:
    cleaned: dict[str, str] = {}
    for k, v in (raw or {}).items():
        key = str(k or "").strip()[:64]
        val = str(v or "").strip()
        if not key or not val:
            continue
        if "://" in val or val.lower().startswith(("javascript:", "data:", "vbscript:")):
            safe = validate_safe_url(val, field_label=f"Social link ({key})")
            if safe:
                cleaned[key] = safe
        else:
            cleaned[key] = val[:500]
    return cleaned


def _sanitize_media_links(raw: list | None) -> list[dict]:
    cleaned: list[dict] = []
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url:
            continue
        safe = validate_safe_url(url, field_label="Media link URL")
        if safe:
            cleaned.append(
                {
                    "label": str(item.get("label") or "").strip()[:160],
                    "url": safe,
                    "type": str(item.get("type") or "link").strip()[:64],
                }
            )
    return cleaned


def _try_optional_jwt(request) -> Profile | None:
    """Resolve authenticated user if a valid Bearer token is present, without blocking public reads."""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    authenticator = PassiffyJWTAuth()
    try:
        user = authenticator(request)
        if user and getattr(user, "is_authenticated", False):
            return user
    except Exception:
        return None
    return None


def _base_event_queryset():
    return (
        Event.objects.select_related("community", "created_by", "approver", "approved_by")
        .prefetch_related("links")
        .annotate(
            confirmed_count=Count(
                "registrations",
                filter=Q(registrations__status__in=COUNTED_REGISTRATION_STATUSES),
            )
        )
    )


def _serialize_collaborator(collab: EventCollaborator) -> CollaboratorOut:
    return CollaboratorOut(
        id=collab.id,
        event_id=collab.event_id,
        email=collab.email,
        user_id=collab.user_id,
        user_name=collab.user.full_name if collab.user_id else None,
        event_role=collab.event_role,
        is_pending=collab.user_id is None,
        added_by_id=collab.added_by_id,
        created_at=collab.created_at,
    )


# ---------------------------------------------------------------------------
# Public SSR-friendly Discovery Endpoints
# ---------------------------------------------------------------------------


@router.get("/", response=list[EventSummaryOut])
def list_public_events(
    request,
    response: HttpResponse,
    timeline: Literal["all", "ongoing", "upcoming", "past"] = "all",
    community: str | None = None,
    free_only: bool = False,
    search: str | None = None,
    limit: int = 200,
    offset: int = 0,
):
    """Public discovery list of published and completed events."""
    safe_limit = max(1, min(200, limit))
    safe_offset = max(0, offset)
    norm_search = (search or "").strip().lower()
    use_cache = not norm_search and safe_offset == 0 and safe_limit == 200
    cache_key = (
        make_catalog_key(
            PUBLIC_EVENTS_NAMESPACE,
            timeline=timeline,
            community=(community or "").strip().lower(),
            free_only=free_only,
        )
        if use_cache
        else None
    )
    if cache_key:
        cached = cache.get(cache_key)
        if cached is not None:
            response["Cache-Control"] = PUBLIC_EVENTS_CACHE_CONTROL
            return cached

    now = timezone.now()
    qs = _base_event_queryset().filter(status__in=_PUBLIC_STATUSES)

    if community:
        comm_val = community.strip()
        try:
            comm_uuid = UUID(comm_val)
            qs = qs.filter(community_id=comm_uuid)
        except ValueError:
            qs = qs.filter(community__slug__iexact=comm_val)

    if free_only:
        qs = qs.filter(is_paid=False)

    if norm_search:
        term = search.strip()
        qs = qs.filter(
            Q(title__icontains=term)
            | Q(venue__icontains=term)
            | Q(community__name__icontains=term)
            | Q(slug__icontains=term)
        )

    events = list(qs.order_by("start_at" if timeline == "upcoming" else "-start_at"))
    summaries = [serialize_event_summary(ev, now=now) for ev in events]

    if timeline != "all":
        summaries = [item for item in summaries if item.timeline_bucket == timeline]

    result = [item.model_dump() for item in summaries[safe_offset : safe_offset + safe_limit]]
    if cache_key:
        cache.set(cache_key, result, timeout=PUBLIC_EVENTS_TTL)
        response["Cache-Control"] = PUBLIC_EVENTS_CACHE_CONTROL
    return result


@router.get("/managed", response=list[EventSummaryOut], auth=PassiffyJWTAuth())
def list_managed_events(
    request,
    status: str | None = None,
    approvable_only: bool = False,
    limit: int = 200,
    offset: int = 0,
):
    """Return events the authenticated user owns, approves, oversees by community, or collaborates on."""
    user: Profile = request.auth
    now = timezone.now()
    safe_limit = max(1, min(300, limit))
    safe_offset = max(0, offset)
    ctx = build_user_permission_context(user)
    qs = _base_event_queryset()

    if status:
        qs = qs.filter(status=status)

    if ctx.is_admin or ctx.has_global_approval:
        return [
            serialize_event_summary(ev, now=now, can_approve=True, include_creator=True)
            for ev in qs.order_by("-updated_at")[safe_offset : safe_offset + safe_limit]
        ]

    approvable_comm_ids = ctx.approvable_comm_ids
    if approvable_only:
        approval_filter = Q(approver_id=user.id)
        if approvable_comm_ids:
            approval_filter |= Q(community_id__in=approvable_comm_ids)
        qs = qs.filter(approval_filter).distinct()
        return [
            serialize_event_summary(ev, now=now, can_approve=True, include_creator=True)
            for ev in qs.order_by("-updated_at")[safe_offset : safe_offset + safe_limit]
        ]

    if ctx.has_global_view_manage:
        return [
            serialize_event_summary(
                ev,
                now=now,
                can_approve=(
                    ev.approver_id == user.id
                    or ev.approved_by_id == user.id
                    or ev.community_id in approvable_comm_ids
                ),
                include_creator=True,
            )
            for ev in qs.order_by("-updated_at")[safe_offset : safe_offset + safe_limit]
        ]

    collab_event_ids = set(
        EventCollaborator.objects.filter(user_id=user.id).values_list("event_id", flat=True)
    )
    all_comm_ids = (
        ctx.scoped_manage_community_ids
        | ctx.coordinated_dept_ids
        | ctx.coordinated_club_ids
        | ctx.club_lead_comm_ids
        | approvable_comm_ids
    )

    manage_filter = (
        Q(created_by_id=user.id)
        | Q(approver_id=user.id)
        | Q(approved_by_id=user.id)
        | Q(id__in=collab_event_ids)
        | Q(community_id__in=all_comm_ids)
    )
    if ctx.is_teacher:
        manage_filter |= Q(status__in=_PUBLIC_STATUSES)

    qs = qs.filter(manage_filter).distinct()

    return [
        serialize_event_summary(
            ev,
            now=now,
            can_approve=(
                ev.approver_id == user.id
                or ev.approved_by_id == user.id
                or ev.community_id in approvable_comm_ids
            ),
            include_creator=True,
        )
        for ev in qs.order_by("-updated_at")[safe_offset : safe_offset + safe_limit]
    ]


@router.get("/eligible-communities", response=list[CommunityOut], auth=PassiffyJWTAuth())
def list_eligible_communities(request):
    """Return active communities for which the authenticated user can create an event draft."""
    user: Profile = request.auth
    communities = get_eligible_communities_for_event_creation(user)
    return [
        CommunityOut(
            id=c.id,
            name=c.name,
            slug=c.slug,
            kind=c.kind,
            description=c.description,
            logo_url=c.logo_url,
            is_active=c.is_active,
            coordinator_id=c.coordinator_id,
            coordinator_name=c.coordinator.full_name if c.coordinator_id else None,
            lead_user_ids=c.get_lead_user_ids(),
            created_at=c.created_at,
            updated_at=c.updated_at,
        )
        for c in communities
    ]


@router.get("/by-slug/{slug}", response={200: EventDetailOut, 404: MessageOut})
def get_event_by_slug(request, slug: str):
    """Public SSR lookup for /event/[slug]; authorized managers can also inspect drafts."""
    event = _base_event_queryset().filter(slug=slug.strip().lower()).first()
    if event is None:
        return 404, {"detail": "Event not found."}

    user = _try_optional_jwt(request)
    if event.status not in _PUBLIC_STATUSES:
        can_preview = bool(
            user
            and (
                has_event_permission(user, event, "event.edit")
                or has_event_permission(user, event, "event.view_manage")
                or has_event_permission(user, event, "event.approve_community")
                or has_event_permission(user, event, "attendance.scan")
                or has_event_permission(user, event, "payment.verify")
                or has_event_permission(user, event, "registration.approve")
            )
        )
        if not can_preview:
            return 404, {"detail": "Event not found."}

    return 200, serialize_event_detail(event, user=user)


# ---------------------------------------------------------------------------
# Event Creation, Editing, Approval Routing & Deletion
# ---------------------------------------------------------------------------


@router.post("/", response={201: EventDetailOut, 400: MessageOut, 403: MessageOut}, auth=PassiffyJWTAuth())
def create_event(request, payload: EventCreateIn):
    """Create a draft event, publish directly (if permitted), or route for approval."""
    user: Profile = request.auth
    community = Community.objects.filter(id=payload.community_id, is_active=True).first()
    if community is None:
        return 400, {"detail": "Selected community does not exist or is archived."}

    if not can_create_event_for_community(user, community):
        return 403, {
            "detail": "You do not have permission to create events for this community or department."
        }

    slug = generate_unique_slug(payload.slug or payload.title)
    approver = resolve_default_approver(community)

    if payload.publish:
        if has_permission(user, "event.publish_direct", community_id=community.id):
            initial_status = EventStatus.PUBLISHED
        else:
            initial_status = EventStatus.PENDING_APPROVAL
    else:
        initial_status = EventStatus.DRAFT

    approved_by_user = user if initial_status == EventStatus.PUBLISHED else None
    if initial_status == EventStatus.PUBLISHED:
        approver = user

    logo_url, _ = validate_image_url(
        payload.logo_url,
        field_label="Event logo URL",
        allow_data_uri=False,
    )
    banner_url, _ = validate_image_url(
        payload.banner_url,
        field_label="Event banner URL",
        allow_data_uri=False,
    )
    safe_meeting_url = validate_safe_url(payload.meeting_url, field_label="Meeting URL")
    safe_html = sanitize_rich_html(payload.description_rich_html)
    safe_social = _sanitize_social_links(payload.social_links_json)
    safe_media = _sanitize_media_links(payload.media_links_json)

    event = Event.objects.create(
        slug=slug,
        title=payload.title.strip(),
        description_rich_html=safe_html,
        logo_url=logo_url,
        banner_url=banner_url,
        event_mode=payload.event_mode,
        venue=payload.venue.strip(),
        venue_details=payload.venue_details.strip(),
        meeting_url=safe_meeting_url,
        start_at=payload.start_at,
        end_at=payload.end_at,
        timezone=payload.timezone or "Asia/Kolkata",
        reg_open_at=payload.reg_open_at,
        reg_close_at=payload.reg_close_at,
        is_registration_closed=payload.is_registration_closed,
        community=community,
        status=initial_status,
        approver=approver,
        approved_by=approved_by_user,
        enable_waitlist=payload.enable_waitlist,
        is_paid=payload.is_paid,
        has_multiple_tickets=payload.has_multiple_tickets if payload.is_paid else False,
        registration_fee=max(0, payload.registration_fee) if payload.is_paid else 0,
        attendance_mode=payload.attendance_mode,
        max_seats=payload.max_seats,
        created_by=user,
    )
    event.sync_social_links(safe_social)
    event.sync_media_links(safe_media)
    event = _base_event_queryset().get(id=event.id)
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="event.create",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={"status": event.status, "community": community.name, "slug": event.slug},
    )
    if initial_status == EventStatus.PENDING_APPROVAL:
        notify_event_pending_approval(event, user)
    return 201, serialize_event_detail(event, user=user)


@router.patch("/{event_id}", response={200: EventDetailOut, 400: MessageOut, 403: MessageOut, 409: MessageOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def update_event(request, event_id: UUID, payload: EventUpdateIn):
    """Update Event Editor fields (strictly scoped to event_id)."""
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    data = payload.model_dump(exclude_unset=True)

    if "slug" in data and data["slug"] is not None:
        cleaned_slug = slugify(data["slug"])[:155]
        if not cleaned_slug:
            return 400, {"detail": "Slug cannot be empty."}
        if Event.objects.filter(slug=cleaned_slug).exclude(id=event.id).exists():
            return 409, {"detail": "Another event already uses this URL slug."}
        event.slug = cleaned_slug

    if "community_id" in data and data["community_id"] is not None:
        new_comm = Community.objects.filter(id=data["community_id"]).first()
        if new_comm is None:
            return 400, {"detail": "Community not found."}
        if new_comm.id != event.community_id:
            if not new_comm.is_active:
                return 400, {"detail": "Selected community is archived."}
            if not can_create_event_for_community(user, new_comm):
                return 403, {
                    "detail": "You do not have permission to move this event to the selected community or department."
                }
            if event.status in (EventStatus.DRAFT, EventStatus.REJECTED):
                event.approver = resolve_default_approver(new_comm)
        event.community = new_comm

    simple_fields = (
        "title",
        "description_rich_html",
        "logo_url",
        "banner_url",
        "event_mode",
        "venue",
        "venue_details",
        "meeting_url",
        "start_at",
        "end_at",
        "timezone",
        "reg_open_at",
        "reg_close_at",
        "is_registration_closed",
        "enable_waitlist",
        "is_paid",
        "has_multiple_tickets",
        "registration_fee",
        "attendance_mode",
        "max_seats",
    )
    for field in simple_fields:
        if field in data:
            val = data[field]
            if field == "description_rich_html":
                val = sanitize_rich_html(val)
            elif field == "logo_url":
                val, _ = validate_image_url(
                    val,
                    field_label="Event logo URL",
                    allow_data_uri=False,
                )
            elif field == "banner_url":
                val, _ = validate_image_url(
                    val,
                    field_label="Event banner URL",
                    allow_data_uri=False,
                )
            elif field == "meeting_url":
                val = validate_safe_url(val, field_label="Meeting URL") if val else None
            elif field == "registration_fee" and val is not None and val < 0:
                return 400, {"detail": "Registration fee cannot be negative."}
            setattr(event, field, val)

    if event.end_at <= event.start_at:
        return 400, {"detail": "End time must be after start time."}

    if event.reg_open_at and event.reg_close_at and event.reg_close_at < event.reg_open_at:
        return 400, {"detail": "Registration close time must be after open time."}

    if not event.is_paid:
        event.has_multiple_tickets = False
        event.registration_fee = 0

    event.save()
    if "social_links_json" in data:
        event.sync_social_links(_sanitize_social_links(data["social_links_json"]))
    if "media_links_json" in data:
        event.sync_media_links(_sanitize_media_links(data["media_links_json"]))
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="event.edit",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={"fields": sorted(data.keys()), "slug": event.slug, "status": event.status},
    )
    event = _base_event_queryset().get(id=event.id)
    return 200, serialize_event_detail(event, user=user)


@router.post("/{event_id}/media/upload", response=UploadResultOut, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def upload_event_media(
    request,
    event_id: UUID,
    kind: Literal["banner", "logo"] = Form("banner"),
    file: UploadedFile = File(...),
):
    """Validate and upload an event banner or logo image."""
    event = get_object_or_404(Event, id=event_id)
    raw_bytes = read_uploaded_file_bytes(
        file,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Event image",
    )
    url, backend = upload_media_file(
        file_bytes=raw_bytes,
        filename=file.name,
        content_type=file.content_type or "",
        folder=f"events/{event.id}/{kind}",
        private=False,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Event image",
        request=request,
    )
    return UploadResultOut(url=url, storage_backend=backend)


@router.post("/{event_id}/status", response={200: EventDetailOut, 400: MessageOut, 403: MessageOut}, auth=PassiffyJWTAuth())
def update_event_status(request, event_id: UUID, payload: EventApprovalIn):
    """Transition event status with strict RBAC checks."""
    user: Profile = request.auth
    event = get_object_or_404(
        Event.objects.select_related("community", "created_by", "approver"),
        id=event_id,
    )
    previous_status = event.status
    action = payload.action
    notes = (payload.approval_notes or "").strip()
    audit_action = f"event.{action}"

    can_edit = has_event_permission(user, event, "event.edit")
    can_approve = can_approve_event(user, event)
    can_direct_publish = has_event_permission(user, event, "event.publish_direct")
    is_owner = event.created_by_id == user.id

    if action == "submit":
        if not can_edit:
            return 403, {"detail": "You do not have permission to submit this event."}
        if event.status not in (EventStatus.DRAFT, EventStatus.REJECTED):
            return 400, {"detail": f"Cannot submit an event currently in '{event.status}' status."}
        event.status = EventStatus.PENDING_APPROVAL
        if not event.approver_id:
            event.approver = resolve_default_approver(event.community)
        event.approval_notes = notes

    elif action == "publish":
        if not can_direct_publish:
            return 403, {
                "detail": "You do not have permission to publish directly. Submit this event for approval instead."
            }
        if event.status not in (
            EventStatus.DRAFT,
            EventStatus.REJECTED,
            EventStatus.PENDING_APPROVAL,
        ):
            return 400, {"detail": f"Cannot publish an event currently in '{event.status}' status."}
        event.status = EventStatus.PUBLISHED
        event.approved_by = user
        event.approver = user
        event.approval_notes = notes or event.approval_notes
        audit_action = "event.publish"

    elif action == "approve":
        if not can_approve:
            return 403, {"detail": "Missing permission to approve this event."}
        if event.status not in (EventStatus.PENDING_APPROVAL, EventStatus.DRAFT, EventStatus.REJECTED):
            return 400, {"detail": f"Cannot approve an event currently in '{event.status}' status."}
        event.status = EventStatus.PUBLISHED
        event.approver = user
        event.approved_by = user
        event.approval_notes = notes

    elif action == "reject":
        if not can_approve:
            return 403, {"detail": "Missing permission to reject this event."}
        if event.status not in (EventStatus.PENDING_APPROVAL, EventStatus.DRAFT):
            return 400, {"detail": f"Cannot reject an event currently in '{event.status}' status."}
        event.status = EventStatus.REJECTED
        event.approver = user
        event.approved_by = None
        event.approval_notes = notes

    elif action == "complete":
        if not can_edit:
            return 403, {"detail": "You do not have permission to mark this event completed."}
        if event.status != EventStatus.PUBLISHED:
            return 400, {"detail": f"Cannot mark an event completed from '{event.status}' status."}
        event.status = EventStatus.COMPLETED
        if notes:
            event.approval_notes = notes

    elif action == "unpublish":
        if event.status in (EventStatus.PUBLISHED, EventStatus.COMPLETED):
            if not (can_edit and (can_approve or has_event_permission(user, event, "event.delete"))):
                return 403, {"detail": "You do not have permission to unpublish this event."}
        else:
            return 400, {"detail": f"Cannot unpublish an event currently in '{event.status}' status."}
        event.status = EventStatus.DRAFT
        if notes:
            event.approval_notes = notes
        audit_action = "event.unpublish"

    elif action == "withdraw":
        if not (is_owner or can_edit or can_approve):
            return 403, {"detail": "You do not have permission to withdraw this event submission."}
        if event.status != EventStatus.PENDING_APPROVAL:
            return 400, {"detail": f"Cannot withdraw an event currently in '{event.status}' status."}
        event.status = EventStatus.DRAFT
        if notes:
            event.approval_notes = notes
        audit_action = "event.withdraw"

    elif action == "reopen":
        if not (can_edit and (can_direct_publish or can_approve)):
            return 403, {"detail": "You do not have permission to reopen this event."}
        if event.status != EventStatus.COMPLETED:
            return 400, {"detail": f"Cannot reopen an event currently in '{event.status}' status."}
        event.status = EventStatus.PUBLISHED
        if not event.approved_by_id:
            event.approved_by = user
        if not event.approver_id:
            event.approver = user
        if notes:
            event.approval_notes = notes
        audit_action = "event.reopen"

    event.save()
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action=audit_action,
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={
            "previous_status": previous_status,
            "status": event.status,
            "notes": notes,
            "slug": event.slug,
        },
    )
    if action == "approve" or (
        action == "publish"
        and audit_action == "event.publish"
        and previous_status == EventStatus.PENDING_APPROVAL
        and event.created_by_id != user.id
    ):
        notify_event_approved(event, notes=notes)
    elif action == "reject":
        notify_event_rejected(event, notes=notes)
    elif (
        event.status == EventStatus.PENDING_APPROVAL
        and previous_status != EventStatus.PENDING_APPROVAL
    ):
        notify_event_pending_approval(event, user)
    event = _base_event_queryset().get(id=event.id)
    return 200, serialize_event_detail(event, user=user)


@router.delete("/{event_id}", response={200: MessageOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.delete", event_kwarg="event_id")
def delete_event(request, event_id: UUID):
    """Permanently delete an event (editors are explicitly blocked by permissions.py)."""
    actor: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    meta = {"slug": event.slug, "community": event.community.name, "status": event.status}
    title = event.title
    eid = event.id
    event.delete()
    invalidate_public_events_cache()
    log_activity(
        actor=actor,
        action="event.delete",
        target_type="event",
        target_id=eid,
        target_label=title,
        metadata=meta,
    )
    return 200, {"detail": "Event deleted."}


# ---------------------------------------------------------------------------
# Event Team Delegation & Collaborators (Strictly scoped by event_id)
# ---------------------------------------------------------------------------


@router.get("/{event_id}/collaborators", response=list[CollaboratorOut], auth=PassiffyJWTAuth())
def list_collaborators(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(Event, id=event_id)
    if not (
        has_event_permission(user, event, "event.manage_collaborators")
        or has_event_permission(user, event, "event.edit")
        or has_event_permission(user, event, "event.view_manage")
    ):
        raise HttpError(403, "Missing permission to view collaborators for this event.")
    collabs = (
        EventCollaborator.objects.filter(event_id=event.id)
        .select_related("user")
        .order_by("-created_at")
    )
    return [_serialize_collaborator(c) for c in collabs]


@router.post("/{event_id}/collaborators", response={201: CollaboratorOut, 200: CollaboratorOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.manage_collaborators", event_kwarg="event_id")
def invite_collaborator(request, event_id: UUID, payload: CollaboratorInviteIn):
    """Invite a student/faculty member by email strictly for this event_id.

    If the user already exists, links immediately; otherwise stores user=None
    until they sign up with the matching email.
    """
    user: Profile = request.auth
    event = get_object_or_404(Event, id=event_id)
    matched_user = Profile.objects.filter(email__iexact=payload.email).first()

    collab, created = EventCollaborator.objects.update_or_create(
        event=event,
        email=payload.email,
        defaults={
            "event_role": payload.event_role,
            "user": matched_user,
            "added_by": user,
        },
    )
    log_activity(
        actor=user,
        action="collaborator.invite",
        target_type="collaborator",
        target_id=collab.id,
        target_label=f"{collab.email} ({collab.event_role})",
        metadata={"event_id": str(event.id), "event_title": event.title, "event_role": collab.event_role},
    )
    return (201 if created else 200), _serialize_collaborator(collab)


@router.delete("/{event_id}/collaborators/{collaborator_id}", response={200: MessageOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.manage_collaborators", event_kwarg="event_id")
def remove_collaborator(request, event_id: UUID, collaborator_id: UUID):
    """Remove a collaborator strictly matching BOTH event_id and collaborator_id."""
    actor: Profile = request.auth
    collab = get_object_or_404(EventCollaborator, id=collaborator_id, event_id=event_id)
    collab_email = collab.email
    collab_role = collab.event_role
    cid = collab.id
    collab.delete()
    log_activity(
        actor=actor,
        action="collaborator.remove",
        target_type="collaborator",
        target_id=cid,
        target_label=f"{collab_email} ({collab_role})",
        metadata={"event_id": str(event_id), "event_role": collab_role},
    )
    return 200, {"detail": "Collaborator removed."}


# ---------------------------------------------------------------------------
# Teacher / Faculty Read-Only Past-Event Participant Lookup
# ---------------------------------------------------------------------------


@router.get("/{event_id}/participants", response=list[PastParticipantOut], auth=PassiffyJWTAuth())
def list_event_participants(
    request,
    event_id: UUID,
    search: str | None = None,
    program_level: Literal["UG", "PG"] | None = None,
    department: str | None = None,
    year_of_study: int | None = None,
    status: str | None = None,
    ticket_id: UUID | None = None,
    verified_only: bool = False,
    limit: int = 500,
    offset: int = 0,
):
    """Read-only participant lookup.

    - Teachers / Coordinators / HODs / Principal / Admin with `attendance.view_all_past`
      can inspect verified participant lists for ALL past events.
    - Event organizers / scanners / report creators can also access their own event's list.
    """
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    safe_limit = max(1, min(1000, limit))
    safe_offset = max(0, offset)
    is_past = compute_timeline_bucket(event) == "past"

    can_faculty_read_past = is_past and has_permission(user, "attendance.view_all_past")
    can_full_manage_read = (
        has_event_permission(user, event, "attendance.scan")
        or has_event_permission(user, event, "report.create")
        or has_event_permission(user, event, "registration.approve")
        or has_event_permission(user, event, "event.approve_community")
    )
    can_view_manage_read = has_event_permission(user, event, "event.view_manage")
    if not (can_faculty_read_past or can_full_manage_read or can_view_manage_read):
        raise HttpError(403, "You do not have permission to view participants for this event.")

    qs = Registration.objects.filter(event_id=event.id).select_related(
        "student", "student__department", "ticket"
    )
    if verified_only or (can_faculty_read_past and not can_full_manage_read):
        qs = qs.filter(status__in=_VERIFIED_PARTICIPANT_STATUSES)

    if program_level:
        qs = qs.filter(student__program_level=program_level)
    if department:
        qs = qs.filter(
            Q(student__department__name__iexact=department.strip())
            | Q(student__department__slug__iexact=department.strip())
        )
    if year_of_study:
        qs = qs.filter(student__year_of_study=year_of_study)
    if status:
        qs = qs.filter(status=status.strip().lower())
    if ticket_id:
        qs = qs.filter(ticket_id=ticket_id)
    if search:
        term = search.strip()
        qs = qs.filter(
            Q(student__full_name__icontains=term)
            | Q(student__email__icontains=term)
            | Q(student__phone__icontains=term)
            | Q(student__roll_number__icontains=term)
        )

    return [
        PastParticipantOut(
            registration_id=reg.id,
            student_id=reg.student_id,
            full_name=reg.student.full_name,
            email=reg.student.email,
            phone=reg.student.phone,
            program_level=reg.student.program_level,
            department_name=reg.student.department_name or (reg.student.department.name if reg.student.department_id else ""),
            year_of_study=reg.student.year_of_study,
            roll_number=reg.student.roll_number,
            ticket_name=reg.ticket.name if reg.ticket_id else None,
            status=reg.status,
            morning_scanned_at=reg.morning_scanned_at,
            afternoon_scanned_at=reg.afternoon_scanned_at,
            certificate_sent_at=reg.certificate_sent_at,
        )
        for reg in qs.order_by("student__full_name")[safe_offset : safe_offset + safe_limit]
    ]
