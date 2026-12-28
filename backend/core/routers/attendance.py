"""Phase 4 & 5 router: Attendance QR scanning, manual override, certificates, and batch emailing."""
from datetime import timedelta
from uuid import UUID

from django.db import transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from ninja import Router
from ninja.errors import HttpError

from config.auth import PassiffyJWTAuth
from config.permissions import (
    get_event_permissions_for_user,
    has_event_permission,
    require_event_permission,
)
from core.models import (
    AttendanceMode,
    Event,
    Profile,
    Registration,
    RegistrationStatus,
)
from core.schemas import (
    AttendanceEntryOut,
    AttendanceRosterOut,
    AttendanceScanIn,
    AttendanceScanOut,
    CertificateBatchIn,
    CertificateBatchOut,
    CertificateRecipientStatusOut,
    CertificateStatusOut,
    MyCertificateOut,
)
from core.services.audit import log_activity
from core.services.events import serialize_event_tickets
from core.services.pdf_certs import (
    build_cert_id,
    generate_certificate_pdf,
    is_certificate_eligible,
    send_certificate_email_batch,
)
from core.services.security import enforce_rate_limit
from core.services.ticketing import CONFIRMED_STATUSES

DUAL_AUTO_COOLDOWN = timedelta(minutes=5)

router = Router(tags=["Attendance & Certificates"])


def _dept_name(student: Profile) -> str:
    if student.department_id:
        return student.department.name
    return student.department_name or ""


# ---------------------------------------------------------------------------
# Phase 4: QR Scanner Roster & Scan / Manual Check-in Endpoint
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/attendance/roster", response=AttendanceRosterOut, auth=PassiffyJWTAuth())
def get_attendance_roster(
    request,
    event_id: UUID,
    search: str | None = None,
    ticket_id: UUID | None = None,
    status: str | None = None,
    limit: int = 300,
    offset: int = 0,
):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    ev_perms = get_event_permissions_for_user(user, event)
    if not (ev_perms & {"attendance.scan", "event.view_manage"}):
        raise HttpError(403, "Missing event permission: attendance.scan")
    safe_limit = max(1, min(500, limit))
    safe_offset = max(0, offset)
    base_qs = (
        Registration.objects.filter(event_id=event.id, status__in=CONFIRMED_STATUSES)
        .select_related("student", "student__department", "ticket")
    )
    if ticket_id:
        base_qs = base_qs.filter(ticket_id=ticket_id)

    counts = base_qs.aggregate(
        total_confirmed=Count("id"),
        attended_count=Count("id", filter=Q(status=RegistrationStatus.ATTENDED)),
        partial_count=Count("id", filter=Q(status=RegistrationStatus.PARTIAL)),
        pending_scan_count=Count("id", filter=Q(status=RegistrationStatus.REGISTERED)),
        morning_count=Count("id", filter=Q(morning_scanned_at__isnull=False)),
        afternoon_count=Count("id", filter=Q(afternoon_scanned_at__isnull=False)),
    )
    total_confirmed = int(counts["total_confirmed"] or 0)
    attended_count = int(counts["attended_count"] or 0)
    partial_count = int(counts["partial_count"] or 0)
    pending_scan_count = int(counts["pending_scan_count"] or 0)
    morning_count = int(counts["morning_count"] or 0)
    afternoon_count = int(counts["afternoon_count"] or 0)

    qs = base_qs
    if status:
        qs = qs.filter(status=status.strip().lower())
    if search:
        term = search.strip()
        qs = qs.filter(
            Q(student__full_name__icontains=term)
            | Q(student__email__icontains=term)
            | Q(student__phone__icontains=term)
            | Q(student__roll_number__icontains=term)
            | Q(qr_token__icontains=term)
        )

    can_scan_or_manage = bool(
        ev_perms & {"attendance.scan", "event.edit", "registration.approve", "payment.verify"}
    )
    entries = [
        AttendanceEntryOut(
            registration_id=r.id,
            student_id=r.student_id,
            full_name=r.student.full_name,
            email=r.student.email,
            phone=r.student.phone,
            roll_number=r.student.roll_number,
            academic_label=r.student.academic_label,
            program_level=r.student.program_level,
            department_name=_dept_name(r.student),
            year_of_study=r.student.year_of_study,
            ticket_id=r.ticket_id,
            ticket_name=r.ticket.name if r.ticket_id else None,
            qr_token=(r.qr_token if can_scan_or_manage else None),
            status=r.status,
            morning_scanned_at=r.morning_scanned_at,
            afternoon_scanned_at=r.afternoon_scanned_at,
            certificate_sent_at=r.certificate_sent_at,
        )
        for r in qs.order_by("student__full_name")[safe_offset : safe_offset + safe_limit]
    ]

    return AttendanceRosterOut(
        event_id=event.id,
        attendance_mode=event.attendance_mode,
        total_confirmed=total_confirmed,
        attended_count=attended_count,
        partial_count=partial_count,
        pending_scan_count=pending_scan_count,
        morning_count=morning_count,
        afternoon_count=afternoon_count,
        tickets=serialize_event_tickets(event, include_inactive=True),
        entries=entries,
    )


@router.post(
    "/events/{event_id}/attendance/scan",
    response={200: AttendanceScanOut, 409: AttendanceScanOut},
    auth=PassiffyJWTAuth(),
)
@require_event_permission("attendance.scan", event_kwarg="event_id")
def scan_attendance(request, event_id: UUID, payload: AttendanceScanIn):
    """Record QR scan or manual check-in atomically with Single vs. Dual-Session enforcement."""
    enforce_rate_limit(
        "qr_scan",
        str(request.auth.id),
        limit=120,
        window_seconds=60,
        detail="Too many scan requests. Slow down slightly and retry.",
    )
    event = get_object_or_404(Event, id=event_id)
    if not payload.qr_token and not payload.registration_id:
        raise HttpError(400, "Provide either qr_token or registration_id.")

    now = timezone.now()
    already_scanned = False
    recorded_session: str = "single"
    outcome: str = "attended"
    message = ""

    with transaction.atomic():
        if payload.registration_id:
            reg = (
                Registration.objects.select_for_update(of=("self",))
                .filter(id=payload.registration_id, event_id=event.id)
                .select_related("student", "student__department", "ticket", "event")
                .first()
            )
            if reg is None:
                raise HttpError(404, "Registration not found for this event.")
        else:
            token = (payload.qr_token or "").strip().upper()
            if not token:
                raise HttpError(400, "QR token cannot be empty.")
            reg = (
                Registration.objects.select_for_update(of=("self",))
                .filter(qr_token=token, event_id=event.id)
                .select_related("student", "student__department", "ticket", "event")
                .first()
            )
            if reg is None:
                raise HttpError(404, "Invalid QR token — no matching registration found for this event.")

        if reg.status not in CONFIRMED_STATUSES:
            raise HttpError(
                409,
                f"Check-in blocked: registration status is '{reg.status.replace('_', ' ')}'.",
            )

        if payload.ticket_id and reg.ticket_id != payload.ticket_id:
            expected_name = reg.ticket.name if reg.ticket_id else "General Entry"
            raise HttpError(
                409,
                f"Ticket tier mismatch: this pass is for '{expected_name}'.",
            )

        if event.attendance_mode == AttendanceMode.SINGLE:
            recorded_session = "single"
            if reg.status == RegistrationStatus.ATTENDED:
                already_scanned = True
                outcome = "already_attended"
                message = f"{reg.student.full_name} is already marked attended."
            else:
                reg.morning_scanned_at = reg.morning_scanned_at or now
                reg.status = RegistrationStatus.ATTENDED
                reg.save(update_fields=["morning_scanned_at", "status", "updated_at"])
                outcome = "attended"
                message = f"Checked in {reg.student.full_name} — marked Attended."
        else:
            target_session = payload.session
            if target_session == "auto":
                if reg.morning_scanned_at is None:
                    target_session = "morning"
                elif reg.afternoon_scanned_at is None:
                    if (now - reg.morning_scanned_at) < DUAL_AUTO_COOLDOWN:
                        already_scanned = True
                        recorded_session = "morning"
                        outcome = "already_scanned_session"
                        message = (
                            f"{reg.student.full_name} was just scanned for the Morning session. "
                            "Select Afternoon explicitly to override."
                        )
                    else:
                        target_session = "afternoon"
                else:
                    target_session = "morning"
                    already_scanned = True
                    recorded_session = "morning"
                    outcome = "already_attended"
                    message = f"{reg.student.full_name} has already completed both Morning and Afternoon scans."

            if not already_scanned:
                recorded_session = target_session
                if target_session == "morning":
                    if reg.morning_scanned_at is not None:
                        already_scanned = True
                        outcome = "already_scanned_session"
                        message = f"{reg.student.full_name} was already scanned for the Morning session."
                    else:
                        reg.morning_scanned_at = now
                        if reg.afternoon_scanned_at is not None:
                            reg.status = RegistrationStatus.ATTENDED
                            outcome = "attended"
                            message = f"Morning scan recorded — {reg.student.full_name} is now fully Attended!"
                        else:
                            reg.status = RegistrationStatus.PARTIAL
                            outcome = "partial"
                            message = f"Morning scan recorded — {reg.student.full_name} is Partial (Afternoon scan required)."
                        reg.save(update_fields=["morning_scanned_at", "status", "updated_at"])
                else:
                    if reg.afternoon_scanned_at is not None:
                        already_scanned = True
                        outcome = "already_scanned_session"
                        message = f"{reg.student.full_name} was already scanned for the Afternoon session."
                    else:
                        reg.afternoon_scanned_at = now
                        if reg.morning_scanned_at is not None:
                            reg.status = RegistrationStatus.ATTENDED
                            outcome = "attended"
                            message = f"Afternoon scan recorded — {reg.student.full_name} is now fully Attended!"
                        else:
                            reg.status = RegistrationStatus.PARTIAL
                            outcome = "partial"
                            message = f"Afternoon scan recorded — {reg.student.full_name} is Partial (Morning scan required)."
                        reg.save(update_fields=["afternoon_scanned_at", "status", "updated_at"])

    if not already_scanned:
        log_activity(
            actor=request.auth,
            action="guest.checkin",
            target_type="registration",
            target_id=reg.id,
            target_label=f"{reg.student.email} @ {event.title}",
            metadata={
                "event_id": str(event.id),
                "student_email": reg.student.email,
                "session": recorded_session,
                "source": payload.source,
                "status": reg.status,
            },
        )

    scan_out = AttendanceScanOut(
        registration_id=reg.id,
        student_name=reg.student.full_name,
        student_email=reg.student.email,
        student_phone=reg.student.phone,
        student_roll_number=reg.student.roll_number,
        student_academic_label=reg.student.academic_label,
        ticket_id=reg.ticket_id,
        ticket_name=reg.ticket.name if reg.ticket_id else None,
        qr_token=reg.qr_token,
        attendance_mode=event.attendance_mode,
        recorded_session=recorded_session,  # type: ignore[arg-type]
        status=reg.status,
        morning_scanned_at=reg.morning_scanned_at,
        afternoon_scanned_at=reg.afternoon_scanned_at,
        already_scanned=already_scanned,
        outcome=outcome,  # type: ignore[arg-type]
        message=message,
        detail=(message if already_scanned else None),
    )
    if already_scanned:
        return 409, scan_out
    return 200, scan_out


# ---------------------------------------------------------------------------
# Phase 5: Student Self-Service Certificates & Batch Organizer Emailing
# ---------------------------------------------------------------------------


@router.get("/certificates/me", response=list[MyCertificateOut], auth=PassiffyJWTAuth())
def list_my_certificates(request):
    user: Profile = request.auth
    regs = (
        Registration.objects.filter(
            student_id=user.id,
            status__in=(RegistrationStatus.ATTENDED, RegistrationStatus.PARTIAL),
        )
        .select_related("event", "event__community", "ticket")
        .order_by("-event__start_at")
    )
    out: list[MyCertificateOut] = []
    for reg in regs:
        eligible, reason = is_certificate_eligible(reg)
        out.append(
            MyCertificateOut(
                registration_id=reg.id,
                event_id=reg.event_id,
                event_slug=reg.event.slug,
                event_title=reg.event.title,
                community_name=reg.event.community.name,
                event_start_at=reg.event.start_at,
                event_end_at=reg.event.end_at,
                ticket_name=reg.ticket.name if reg.ticket_id else None,
                attendance_mode=reg.event.attendance_mode,
                status=reg.status,
                morning_scanned_at=reg.morning_scanned_at,
                afternoon_scanned_at=reg.afternoon_scanned_at,
                certificate_sent_at=reg.certificate_sent_at,
                cert_id=build_cert_id(reg),
                is_eligible=eligible,
                ineligible_reason=reason,
            )
        )
    return out


@router.get("/certificates/{registration_id}/download", auth=PassiffyJWTAuth())
def download_certificate_pdf(request, registration_id: UUID):
    user: Profile = request.auth
    reg = get_object_or_404(
        Registration.objects.select_related(
            "event", "event__community", "student", "student__department", "ticket"
        ),
        id=registration_id,
    )
    is_owner = reg.student_id == user.id
    is_manager = has_event_permission(user, reg.event, "certificate.manage")
    if not (is_owner or is_manager):
        raise HttpError(403, "You do not have permission to download this certificate.")

    eligible, reason = is_certificate_eligible(reg)
    if not eligible:
        raise HttpError(403, reason)

    pdf_bytes = generate_certificate_pdf(reg)
    cert_id = build_cert_id(reg)
    filename = f"certificate-{reg.event.slug}-{cert_id}.pdf"
    response = HttpResponse(pdf_bytes, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


@router.get("/events/{event_id}/certificates/status", response=CertificateStatusOut, auth=PassiffyJWTAuth())
def get_event_certificates_status(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    if not (
        has_event_permission(user, event, "certificate.manage")
        or has_event_permission(user, event, "event.view_manage")
    ):
        raise HttpError(403, "Missing event permission: certificate.manage")
    attended_qs = (
        Registration.objects.filter(
            event_id=event.id,
            status=RegistrationStatus.ATTENDED,
        )
        .select_related("student", "student__department", "ticket", "event")
        .order_by("student__full_name")
    )
    if event.attendance_mode == AttendanceMode.DUAL:
        attended_qs = attended_qs.filter(
            morning_scanned_at__isnull=False,
            afternoon_scanned_at__isnull=False,
        )

    attended_list = list(attended_qs)
    total_partial = Registration.objects.filter(
        event_id=event.id,
        status=RegistrationStatus.PARTIAL,
    ).count()
    total_sent = sum(1 for r in attended_list if r.certificate_sent_at is not None)

    recipients = [
        CertificateRecipientStatusOut(
            registration_id=r.id,
            full_name=r.student.full_name,
            email=r.student.email,
            academic_label=r.student.academic_label,
            ticket_name=r.ticket.name if r.ticket_id else None,
            cert_id=build_cert_id(r),
            certificate_sent_at=r.certificate_sent_at,
        )
        for r in attended_list
    ]
    return CertificateStatusOut(
        event_id=event.id,
        attendance_mode=event.attendance_mode,
        total_attended=len(attended_list),
        total_partial=total_partial,
        total_sent=total_sent,
        remaining_unsent=max(0, len(attended_list) - total_sent),
        recipients=recipients,
    )


@router.post("/events/{event_id}/certificates/send-batch", response=CertificateBatchOut, auth=PassiffyJWTAuth())
@require_event_permission("certificate.manage", event_kwarg="event_id")
def send_event_certificate_batch(request, event_id: UUID, payload: CertificateBatchIn):
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    result = send_certificate_email_batch(
        event,
        batch_size=payload.batch_size,
        resend_already_sent=payload.resend_already_sent,
    )
    log_activity(
        actor=request.auth,
        action="certificate.send_batch",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={
            "batch_size": payload.batch_size,
            "sent_count": result.get("sent_count", 0),
        },
    )
    return CertificateBatchOut(**result)
