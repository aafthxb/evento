"""Service helpers for event timelines, slug generation, approval routing, and serialization."""
from datetime import datetime
from zoneinfo import ZoneInfo

from django.db.models import Count, Q
from django.utils import timezone
from django.utils.text import slugify

from config.permissions import can_approve_event, has_event_permission
from core.models import (
    Community,
    Event,
    EventStatus,
    EventTicket,
    Profile,
    RegistrationStatus,
    ScopeType,
    UserRole,
)
from core.schemas import (
    EventCreatorSummaryOut,
    EventDetailOut,
    EventSummaryOut,
    EventTicketPublicOut,
)

DEFAULT_LOCAL_TZ = ZoneInfo("Asia/Kolkata")

COUNTED_REGISTRATION_STATUSES = (
    RegistrationStatus.REGISTERED,
    RegistrationStatus.PARTIAL,
    RegistrationStatus.ATTENDED,
)


def compute_timeline_bucket(event: Event, now: datetime | None = None) -> str:
    """Classify an event into 'past', 'ongoing', or 'upcoming'."""
    current = now or timezone.now()
    if event.status == EventStatus.COMPLETED or event.end_at < current:
        return "past"
    if event.start_at <= current <= event.end_at:
        return "ongoing"
    try:
        tz = ZoneInfo(event.timezone or "Asia/Kolkata")
    except Exception:
        tz = DEFAULT_LOCAL_TZ
    if event.start_at.astimezone(tz).date() == current.astimezone(tz).date() and event.end_at >= current:
        return "ongoing"
    return "upcoming"


def resolve_default_approver(community: Community) -> Profile | None:
    """Resolve the default HOD or Community Coordinator for a community."""
    if community.coordinator_id:
        return community.coordinator
    assignment = (
        UserRole.objects.filter(
            scope_type=ScopeType.COMMUNITY,
            scope_id=community.id,
            role__slug__in=["hod", "community_coordinator"],
        )
        .select_related("user")
        .first()
    )
    return assignment.user if assignment else None


def generate_unique_slug(raw: str, exclude_event_id=None) -> str:
    """Return a clean, unique event slug."""
    base = slugify(raw)[:140] or "event"
    candidate = base
    counter = 2
    qs = Event.objects.all()
    if exclude_event_id is not None:
        qs = qs.exclude(id=exclude_event_id)
    while qs.filter(slug=candidate).exists():
        suffix = f"-{counter}"
        candidate = f"{base[: 155 - len(suffix)]}{suffix}"
        counter += 1
    return candidate


def count_confirmed_registrations(event: Event) -> int:
    if hasattr(event, "confirmed_count") and event.confirmed_count is not None:
        return int(event.confirmed_count)
    return event.registrations.filter(status__in=COUNTED_REGISTRATION_STATUSES).count()


def _serialize_creator(event: Event) -> EventCreatorSummaryOut | None:
    if not event.created_by_id:
        return None
    creator = event.created_by
    if creator is None:
        return None
    return EventCreatorSummaryOut(
        id=creator.id,
        full_name=creator.full_name,
        email=creator.email,
        role=creator.base_role,
    )


def _resolve_submitted_at(event: Event) -> datetime | None:
    if event.status == EventStatus.PENDING_APPROVAL:
        return event.updated_at or event.created_at
    return None


def serialize_event_summary(
    event: Event,
    now: datetime | None = None,
    can_approve: bool = False,
    include_creator: bool = False,
) -> EventSummaryOut:
    return EventSummaryOut(
        id=event.id,
        slug=event.slug,
        title=event.title,
        logo_url=event.logo_url,
        banner_url=event.banner_url,
        event_mode=event.event_mode,
        venue=event.venue,
        venue_details=event.venue_details,
        start_at=event.start_at,
        end_at=event.end_at,
        timezone=event.timezone,
        reg_open_at=event.reg_open_at,
        reg_close_at=event.reg_close_at,
        is_registration_closed=event.is_registration_closed,
        community_id=event.community_id,
        community_name=event.community.name,
        community_slug=event.community.slug,
        community_kind=event.community.kind,
        status=event.status,
        enable_waitlist=event.enable_waitlist,
        is_paid=event.is_paid,
        has_multiple_tickets=event.has_multiple_tickets,
        registration_fee=event.registration_fee,
        max_seats=event.max_seats,
        registered_count=count_confirmed_registrations(event),
        timeline_bucket=compute_timeline_bucket(event, now=now),
        can_approve=can_approve,
        created_by=_serialize_creator(event) if include_creator else None,
        created_at=event.created_at,
        updated_at=event.updated_at,
        submitted_at=_resolve_submitted_at(event),
    )


_ACTIVE_TICKET_STATUSES = (
    RegistrationStatus.WAITLISTED,
    RegistrationStatus.PAYMENT_PENDING,
    RegistrationStatus.REGISTERED,
    RegistrationStatus.PARTIAL,
    RegistrationStatus.ATTENDED,
)


def serialize_event_tickets(event: Event, include_inactive: bool = False) -> list[EventTicketPublicOut]:
    qs = EventTicket.objects.filter(event_id=event.id).annotate(
        taken_count=Count(
            "registrations",
            filter=Q(registrations__status__in=_ACTIVE_TICKET_STATUSES),
        )
    )
    if not include_inactive:
        qs = qs.filter(is_active=True)
    out: list[EventTicketPublicOut] = []
    for ticket in qs:
        taken = int(getattr(ticket, "taken_count", 0) or 0)
        remaining = max(0, ticket.capacity - taken) if ticket.capacity is not None else None
        out.append(
            EventTicketPublicOut(
                id=ticket.id,
                event_id=ticket.event_id,
                name=ticket.name,
                description=ticket.description,
                price=ticket.price,
                capacity=ticket.capacity,
                is_paid=ticket.is_paid,
                team_size=ticket.team_size,
                is_active=ticket.is_active,
                registered_count=taken,
                seats_remaining=remaining,
            )
        )
    return out


def serialize_event_detail(
    event: Event,
    user: Profile | None = None,
    now: datetime | None = None,
) -> EventDetailOut:
    is_authed = bool(user and getattr(user, "is_authenticated", False))
    can_edit = has_event_permission(user, event, "event.edit") if is_authed else False
    can_delete = has_event_permission(user, event, "event.delete") if is_authed else False
    can_approve = can_approve_event(user, event) if is_authed else False
    can_publish_direct = (
        has_event_permission(user, event, "event.publish_direct") if is_authed else False
    )
    can_manage_collaborators = (
        has_event_permission(user, event, "event.manage_collaborators") if is_authed else False
    )
    can_view_manage = (
        has_event_permission(user, event, "event.view_manage") if is_authed else False
    )
    can_scan = has_event_permission(user, event, "attendance.scan") if is_authed else False
    can_verify = (
        (
            has_event_permission(user, event, "payment.verify")
            or has_event_permission(user, event, "registration.approve")
        )
        if is_authed
        else False
    )
    include_creator_details = is_authed and (
        event.created_by_id == user.id
        or can_approve
        or can_edit
        or can_view_manage
        or can_manage_collaborators
        or can_scan
        or can_verify
    )
    return EventDetailOut(
        id=event.id,
        slug=event.slug,
        title=event.title,
        description_rich_html=event.description_rich_html,
        logo_url=event.logo_url,
        banner_url=event.banner_url,
        event_mode=event.event_mode,
        venue=event.venue,
        venue_details=event.venue_details,
        meeting_url=event.meeting_url,
        start_at=event.start_at,
        end_at=event.end_at,
        timezone=event.timezone,
        reg_open_at=event.reg_open_at,
        reg_close_at=event.reg_close_at,
        is_registration_closed=event.is_registration_closed,
        social_links_json=event.social_links_json or {},
        community_id=event.community_id,
        status=event.status,
        approver_id=event.approver_id,
        approved_by_id=event.approved_by_id,
        approval_notes=event.approval_notes,
        enable_waitlist=event.enable_waitlist,
        is_paid=event.is_paid,
        has_multiple_tickets=event.has_multiple_tickets,
        registration_fee=event.registration_fee,
        attendance_mode=event.attendance_mode,
        media_links_json=event.media_links_json or [],
        ticket_template_url=event.ticket_template_url,
        ticket_config_json=event.ticket_config_json or {},
        cert_template_url=event.cert_template_url,
        cert_config_json=event.cert_config_json or {},
        max_seats=event.max_seats,
        created_by_id=event.created_by_id,
        created_at=event.created_at,
        updated_at=event.updated_at,
        community_name=event.community.name,
        community_slug=event.community.slug,
        community_kind=event.community.kind,
        created_by_name=event.created_by.full_name if event.created_by_id else "",
        created_by=_serialize_creator(event) if include_creator_details else None,
        approver_name=event.approver.full_name if event.approver_id else None,
        approved_by_name=event.approved_by.full_name if event.approved_by_id else None,
        registered_count=count_confirmed_registrations(event),
        timeline_bucket=compute_timeline_bucket(event, now=now),
        can_edit=can_edit,
        can_delete=can_delete,
        can_approve=can_approve,
        can_publish_direct=can_publish_direct,
        can_manage_collaborators=can_manage_collaborators,
        can_view_manage=can_view_manage,
        can_customize_templates=(
            (
                has_event_permission(user, event, "ticket.customize")
                or has_event_permission(user, event, "certificate.manage")
                or can_edit
            )
            if is_authed
            else False
        ),
        can_scan=can_scan,
        can_verify=can_verify,
        can_manage_certificates=(
            has_event_permission(user, event, "certificate.manage") if is_authed else False
        ),
        can_generate_od=(
            has_event_permission(user, event, "od_letter.generate") if is_authed else False
        ),
        can_create_report=(
            has_event_permission(user, event, "report.create") if is_authed else False
        ),
        submitted_at=_resolve_submitted_at(event),
        tickets=serialize_event_tickets(event) if event.has_multiple_tickets else [],
    )
