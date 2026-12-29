"""Phase 3 router: event_tickets, Multi-UPI pool, registrations, verification queue, and template builder."""
from decimal import Decimal
import re
from typing import Literal
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Case, DecimalField, Q, Sum, Value, When, Count
from django.db.models.deletion import ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import File, Form, Router, UploadedFile
from ninja.errors import HttpError

from config.auth import PassiffyJWTAuth
from config.permissions import (
    get_event_permissions_for_user,
    has_event_permission,
    has_permission,
    require_event_permission,
)
from config.upload_policy import GENERAL_IMAGE_MAX_BYTES
from core.models import (
    AttendanceMode,
    BaseRole,
    Community,
    CommunityKind,
    Event,
    EventStatus,
    EventTicket,
    EventUpiAccount,
    Profile,
    Registration,
    RegistrationStatus,
)
from core.schemas import (
    EventTemplatesOut,
    EventTicketIn,
    EventTicketPublicOut,
    EventTicketUpdateIn,
    EventUpiAccountIn,
    EventUpiAccountOut,
    EventUpiAccountUpdateIn,
    GuestLookupOut,
    ManualGuestIn,
    MessageOut,
    PaymentQueueOut,
    PaymentSubmitIn,
    RegisterEventIn,
    StudentRegistrationOut,
    TemplateConfigUpdateIn,
    TemplatePreviewIn,
    TemplatePreviewOut,
    UploadResultOut,
    UpiSubtotalOut,
    VerifyRegistrationIn,
)
from core.services.audit import log_activity
from core.services.bootstrap import ensure_user_has_role
from core.services.cache import invalidate_public_events_cache
from core.services.events import compute_timeline_bucket, serialize_event_tickets
from core.services.media_validation import read_uploaded_file_bytes, validate_image_url
from core.services.security import enforce_rate_limit
from core.services.storage import resolve_private_media_url, upload_media_file
from core.services.ticketing import (
    CONFIRMED_STATUSES,
    build_upi_deep_link,
    compute_upi_subtotals,
    default_cert_config,
    default_ticket_config,
    issue_qr_token,
    registration_amount,
    select_next_upi_account,
    validate_utr,
)

router = Router(tags=["Ticketing & Registrations"])

_ACTIVE_SEAT_STATUSES = (
    RegistrationStatus.WAITLISTED,
    RegistrationStatus.PAYMENT_PENDING,
    RegistrationStatus.REGISTERED,
    RegistrationStatus.PARTIAL,
    RegistrationStatus.ATTENDED,
)
_BATCH_MARKER_RE = re.compile(r"\[BATCH_PARENT:([0-9a-fA-F-]+)\]")


def _strip_batch_marker(note: str | None) -> str:
    return _BATCH_MARKER_RE.sub("", note or "").strip()


def _serialize_registration(
    reg: Registration,
    *,
    include_qr: bool = True,
    include_payment_proof: bool = True,
    now=None,
    request=None,
) -> StudentRegistrationOut:
    event = reg.event
    amount = registration_amount(reg)
    deep_link = None
    if (
        reg.status == RegistrationStatus.PAYMENT_PENDING
        and reg.assigned_upi_id
        and amount > 0
    ):
        deep_link = build_upi_deep_link(
            upi_id=reg.assigned_upi.upi_id,
            label=reg.assigned_upi.label,
            amount=amount,
            note=f"{event.slug} {reg.ticket.name if reg.ticket_id else 'Pass'}",
        )

    qr_value = reg.qr_token if (include_qr and reg.status in CONFIRMED_STATUSES) else None

    return StudentRegistrationOut(
        id=reg.id,
        event_id=event.id,
        event_slug=event.slug,
        event_title=event.title,
        event_start_at=event.start_at,
        event_end_at=event.end_at,
        event_venue=event.venue or ("Online" if event.event_mode == "online" else ""),
        event_mode=event.event_mode,
        community_name=event.community.name,
        attendance_mode=event.attendance_mode,
        timeline_bucket=compute_timeline_bucket(event, now=now),
        ticket_id=reg.ticket_id,
        ticket_name=reg.ticket.name if reg.ticket_id else None,
        team_size=reg.ticket.team_size if reg.ticket_id else 1,
        amount=amount,
        student_id=reg.student_id,
        student_name=reg.student.full_name,
        student_email=reg.student.email,
        student_phone=reg.student.phone,
        student_roll_number=reg.student.roll_number,
        student_department_name=(
            reg.student.department_name
            or (reg.student.department.name if reg.student.department_id else "")
        ),
        student_program_level=reg.student.program_level,
        student_year_of_study=reg.student.year_of_study,
        student_academic_label=reg.student.academic_label,
        assigned_upi_id=reg.assigned_upi_id,
        assigned_upi_label=reg.assigned_upi.label if reg.assigned_upi_id else None,
        assigned_upi_vpa=reg.assigned_upi.upi_id if reg.assigned_upi_id else None,
        assigned_upi_today_count=reg.assigned_upi.today_count if reg.assigned_upi_id else None,
        assigned_upi_daily_limit=reg.assigned_upi.daily_limit if reg.assigned_upi_id else None,
        upi_deep_link=deep_link,
        utr_number=reg.utr_number if include_payment_proof else None,
        payment_screenshot_url=(
            resolve_private_media_url(reg.payment_screenshot_url, request=request)
            if include_payment_proof
            else None
        ),
        payment_note=_strip_batch_marker(reg.payment_note),
        qr_token=qr_value,
        ticket_template_url=event.ticket_template_url,
        ticket_config_json=event.ticket_config_json or default_ticket_config(),
        status=reg.status,
        morning_scanned_at=reg.morning_scanned_at,
        afternoon_scanned_at=reg.afternoon_scanned_at,
        certificate_sent_at=reg.certificate_sent_at,
        created_at=reg.created_at,
        updated_at=reg.updated_at,
    )


def _serialize_upi(acc: EventUpiAccount) -> EventUpiAccountOut:
    return EventUpiAccountOut(
        id=acc.id,
        event_id=acc.event_id,
        label=acc.label,
        upi_id=acc.upi_id,
        qr_image_url=acc.qr_image_url,
        daily_limit=acc.daily_limit,
        today_count=acc.today_count,
        is_active=acc.is_active,
        last_assigned_at=acc.last_assigned_at,
    )


def _try_check_event_manager(request, event: Event) -> bool:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return False
    try:
        user = PassiffyJWTAuth()(request)
        if not user:
            return False
        ev_perms = get_event_permissions_for_user(user, event)
        return bool(
            ev_perms
            & {
                "event.edit",
                "event.view_manage",
                "event.approve_community",
                "attendance.scan",
                "payment.verify",
                "registration.approve",
            }
        )
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Event Competition / Ticket Tiers (event_tickets)
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/tickets", response=list[EventTicketPublicOut])
def list_event_tickets(request, event_id: UUID, include_inactive: bool = False):
    event = get_object_or_404(Event, id=event_id)
    is_manager = _try_check_event_manager(request, event)
    if event.status not in (EventStatus.PUBLISHED, EventStatus.COMPLETED) and not is_manager:
        raise HttpError(404, "Event not found.")
    show_all = include_inactive and is_manager
    return serialize_event_tickets(event, include_inactive=show_all)


@router.post("/events/{event_id}/tickets", response={201: EventTicketPublicOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def create_event_ticket(request, event_id: UUID, payload: EventTicketIn):
    event = get_object_or_404(Event, id=event_id)
    if payload.price < 0:
        raise HttpError(400, "Ticket price cannot be negative.")
    ticket = EventTicket.objects.create(
        event=event,
        name=payload.name.strip(),
        description=payload.description.strip(),
        price=payload.price,
        capacity=payload.capacity,
        is_paid=payload.price > 0,
        team_size=max(1, payload.team_size),
        is_active=payload.is_active,
    )
    if not event.has_multiple_tickets:
        event.has_multiple_tickets = True
        event.save(update_fields=["has_multiple_tickets", "updated_at"])
    invalidate_public_events_cache()
    log_activity(
        actor=request.auth,
        action="ticket.create",
        target_type="ticket",
        target_id=ticket.id,
        target_label=f"{ticket.name} @ {event.title}",
        metadata={"event_id": str(event.id), "price": str(ticket.price), "capacity": ticket.capacity},
    )
    return 201, EventTicketPublicOut(
        id=ticket.id,
        event_id=ticket.event_id,
        name=ticket.name,
        description=ticket.description,
        price=ticket.price,
        capacity=ticket.capacity,
        is_paid=ticket.is_paid,
        team_size=ticket.team_size,
        is_active=ticket.is_active,
        registered_count=0,
        seats_remaining=ticket.capacity,
    )


@router.patch("/events/{event_id}/tickets/{ticket_id}", response=EventTicketPublicOut, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def update_event_ticket(request, event_id: UUID, ticket_id: UUID, payload: EventTicketUpdateIn):
    ticket = get_object_or_404(EventTicket, id=ticket_id, event_id=event_id)
    data = payload.model_dump(exclude_unset=True)
    for field in ("name", "description", "price", "capacity", "team_size", "is_active"):
        if field in data:
            val = data[field]
            if field in ("name", "description") and isinstance(val, str):
                val = val.strip()
            setattr(ticket, field, val)
    if Decimal(str(ticket.price or 0)) < 0:
        raise HttpError(400, "Ticket price cannot be negative.")
    ticket.is_paid = Decimal(str(ticket.price or 0)) > 0
    try:
        ticket.save()
    except IntegrityError:
        raise HttpError(409, "A ticket tier with this name already exists for this event.")
    invalidate_public_events_cache()
    log_activity(
        actor=request.auth,
        action="ticket.update",
        target_type="ticket",
        target_id=ticket.id,
        target_label=f"{ticket.name} @ {ticket.event_id}",
        metadata={"event_id": str(event_id), "fields": sorted(data.keys()), "price": str(ticket.price)},
    )
    taken = ticket.registrations.filter(status__in=_ACTIVE_SEAT_STATUSES).count()
    return EventTicketPublicOut(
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
        seats_remaining=max(0, ticket.capacity - taken) if ticket.capacity is not None else None,
    )


@router.delete("/events/{event_id}/tickets/{ticket_id}", response=MessageOut, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def delete_event_ticket(request, event_id: UUID, ticket_id: UUID):
    ticket = get_object_or_404(EventTicket, id=ticket_id, event_id=event_id)
    ticket_name = ticket.name
    tid = ticket.id
    try:
        ticket.delete()
    except ProtectedError:
        raise HttpError(
            409,
            "Cannot delete this ticket tier because registrations exist for it. Deactivate it instead.",
        )
    if not EventTicket.objects.filter(event_id=event_id).exists():
        Event.objects.filter(id=event_id).update(has_multiple_tickets=False)
    invalidate_public_events_cache()
    log_activity(
        actor=request.auth,
        action="ticket.delete",
        target_type="ticket",
        target_id=tid,
        target_label=f"{ticket_name} @ {event_id}",
        metadata={"event_id": str(event_id)},
    )
    return {"detail": "Ticket tier removed."}


# ---------------------------------------------------------------------------
# Shared Multi-UPI Round-Robin Pool (event_upi_accounts)
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/upi-accounts", response=list[EventUpiAccountOut], auth=PassiffyJWTAuth())
def list_upi_accounts(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"event.edit", "payment.verify", "event.view_manage"}):
        raise HttpError(403, "Missing permission to view UPI pool accounts.")
    return [_serialize_upi(a) for a in EventUpiAccount.objects.filter(event_id=event.id)]


@router.post("/events/{event_id}/upi-accounts", response={201: EventUpiAccountOut}, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def create_upi_account(request, event_id: UUID, payload: EventUpiAccountIn):
    event = get_object_or_404(Event, id=event_id)
    if "@" not in payload.upi_id:
        raise HttpError(400, "Enter a valid UPI ID (e.g., name@okaxis).")
    qr_image_url, _ = validate_image_url(
        payload.qr_image_url,
        field_label="UPI QR image URL",
        allow_data_uri=False,
    )
    try:
        acc = EventUpiAccount.objects.create(
            event=event,
            label=payload.label.strip(),
            upi_id=payload.upi_id.strip().lower(),
            qr_image_url=qr_image_url,
            daily_limit=max(1, payload.daily_limit),
            is_active=payload.is_active,
        )
    except IntegrityError:
        raise HttpError(409, "This UPI ID is already in the pool for this event.")
    log_activity(
        actor=request.auth,
        action="upi.create",
        target_type="upi_account",
        target_id=acc.id,
        target_label=f"{acc.label} ({acc.upi_id})",
        metadata={"event_id": str(event.id), "upi_id": acc.upi_id, "daily_limit": acc.daily_limit},
    )
    return 201, _serialize_upi(acc)


@router.patch("/events/{event_id}/upi-accounts/{upi_id}", response=EventUpiAccountOut, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def update_upi_account(request, event_id: UUID, upi_id: UUID, payload: EventUpiAccountUpdateIn):
    acc = get_object_or_404(EventUpiAccount, id=upi_id, event_id=event_id)
    data = payload.model_dump(exclude_unset=True)
    for field in ("label", "upi_id", "qr_image_url", "daily_limit", "is_active"):
        if field in data:
            val = data[field]
            if field == "upi_id" and isinstance(val, str):
                if "@" not in val:
                    raise HttpError(400, "Enter a valid UPI ID.")
                val = val.strip().lower()
            elif field == "label" and isinstance(val, str):
                val = val.strip()
            elif field == "qr_image_url":
                val, _ = validate_image_url(
                    val,
                    field_label="UPI QR image URL",
                    allow_data_uri=False,
                )
            setattr(acc, field, val)
    try:
        acc.save()
    except IntegrityError:
        raise HttpError(409, "This UPI ID is already in the pool for this event.")
    log_activity(
        actor=request.auth,
        action="upi.update",
        target_type="upi_account",
        target_id=acc.id,
        target_label=f"{acc.label} ({acc.upi_id})",
        metadata={"event_id": str(event_id), "fields": sorted(data.keys()), "upi_id": acc.upi_id},
    )
    return _serialize_upi(acc)


@router.delete("/events/{event_id}/upi-accounts/{upi_id}", response=MessageOut, auth=PassiffyJWTAuth())
@require_event_permission("event.edit", event_kwarg="event_id")
def delete_upi_account(request, event_id: UUID, upi_id: UUID):
    acc = get_object_or_404(EventUpiAccount, id=upi_id, event_id=event_id)
    label = acc.label
    vpa = acc.upi_id
    aid = acc.id
    try:
        acc.delete()
    except ProtectedError:
        raise HttpError(
            409,
            "Cannot delete this UPI account because registrations reference it. Deactivate it instead.",
        )
    log_activity(
        actor=request.auth,
        action="upi.delete",
        target_type="upi_account",
        target_id=aid,
        target_label=f"{label} ({vpa})",
        metadata={"event_id": str(event_id), "upi_id": vpa},
    )
    return {"detail": "UPI pool account removed."}


# ---------------------------------------------------------------------------
# Student Registrations, Waitlisting & Multi-UPI Payment Submission
# ---------------------------------------------------------------------------


@router.get("/registrations/me", response=list[StudentRegistrationOut], auth=PassiffyJWTAuth())
def list_my_registrations(request, event_id: UUID | None = None, limit: int = 200, offset: int = 0):
    user: Profile = request.auth
    now = timezone.now()
    safe_limit = max(1, min(300, limit))
    safe_offset = max(0, offset)
    qs = (
        Registration.objects.filter(student_id=user.id)
        .select_related(
            "event",
            "event__community",
            "ticket",
            "student",
            "student__department",
            "assigned_upi",
        )
        .order_by("-created_at")
    )
    if event_id:
        qs = qs.filter(event_id=event_id)
    return [
        _serialize_registration(r, include_qr=True, now=now, request=request)
        for r in qs[safe_offset : safe_offset + safe_limit]
    ]


@router.post("/events/{event_id}/register", response={201: list[StudentRegistrationOut]}, auth=PassiffyJWTAuth())
def register_for_event(request, event_id: UUID, payload: RegisterEventIn):
    """Atomically register student for flat event or ticket tiers (row-locked, snapshot fee)."""
    user: Profile = request.auth
    enforce_rate_limit(
        "event_register",
        str(user.id),
        limit=20,
        window_seconds=300,
        detail="Too many registration attempts. Please wait a moment.",
    )
    now = timezone.now()

    if payload.roll_number and payload.roll_number.strip():
        cleaned_reg = payload.roll_number.strip().upper()
        user.roll_number = cleaned_reg
        user.save(update_fields=["roll_number", "updated_at"])

    safe_note = _strip_batch_marker(payload.payment_note)
    created_ids: list[UUID] = []

    try:
        with transaction.atomic():
            event = get_object_or_404(
                Event.objects.select_for_update(of=("self",)).select_related("community"),
                id=event_id,
            )
            if event.status != EventStatus.PUBLISHED:
                raise HttpError(400, "Registration is only open for published events.")
            if compute_timeline_bucket(event, now=now) == "past":
                raise HttpError(400, "This event has already ended.")
            if event.is_registration_closed:
                raise HttpError(400, "Registration has been manually closed by the organizer.")
            if event.reg_open_at and now < event.reg_open_at:
                raise HttpError(400, "Registration has not opened yet.")
            if event.reg_close_at and now > event.reg_close_at:
                raise HttpError(400, "Registration window has closed.")

            selected_tickets: list[EventTicket] = []
            if event.has_multiple_tickets:
                if not payload.ticket_ids:
                    raise HttpError(400, "Select at least one competition / ticket tier.")
                unique_ids = list(dict.fromkeys(payload.ticket_ids))
                selected_tickets = list(
                    EventTicket.objects.select_for_update()
                    .filter(id__in=unique_ids, event_id=event.id, is_active=True)
                    .order_by("id")
                )
                if len(selected_tickets) != len(unique_ids):
                    raise HttpError(400, "One or more selected ticket tiers are invalid or inactive.")
            else:
                if event.max_seats is not None:
                    current_taken = event.registrations.filter(status__in=_ACTIVE_SEAT_STATUSES).count()
                    if current_taken >= event.max_seats:
                        raise HttpError(409, "Event capacity is full.")

            if selected_tickets:
                existing_tier_ids = set(
                    Registration.objects.filter(
                        event_id=event.id,
                        student_id=user.id,
                        ticket_id__in=[t.id for t in selected_tickets],
                    ).values_list("ticket_id", flat=True)
                )
                for ticket in selected_tickets:
                    if ticket.id in existing_tier_ids:
                        raise HttpError(409, f"You are already registered for {ticket.name}.")
                taken_map = dict(
                    Registration.objects.filter(
                        event_id=event.id,
                        ticket_id__in=[t.id for t in selected_tickets],
                        status__in=_ACTIVE_SEAT_STATUSES,
                    )
                    .values_list("ticket_id")
                    .annotate(c=Count("id"))
                )
                for ticket in selected_tickets:
                    if ticket.capacity is not None and taken_map.get(ticket.id, 0) >= ticket.capacity:
                        raise HttpError(409, f"{ticket.name} is sold out.")
            else:
                if Registration.objects.filter(event_id=event.id, student_id=user.id, ticket__isnull=True).exists():
                    raise HttpError(409, "You are already registered for this event.")

            needs_payment = False
            if event.is_paid:
                if selected_tickets:
                    needs_payment = any(Decimal(str(t.price or 0)) > 0 for t in selected_tickets)
                else:
                    needs_payment = Decimal(str(event.registration_fee or 0)) > 0

            assigned_upi: EventUpiAccount | None = None
            if needs_payment and not event.enable_waitlist:
                assigned_upi = select_next_upi_account(event)

            items: list[EventTicket | None] = selected_tickets if selected_tickets else [None]
            for ticket in items:
                raw_fee = (
                    Decimal(str(ticket.price or 0))
                    if ticket is not None
                    else Decimal(str(event.registration_fee or 0))
                )
                item_amount = raw_fee if (event.is_paid and raw_fee > 0) else Decimal("0")
                item_is_paid = item_amount > 0

                if event.enable_waitlist:
                    status = RegistrationStatus.WAITLISTED
                    qr_tok = None
                    upi_ref = None
                elif item_is_paid:
                    status = RegistrationStatus.PAYMENT_PENDING
                    qr_tok = None
                    upi_ref = assigned_upi
                else:
                    status = RegistrationStatus.REGISTERED
                    qr_tok = issue_qr_token(event.slug)
                    upi_ref = None

                reg = Registration.objects.create(
                    event=event,
                    ticket=ticket,
                    student=user,
                    assigned_upi=upi_ref,
                    amount_snapshot=item_amount,
                    payment_note=safe_note,
                    qr_token=qr_tok,
                    status=status,
                )
                created_ids.append(reg.id)
    except IntegrityError:
        raise HttpError(409, "You are already registered for this event or tier.")

    refreshed = list(
        Registration.objects.filter(id__in=created_ids).select_related(
            "event",
            "event__community",
            "ticket",
            "student",
            "student__department",
            "assigned_upi",
        )
    )
    invalidate_public_events_cache()
    return 201, [_serialize_registration(r, include_qr=True, now=now, request=request) for r in refreshed]


@router.post("/events/{event_id}/payments/upload-screenshot", response=UploadResultOut, auth=PassiffyJWTAuth())
def upload_payment_screenshot(request, event_id: UUID, file: UploadedFile = File(...)):
    user: Profile = request.auth
    enforce_rate_limit(
        "payment_upload",
        str(user.id),
        limit=10,
        window_seconds=300,
        detail="Too many screenshot uploads. Please wait a few minutes.",
    )
    event = get_object_or_404(Event, id=event_id)
    if event.status != EventStatus.PUBLISHED or not Registration.objects.filter(
        event_id=event.id,
        student_id=user.id,
        status=RegistrationStatus.PAYMENT_PENDING,
    ).exists():
        raise HttpError(
            403,
            "You do not have a payment-pending registration for this event.",
        )
    raw_bytes = read_uploaded_file_bytes(
        file,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Payment screenshot",
    )
    url, backend = upload_media_file(
        file_bytes=raw_bytes,
        filename=file.name,
        content_type=file.content_type or "",
        folder=f"payments/{event.id}",
        private=True,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Payment screenshot",
        request=request,
    )
    return UploadResultOut(url=url, storage_backend=backend)


@router.post("/events/{event_id}/payments/submit", response=list[StudentRegistrationOut], auth=PassiffyJWTAuth())
def submit_payment_proof(request, event_id: UUID, payload: PaymentSubmitIn):
    """Attach a unique 12-digit UTR and link sibling tiers via server-managed payment_batch_parent FK."""
    user: Profile = request.auth
    enforce_rate_limit(
        "payment_submit",
        str(user.id),
        limit=15,
        window_seconds=300,
        detail="Too many payment submissions. Please wait a moment.",
    )
    utr = validate_utr(payload.utr_number)
    screenshot_url, _ = validate_image_url(
        payload.payment_screenshot_url,
        field_label="Payment screenshot URL",
        allow_data_uri=False,
    )
    clean_note = _strip_batch_marker(payload.payment_note)

    try:
        with transaction.atomic():
            regs = list(
                Registration.objects.select_for_update(of=("self",))
                .filter(
                    id__in=payload.registration_ids,
                    event_id=event_id,
                    student_id=user.id,
                )
                .select_related(
                    "event",
                    "event__community",
                    "ticket",
                    "student",
                    "student__department",
                    "assigned_upi",
                )
                .order_by("id")
            )
            if not regs:
                raise HttpError(404, "No matching registrations found.")
            if any(r.status != RegistrationStatus.PAYMENT_PENDING for r in regs):
                raise HttpError(400, "Payment proof can only be submitted for payment-pending registrations.")

            own_ids = [r.id for r in regs]
            if (
                Registration.objects.filter(event_id=event_id, utr_number=utr)
                .exclude(id__in=own_ids)
                .exists()
            ):
                raise HttpError(409, "This 12-digit UTR number has already been submitted for this event.")

            primary = regs[0]
            primary.utr_number = utr
            primary.payment_batch_parent = None
            if screenshot_url:
                primary.payment_screenshot_url = screenshot_url
            if clean_note:
                primary.payment_note = clean_note
            primary.save()

            # Server-side FK links sibling tiers to primary (unforgeable by user payment_note).
            for sibling in regs[1:]:
                sibling.payment_batch_parent = primary
                if screenshot_url:
                    sibling.payment_screenshot_url = screenshot_url
                if clean_note:
                    sibling.payment_note = clean_note
                sibling.save()
    except IntegrityError:
        raise HttpError(409, "This 12-digit UTR number has already been used for this event.")

    return [_serialize_registration(r, include_qr=False, request=request) for r in regs]


# ---------------------------------------------------------------------------
# Organizer Verification Queue (Payments & Waitlist)
# ---------------------------------------------------------------------------


def _can_manage_event_guests(user: Profile, event: Event) -> bool:
    if event.status != EventStatus.PUBLISHED:
        return False
    ev_perms = get_event_permissions_for_user(user, event)
    return bool(ev_perms & {"registration.approve", "payment.verify"})


def _resolve_department_community(department_name: str | None) -> tuple[Community | None, str]:
    cleaned = (department_name or "").strip()
    if not cleaned:
        return None, ""
    dept = (
        Community.objects.filter(kind=CommunityKind.DEPARTMENT)
        .filter(Q(name__iexact=cleaned) | Q(slug__iexact=cleaned))
        .first()
    )
    if dept:
        return dept, dept.name
    return None, cleaned


@router.get("/events/{event_id}/guests/lookup", response=GuestLookupOut, auth=PassiffyJWTAuth())
def lookup_event_guest_by_email(request, event_id: UUID, email: str):
    """Event-scoped email lookup for walk-in guest auto-fill (published events, approvers/verifiers only)."""
    user: Profile = request.auth
    enforce_rate_limit(
        "guest_lookup",
        str(user.id),
        limit=30,
        window_seconds=300,
        detail="Too many guest lookup requests. Please wait a moment.",
    )
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    if not _can_manage_event_guests(user, event):
        raise HttpError(403, "Missing permission to look up guests for this event.")

    cleaned_email = (email or "").strip().lower()
    if not cleaned_email:
        raise HttpError(400, "Enter an email address to look up.")
    try:
        validate_email(cleaned_email)
    except DjangoValidationError:
        raise HttpError(400, "Enter a valid email address.")

    matched = (
        Profile.objects.filter(email__iexact=cleaned_email, is_active=True)
        .select_related("department")
        .first()
    )
    if matched is None:
        return GuestLookupOut(found=False, email=cleaned_email)

    already_registered = (
        Registration.objects.filter(event_id=event.id, student_id=matched.id)
        .exclude(status=RegistrationStatus.REJECTED)
        .exists()
    )
    return GuestLookupOut(
        found=True,
        already_registered=already_registered,
        full_name=matched.full_name,
        email=matched.email,
        phone=matched.phone,
        department_name=matched.department.name if matched.department_id else "",
        program_level=matched.program_level,
        year_of_study=matched.year_of_study,
        academic_label=matched.academic_label,
    )


@router.post("/events/{event_id}/registrations/manual", response={201: StudentRegistrationOut}, auth=PassiffyJWTAuth())
def add_manual_guest_registration(request, event_id: UUID, payload: ManualGuestIn):
    """Add a walk-in guest by email (published events; approvers/verifiers only)."""
    user: Profile = request.auth
    now = timezone.now()
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    if not _can_manage_event_guests(user, event):
        raise HttpError(403, "Missing permission to add guests to this event.")

    ticket = None
    if payload.ticket_id:
        ticket = EventTicket.objects.filter(id=payload.ticket_id, event_id=event.id).first()
        if ticket is None:
            raise HttpError(400, "Selected ticket tier does not exist for this event.")

    raw_fee = (
        Decimal(str(ticket.price or 0))
        if ticket is not None
        else Decimal(str(event.registration_fee or 0))
    )
    amount_snapshot = raw_fee if (event.is_paid and raw_fee > 0) else Decimal("0")

    with transaction.atomic():
        student = (
            Profile.objects.filter(email__iexact=payload.email)
            .select_related("department")
            .first()
        )
        if student is None:
            if not (
                has_permission(user, "accounts.create")
                or has_event_permission(user, event, "event.approve_community")
            ):
                raise HttpError(
                    403,
                    "Only account provisioners or event approvers can create new walk-in profiles.",
                )
            if len(payload.full_name) < 2:
                raise HttpError(400, "Full name is required for walk-in guests without an account.")
            dept_obj, _ = _resolve_department_community(payload.department)
            try:
                student = Profile.objects.create_user(
                    email=payload.email,
                    password=None,
                    full_name=payload.full_name,
                    phone=payload.phone,
                    program_level=payload.program_level,
                    department=dept_obj,
                    year_of_study=payload.year_of_study,
                    base_role=BaseRole.STUDENT,
                )
                ensure_user_has_role(student, role_slug="student", department=dept_obj)
            except DjangoValidationError as exc:
                raise HttpError(400, "; ".join(exc.messages))
            except IntegrityError:
                student = Profile.objects.filter(email__iexact=payload.email).select_related("department").first()
                if student is None:
                    raise HttpError(409, "Could not create walk-in guest profile.")

        existing_reg = Registration.objects.filter(
            event_id=event.id,
            student_id=student.id,
            ticket=ticket,
        ).first()
        if existing_reg is not None and existing_reg.status != RegistrationStatus.REJECTED:
            raise HttpError(409, "This guest is already registered for this event.")

        target_status = payload.status
        qr_token = (
            issue_qr_token(event.slug)
            if target_status in (RegistrationStatus.REGISTERED, RegistrationStatus.ATTENDED)
            else None
        )
        morning_at = now if target_status == RegistrationStatus.ATTENDED else None
        afternoon_at = (
            now
            if (target_status == RegistrationStatus.ATTENDED and event.attendance_mode == AttendanceMode.DUAL)
            else None
        )

        if existing_reg is not None:
            existing_reg.status = target_status
            existing_reg.amount_snapshot = amount_snapshot
            existing_reg.qr_token = existing_reg.qr_token or qr_token
            existing_reg.morning_scanned_at = morning_at
            existing_reg.afternoon_scanned_at = afternoon_at
            existing_reg.payment_note = existing_reg.payment_note or "Walk-in / Manual"
            existing_reg.save()
            reg = existing_reg
        else:
            reg = Registration.objects.create(
                event=event,
                ticket=ticket,
                student=student,
                amount_snapshot=amount_snapshot,
                qr_token=qr_token,
                morning_scanned_at=morning_at,
                afternoon_scanned_at=afternoon_at,
                status=target_status,
                payment_note="Walk-in / Manual",
            )

    reg = Registration.objects.select_related(
        "event",
        "event__community",
        "ticket",
        "student",
        "student__department",
        "assigned_upi",
    ).get(id=reg.id)
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="guest.add",
        target_type="registration",
        target_id=reg.id,
        target_label=f"{reg.student.email} @ {event.title}",
        metadata={
            "event_id": str(event.id),
            "student_email": reg.student.email,
            "status": reg.status,
        },
    )
    return 201, _serialize_registration(reg, include_qr=True, now=now, request=request)


@router.delete(
    "/events/{event_id}/registrations/{registration_id}",
    response=MessageOut,
    auth=PassiffyJWTAuth(),
)
def remove_guest_registration(request, event_id: UUID, registration_id: UUID):
    """Remove a guest registration strictly scoped to an event."""
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    if not _can_manage_event_guests(user, event):
        raise HttpError(403, "Missing permission to remove guests from this event.")

    reg = get_object_or_404(
        Registration.objects.select_related("student"),
        id=registration_id,
        event_id=event.id,
    )
    student_email = reg.student.email
    prev_status = reg.status
    rid = reg.id
    reg.delete()
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="guest.remove",
        target_type="registration",
        target_id=rid,
        target_label=f"{student_email} @ {event.title}",
        metadata={
            "event_id": str(event.id),
            "student_email": student_email,
            "previous_status": prev_status,
        },
    )
    return {"detail": "Guest registration removed."}


@router.get("/events/{event_id}/verification-queue", response=PaymentQueueOut, auth=PassiffyJWTAuth())
def get_verification_queue(
    request,
    event_id: UUID,
    ticket_id: UUID | None = None,
    status: str | None = None,
    search: str | None = None,
    limit: int = 200,
    offset: int = 0,
):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"payment.verify", "registration.approve", "event.edit", "event.view_manage"}):
        raise HttpError(403, "Missing permission to access the Payments & Waitlist queue.")

    safe_limit = max(1, min(500, limit))
    safe_offset = max(0, offset)

    agg = Registration.objects.filter(event_id=event.id).aggregate(
        waitlisted_count=Count("id", filter=Q(status=RegistrationStatus.WAITLISTED)),
        payment_pending_count=Count("id", filter=Q(status=RegistrationStatus.PAYMENT_PENDING)),
        verified_count=Count("id", filter=Q(status__in=CONFIRMED_STATUSES)),
        pending_total=Sum(
            Case(
                When(status=RegistrationStatus.PAYMENT_PENDING, then="amount_snapshot"),
                default=Value(Decimal("0")),
                output_field=DecimalField(max_digits=12, decimal_places=2),
            )
        ),
        verified_total=Sum(
            Case(
                When(status__in=CONFIRMED_STATUSES, then="amount_snapshot"),
                default=Value(Decimal("0")),
                output_field=DecimalField(max_digits=12, decimal_places=2),
            )
        ),
    )

    qs = (
        Registration.objects.filter(event_id=event.id)
        .select_related(
            "event",
            "event__community",
            "ticket",
            "student",
            "student__department",
            "assigned_upi",
        )
        .order_by("-updated_at")
    )
    if ticket_id:
        qs = qs.filter(ticket_id=ticket_id)
    if status:
        qs = qs.filter(status=status)
    if search:
        term = search.strip()
        qs = qs.filter(
            Q(student__full_name__icontains=term)
            | Q(student__email__icontains=term)
            | Q(student__roll_number__icontains=term)
            | Q(utr_number__icontains=term)
            | Q(qr_token__icontains=term)
        )

    can_see_sensitive = bool(
        ev_perms & {"payment.verify", "registration.approve", "event.edit", "attendance.scan"}
    )
    subtotals = [UpiSubtotalOut(**item) for item in compute_upi_subtotals(event)]
    return PaymentQueueOut(
        upi_subtotals=subtotals,
        verified_total=agg["verified_total"] or Decimal("0"),
        pending_total=agg["pending_total"] or Decimal("0"),
        waitlisted_count=int(agg["waitlisted_count"] or 0),
        payment_pending_count=int(agg["payment_pending_count"] or 0),
        verified_count=int(agg["verified_count"] or 0),
        registrations=[
            _serialize_registration(
                r,
                include_qr=can_see_sensitive,
                include_payment_proof=can_see_sensitive,
                request=request,
            )
            for r in qs[safe_offset : safe_offset + safe_limit]
        ],
    )


@router.post("/events/{event_id}/registrations/{registration_id}/review", response=StudentRegistrationOut, auth=PassiffyJWTAuth())
def review_registration(
    request,
    event_id: UUID,
    registration_id: UUID,
    payload: VerifyRegistrationIn,
):
    """Approve/reject waitlist entries or verify/reject UTR payment submissions atomically."""
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)

    action = payload.action
    note = _strip_batch_marker((payload.note or "").strip())

    if action in ("approve_waitlist", "reject_waitlist"):
        if not (
            event.created_by_id == user.id
            or "registration.approve" in ev_perms
            or "event.edit" in ev_perms
        ):
            raise HttpError(403, "Missing permission: registration.approve")
    elif action in ("verify_payment", "reject_payment"):
        if "payment.verify" not in ev_perms:
            raise HttpError(403, "Missing permission: payment.verify")

    try:
        with transaction.atomic():
            reg = get_object_or_404(
                Registration.objects.select_for_update(of=("self",)).select_related(
                    "event", "event__community", "ticket", "student", "student__department", "assigned_upi"
                ),
                id=registration_id,
                event_id=event.id,
            )

            if action in ("approve_waitlist", "reject_waitlist"):
                if reg.status != RegistrationStatus.WAITLISTED:
                    raise HttpError(400, f"Cannot run {action} on status '{reg.status}'.")
                if action == "reject_waitlist":
                    reg.status = RegistrationStatus.REJECTED
                    if note:
                        reg.payment_note = note
                    reg.save()
                else:
                    amt = registration_amount(reg)
                    if event.is_paid and amt > 0:
                        reg.assigned_upi = select_next_upi_account(event)
                        reg.status = RegistrationStatus.PAYMENT_PENDING
                        reg.qr_token = None
                    else:
                        reg.status = RegistrationStatus.REGISTERED
                        reg.qr_token = issue_qr_token(event.slug)
                    if note:
                        reg.payment_note = note
                    reg.save()

            elif action in ("verify_payment", "reject_payment"):
                if reg.status != RegistrationStatus.PAYMENT_PENDING:
                    raise HttpError(400, f"Cannot run {action} on status '{reg.status}'.")

                # Use ONLY the server-managed payment_batch_parent FK (never parse payment_note).
                siblings = list(
                    Registration.objects.select_for_update(of=("self",)).filter(
                        event_id=event.id,
                        student_id=reg.student_id,
                        payment_batch_parent_id=reg.id,
                        status=RegistrationStatus.PAYMENT_PENDING,
                    )
                )
                if action == "verify_payment":
                    reg.status = RegistrationStatus.REGISTERED
                    reg.qr_token = reg.qr_token or issue_qr_token(event.slug)
                    if note:
                        reg.payment_note = note
                    reg.save()
                    for sib in siblings:
                        sib.status = RegistrationStatus.REGISTERED
                        sib.qr_token = sib.qr_token or issue_qr_token(event.slug)
                        sib.save(update_fields=["status", "qr_token", "updated_at"])
                else:
                    reg.status = RegistrationStatus.REJECTED
                    if note:
                        reg.payment_note = note
                    reg.save()
                    if siblings:
                        Registration.objects.filter(id__in=[s.id for s in siblings]).update(
                            status=RegistrationStatus.REJECTED
                        )
    except IntegrityError:
        raise HttpError(409, "Could not update registration due to a conflicting state.")

    reg = Registration.objects.select_related(
        "event", "event__community", "ticket", "student", "student__department", "assigned_upi"
    ).get(id=reg.id)
    invalidate_public_events_cache()
    review_audit_map = {
        "verify_payment": "payment.verify",
        "reject_payment": "payment.reject",
        "approve_waitlist": "guest.approve",
        "reject_waitlist": "guest.reject",
    }
    log_activity(
        actor=user,
        action=review_audit_map.get(action, f"registration.{action}"),
        target_type="registration",
        target_id=reg.id,
        target_label=f"{reg.student.email} @ {event.title}",
        metadata={
            "event_id": str(event.id),
            "student_email": reg.student.email,
            "review_action": action,
            "new_status": reg.status,
            "utr_number": reg.utr_number,
        },
    )
    return _serialize_registration(reg, include_qr=True, request=request)


# ---------------------------------------------------------------------------
# Split-Screen Ticket & Certificate Template Builder
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/templates", response=EventTemplatesOut, auth=PassiffyJWTAuth())
def get_event_templates(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"ticket.customize", "certificate.manage", "event.edit", "event.view_manage"}):
        raise HttpError(403, "Missing permission to view templates.")
    return EventTemplatesOut(
        event_id=event.id,
        ticket_template_url=event.ticket_template_url,
        ticket_config_json=event.ticket_config_json or default_ticket_config(),
        cert_template_url=event.cert_template_url,
        cert_config_json=event.cert_config_json or default_cert_config(),
    )


@router.patch("/events/{event_id}/templates", response=EventTemplatesOut, auth=PassiffyJWTAuth())
def update_event_templates(request, event_id: UUID, payload: TemplateConfigUpdateIn):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"ticket.customize", "certificate.manage", "event.edit"}):
        raise HttpError(403, "Missing permission to edit templates.")

    data = payload.model_dump(exclude_unset=True)
    if "ticket_template_url" in data:
        ticket_url, _ = validate_image_url(
            data["ticket_template_url"],
            field_label="Ticket template URL",
            allow_data_uri=False,
        )
        event.ticket_template_url = ticket_url
    if "ticket_config_json" in data and data["ticket_config_json"] is not None:
        event.ticket_config_json = data["ticket_config_json"]
    if "cert_template_url" in data:
        cert_url, _ = validate_image_url(
            data["cert_template_url"],
            field_label="Certificate template URL",
            allow_data_uri=False,
        )
        event.cert_template_url = cert_url
    if "cert_config_json" in data and data["cert_config_json"] is not None:
        event.cert_config_json = data["cert_config_json"]
    event.save()
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="template.update",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={"fields": sorted(data.keys())},
    )

    return EventTemplatesOut(
        event_id=event.id,
        ticket_template_url=event.ticket_template_url,
        ticket_config_json=event.ticket_config_json or default_ticket_config(),
        cert_template_url=event.cert_template_url,
        cert_config_json=event.cert_config_json or default_cert_config(),
    )


@router.post("/events/{event_id}/templates/upload-background", response=UploadResultOut, auth=PassiffyJWTAuth())
def upload_template_background(
    request,
    event_id: UUID,
    kind: Literal["ticket", "certificate"] = Form("certificate"),
    file: UploadedFile = File(...),
):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"ticket.customize", "certificate.manage", "event.edit"}):
        raise HttpError(403, "Missing permission to upload template artwork.")

    raw_bytes = read_uploaded_file_bytes(
        file,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Template background",
    )
    url, backend = upload_media_file(
        file_bytes=raw_bytes,
        filename=file.name,
        content_type=file.content_type or "",
        folder=f"templates/{event.id}/{kind}",
        private=False,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Template background",
        request=request,
    )
    if kind == "ticket":
        event.ticket_template_url = url
        event.save(update_fields=["ticket_template_url", "updated_at"])
    else:
        event.cert_template_url = url
        event.save(update_fields=["cert_template_url", "updated_at"])
    invalidate_public_events_cache()
    log_activity(
        actor=user,
        action="template.update",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={"kind": kind, "uploaded_background": True},
    )
    return UploadResultOut(url=url, storage_backend=backend)


@router.post("/events/{event_id}/templates/preview", response=TemplatePreviewOut, auth=PassiffyJWTAuth())
def preview_event_template(request, event_id: UUID, payload: TemplatePreviewIn):
    """Resolve placeholder values for a registered student and optional self-only test email."""
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"ticket.customize", "certificate.manage", "event.edit"}):
        raise HttpError(403, "Missing permission to preview templates.")

    student = None
    if payload.student_id:
        # Prevent campus-wide IDOR: only allow previewing students actually registered for this event.
        reg = (
            Registration.objects.filter(event_id=event.id, student_id=payload.student_id)
            .select_related("student", "student__department")
            .first()
        )
        if reg is None:
            raise HttpError(404, "Student is not registered for this event.")
        student = reg.student

    if student:
        attendee_name = student.full_name
        program_dept_year = student.academic_label or student.department_name or "Student"
        roll_number = student.roll_number or ""
    else:
        attendee_name = "Aafthab Rahman"
        program_dept_year = "UG · BCA · 3rd Year"
        roll_number = ""

    values = {
        "event_title": event.title,
        "attendee_name": attendee_name,
        "program_dept_year": program_dept_year,
        "roll_number": roll_number,
        "competition_tier": "Coding Contest (Solo)",
        "date_venue": f"{event.start_at.strftime('%b %d, %Y')} · {event.venue or 'Campus'}",
        "issue_date": timezone.now().strftime("%b %d, %Y"),
        "cert_id": f"EV-CERT-{event.slug[:6].upper()}-SAMPLE",
    }

    email_sent = False
    email_detail = ""
    if payload.send_test_email:
        enforce_rate_limit(
            "template_test_email",
            str(user.id),
            limit=5,
            window_seconds=600,
            detail="Too many test preview emails sent. Please wait a few minutes.",
        )
        requested_email = str(payload.test_email or "").strip().lower()
        if requested_email and requested_email != user.email.lower():
            raise HttpError(403, "Test preview emails can only be sent to your own account email.")
        recipient = user.email.lower()
        if not getattr(settings, "ENABLE_NON_AUTH_EMAILS", False):
            email_sent = False
            email_detail = (
                "Outbound test emails are disabled. Preview tickets and certificates directly in-app."
            )
        else:
            try:
                send_mail(
                    subject=f"[{settings.APP_NAME}] Sample {payload.kind.title()} Preview — {event.title}",
                    message=(
                        f"Sample {payload.kind} preview for {attendee_name} ({program_dept_year}).\n"
                        f"Event: {event.title}\n"
                        f"Cert ID: {values['cert_id']}\n"
                        f"Provider: {settings.EMAIL_PROVIDER}"
                    ),
                    from_email=settings.DEFAULT_FROM_EMAIL,
                    recipient_list=[recipient],
                    fail_silently=False,
                )
                email_sent = True
                email_detail = f"Test email dispatched to {recipient} via {settings.EMAIL_PROVIDER}."
            except Exception:
                email_detail = "Could not send test email right now."

    is_ticket = payload.kind == "ticket"
    return TemplatePreviewOut(
        kind=payload.kind,
        values=values,
        template_url=event.ticket_template_url if is_ticket else event.cert_template_url,
        config=(
            (event.ticket_config_json or default_ticket_config())
            if is_ticket
            else (event.cert_config_json or default_cert_config())
        ),
        email_sent=email_sent,
        email_detail=email_detail,
    )
