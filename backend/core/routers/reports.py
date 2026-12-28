"""Phase 5 router: Department-wise OD Letter PDFs and Guided Post-Event Reports."""
from uuid import UUID
from zoneinfo import ZoneInfo

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from ninja import File, Router, UploadedFile
from ninja.errors import HttpError
from config.auth import PassiffyJWTAuth
from config.permissions import (
    has_event_permission,
    has_permission,
    require_event_permission,
)
from config.upload_policy import GENERAL_IMAGE_MAX_BYTES
from core.models import Event, EventReport, Profile
from core.schemas import (
    AttendanceBreakdownOut,
    EventReportDetailOut,
    EventReportUpsertIn,
    OdCohortGroupOut,
    OdDepartmentGroupOut,
    OdLettersPreviewOut,
    OdStudentOut,
    UploadResultOut,
)
from core.services.audit import log_activity
from core.services.events import compute_timeline_bucket
from core.services.media_validation import read_uploaded_file_bytes, validate_image_url
from core.services.pdf_documents import (
    compute_attendance_breakdown,
    generate_event_report_pdf,
    generate_od_letters_pdf,
    group_attendees_for_od,
)
from core.services.storage import upload_media_file

router = Router(tags=["OD Letters & Reports"])
IST = ZoneInfo("Asia/Kolkata")


def _can_access_od_or_report(user: Profile, event: Event, perm: str) -> bool:
    if has_event_permission(user, event, perm):
        return True
    if compute_timeline_bucket(event) == "past" and has_permission(user, "attendance.view_all_past"):
        return True
    return False


# ---------------------------------------------------------------------------
# Department-Wise Printable OD Letters
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/od-letters/preview", response=OdLettersPreviewOut, auth=PassiffyJWTAuth())
def preview_od_letters(request, event_id: UUID, department: str | None = None):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community", "created_by"), id=event_id)
    if not (
        _can_access_od_or_report(user, event, "od_letter.generate")
        or has_event_permission(user, event, "event.view_manage")
    ):
        raise HttpError(403, "Missing permission to preview OD letters.")

    groups = group_attendees_for_od(event, department=department)
    total = sum(g["attendee_count"] for g in groups)
    local_start = event.start_at.astimezone(IST)
    venue = "Online" if event.event_mode == "online" else (event.venue or "Campus")

    dept_schemas = [
        OdDepartmentGroupOut(
            department_name=g["department_name"],
            department_slug=g["department_slug"],
            attendee_count=g["attendee_count"],
            cohorts=[
                OdCohortGroupOut(
                    program_level=c["program_level"],
                    year_of_study=c["year_of_study"],
                    cohort_label=c["cohort_label"],
                    students=[OdStudentOut(**s) for s in c["students"]],
                )
                for c in g["cohorts"]
            ],
        )
        for g in groups
    ]

    return OdLettersPreviewOut(
        event_id=event.id,
        event_title=event.title,
        community_name=event.community.name,
        event_date_label=local_start.strftime("%d %b %Y"),
        venue=venue,
        attendance_mode=event.attendance_mode,
        total_attendees=total,
        departments=dept_schemas,
    )


@router.get("/events/{event_id}/od-letters/pdf", auth=PassiffyJWTAuth())
def download_od_letters_pdf(request, event_id: UUID, department: str | None = None):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community", "created_by"), id=event_id)
    if not _can_access_od_or_report(user, event, "od_letter.generate"):
        raise HttpError(403, "Missing permission to generate OD letters.")

    groups = group_attendees_for_od(event, department=department)
    if not groups:
        raise HttpError(400, "No verified attended students available for OD letter generation.")

    pdf_bytes = generate_od_letters_pdf(event, groups, requested_by=user)
    dept_part = f"-{slugify(department)}" if department else "-all-departments"
    filename = f"od-letters-{event.slug}{dept_part}.pdf"
    response = HttpResponse(pdf_bytes, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


# ---------------------------------------------------------------------------
# Guided Post-Event Report Wizard & PDF Export
# ---------------------------------------------------------------------------


@router.get("/events/{event_id}/report", response=EventReportDetailOut, auth=PassiffyJWTAuth())
def get_event_report(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(Event.objects.select_related("community"), id=event_id)
    if not (
        _can_access_od_or_report(user, event, "report.create")
        or has_event_permission(user, event, "event.view_manage")
    ):
        raise HttpError(403, "Missing permission to view event report.")

    report = EventReport.objects.prefetch_related("photos").filter(event_id=event.id).first()
    breakdown = compute_attendance_breakdown(event)

    return EventReportDetailOut(
        id=report.id if report else None,
        event_id=event.id,
        answers_json=report.answers_json if report else {},
        photo_urls=report.get_photo_urls_list() if report else [],
        generated_pdf_url=report.generated_pdf_url if report else None,
        updated_at=report.updated_at if report else None,
        attendance_breakdown=AttendanceBreakdownOut(**breakdown),
    )


@router.put("/events/{event_id}/report", response=EventReportDetailOut, auth=PassiffyJWTAuth())
@require_event_permission("report.create", event_kwarg="event_id")
def upsert_event_report(request, event_id: UUID, payload: EventReportUpsertIn):
    user: Profile = request.auth
    event = get_object_or_404(Event, id=event_id)

    cleaned_photos: list[str] = []
    for raw_url in (payload.photo_urls or [])[:6]:
        validated_url, _ = validate_image_url(
            str(raw_url),
            field_label="Report photo URL",
            allow_data_uri=False,
        )
        if validated_url:
            cleaned_photos.append(validated_url)
    report, _ = EventReport.objects.update_or_create(
        event=event,
        defaults={
            "answers_json": payload.answers_json or {},
            "created_by": user,
        },
    )
    report.sync_photo_urls(cleaned_photos)
    log_activity(
        actor=user,
        action="report.upsert",
        target_type="event",
        target_id=event.id,
        target_label=event.title,
        metadata={"photo_count": len(cleaned_photos)},
    )
    breakdown = compute_attendance_breakdown(event)

    return EventReportDetailOut(
        id=report.id,
        event_id=event.id,
        answers_json=report.answers_json or {},
        photo_urls=report.get_photo_urls_list(),
        generated_pdf_url=report.generated_pdf_url,
        updated_at=report.updated_at,
        attendance_breakdown=AttendanceBreakdownOut(**breakdown),
    )


@router.post("/events/{event_id}/report/upload-photo", response=UploadResultOut, auth=PassiffyJWTAuth())
@require_event_permission("report.create", event_kwarg="event_id")
def upload_report_photo(request, event_id: UUID, file: UploadedFile = File(...)):
    event = get_object_or_404(Event, id=event_id)
    raw_bytes = read_uploaded_file_bytes(
        file,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Report photo",
    )
    url, backend = upload_media_file(
        file_bytes=raw_bytes,
        filename=file.name,
        content_type=file.content_type or "",
        folder=f"reports/{event.id}",
        private=False,
        max_bytes=GENERAL_IMAGE_MAX_BYTES,
        label="Report photo",
        request=request,
    )
    return UploadResultOut(url=url, storage_backend=backend)


@router.get("/events/{event_id}/report/pdf", auth=PassiffyJWTAuth())
def download_event_report_pdf(request, event_id: UUID):
    user: Profile = request.auth
    event = get_object_or_404(
        Event.objects.select_related("community", "created_by", "approver"),
        id=event_id,
    )
    if not _can_access_od_or_report(user, event, "report.create"):
        raise HttpError(403, "Missing permission to export event report PDF.")

    report = EventReport.objects.prefetch_related("photos").filter(event_id=event.id).first()
    breakdown = compute_attendance_breakdown(event)
    pdf_bytes = generate_event_report_pdf(event, report, breakdown)

    if report is not None:
        pdf_url = request.build_absolute_uri(f"/api/events/{event.id}/report/pdf")
        if report.generated_pdf_url != pdf_url:
            report.generated_pdf_url = pdf_url
            report.save(update_fields=["generated_pdf_url", "updated_at"])

    filename = f"event-report-{event.slug}.pdf"
    response = HttpResponse(pdf_bytes, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response
