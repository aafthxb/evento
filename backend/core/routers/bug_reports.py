"""Bug report submission (public/authenticated) and admin triage API router."""
import json
from math import ceil
from uuid import UUID

from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db.models import Q
from django.shortcuts import get_object_or_404
from ninja import Router
from ninja.errors import HttpError
from ninja_jwt.authentication import JWTAuth

from config.permissions import is_admin
from config.upload_policy import BUG_REPORT_SCREENSHOT_MAX_BYTES
from core.models import BugReport, BugReportCategory, BugReportStatus, Profile
from core.schemas import BugReportListOut, BugReportOut, BugReportStatusUpdateIn
from core.services.audit import log_activity
from core.services.media_validation import read_uploaded_file_bytes
from core.services.storage import upload_media_file

router = Router(tags=["Bug Reports"])

BUG_REPORT_RATE_LIMIT_MAX = 5
BUG_REPORT_RATE_LIMIT_WINDOW_SECONDS = 600


def _try_optional_jwt(request) -> Profile | None:
    """Resolve authenticated user if a valid Bearer token is present, without blocking guests."""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    authenticator = JWTAuth()
    try:
        user = authenticator(request)
        if user and getattr(user, "is_authenticated", False):
            return user
    except Exception:
        return None
    return None


def _get_client_ip(request) -> str:
    forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if forwarded_for:
        first_ip = forwarded_for.split(",")[0].strip()
        if first_ip:
            return first_ip
    remote_addr = (request.META.get("REMOTE_ADDR") or "").strip()
    return remote_addr or "unknown"


def _enforce_rate_limit(ip: str) -> None:
    key = f"bug_report_rl:{ip}"
    cache.add(key, 0, timeout=BUG_REPORT_RATE_LIMIT_WINDOW_SECONDS)
    try:
        count = cache.incr(key)
    except ValueError:
        cache.set(key, 1, timeout=BUG_REPORT_RATE_LIMIT_WINDOW_SECONDS)
        count = 1
    if count > BUG_REPORT_RATE_LIMIT_MAX:
        raise HttpError(
            429,
            "Too many bug reports submitted recently. Please wait a few minutes and try again.",
        )


def _serialize_bug_report(report: BugReport) -> BugReportOut:
    return BugReportOut(
        id=report.id,
        reporter_id=report.reporter_id,
        reporter_name=report.reporter.full_name if report.reporter_id else None,
        reporter_email=report.reporter_email or (report.reporter.email if report.reporter_id else ""),
        category=report.category,
        title=report.title,
        description=report.description,
        page_url=report.page_url or "",
        user_agent=report.user_agent or "",
        screenshot_url=report.screenshot_url,
        status=report.status,
        created_at=report.created_at,
        updated_at=report.updated_at,
    )


def _extract_payload(request) -> tuple[dict, object | None]:
    content_type = (request.content_type or "").lower()
    if "application/json" in content_type:
        try:
            raw = json.loads(request.body.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            raise HttpError(400, "Invalid JSON payload.")
        if not isinstance(raw, dict):
            raise HttpError(400, "JSON body must be an object.")
        return raw, None

    data = {k: v for k, v in request.POST.items()}
    screenshot = request.FILES.get("screenshot")
    return data, screenshot


@router.post("/bug-reports", response={201: BugReportOut}, auth=None)
def create_bug_report(request):
    """Submit a bug report as either a guest or an authenticated user."""
    data, screenshot = _extract_payload(request)

    # Reject filled honeypot fields before creating any record
    honeypot_val = str(data.get("website") or data.get("honeypot") or "").strip()
    if honeypot_val:
        raise HttpError(400, "Invalid submission.")

    _enforce_rate_limit(_get_client_ip(request))

    raw_category = str(data.get("category") or "").strip().lower()
    if not raw_category:
        category = BugReportCategory.OTHER
    elif raw_category in BugReportCategory.values:
        category = raw_category
    else:
        allowed = ", ".join(BugReportCategory.values)
        raise HttpError(400, f"Invalid category. Allowed values: {allowed}.")

    title = str(data.get("title") or "").strip()
    if len(title) < 3 or len(title) > 160:
        raise HttpError(400, "Title must be between 3 and 160 characters.")

    description = str(data.get("description") or "").strip()
    if len(description) < 10 or len(description) > 5000:
        raise HttpError(400, "Description must be between 10 and 5000 characters.")

    reporter_email = str(data.get("reporter_email") or "").strip().lower()
    if reporter_email:
        if len(reporter_email) > 254:
            raise HttpError(400, "Enter a valid email address.")
        try:
            validate_email(reporter_email)
        except DjangoValidationError:
            raise HttpError(400, "Enter a valid email address.")

    page_url = str(data.get("page_url") or "").strip()
    if page_url:
        if page_url.lower().startswith("javascript:"):
            raise HttpError(400, "Invalid page URL.")
        if len(page_url) > 500:
            raise HttpError(400, "Page URL must be 500 characters or fewer.")

    user_agent = str(data.get("user_agent") or "").strip()
    if not user_agent:
        user_agent = (request.META.get("HTTP_USER_AGENT") or "").strip()
    user_agent = user_agent[:500]

    screenshot_url: str | None = None
    if screenshot is not None:
        file_bytes = read_uploaded_file_bytes(
            screenshot,
            max_bytes=BUG_REPORT_SCREENSHOT_MAX_BYTES,
            label="Screenshot",
        )
        screenshot_url, _ = upload_media_file(
            file_bytes=file_bytes,
            filename=getattr(screenshot, "name", None) or "screenshot",
            content_type=getattr(screenshot, "content_type", None) or "",
            folder="bug-reports",
            private=False,
            max_bytes=BUG_REPORT_SCREENSHOT_MAX_BYTES,
            label="Screenshot",
            request=request,
        )

    reporter = _try_optional_jwt(request)
    if reporter is not None and not reporter_email:
        reporter_email = reporter.email

    report = BugReport.objects.create(
        reporter=reporter,
        reporter_email=reporter_email,
        category=category,
        title=title,
        description=description,
        page_url=page_url,
        user_agent=user_agent,
        screenshot_url=screenshot_url,
        status=BugReportStatus.OPEN,
    )

    log_activity(
        actor=reporter,
        action="bug_report.create",
        target_type="bug_report",
        target_id=report.id,
        target_label=report.title,
        metadata={
            "category": report.category,
            "is_guest": reporter is None,
            "reporter_email": report.reporter_email,
        },
    )

    return 201, _serialize_bug_report(report)


@router.get("/bug-reports", response=BugReportListOut, auth=JWTAuth())
def list_bug_reports(
    request,
    page: int = 1,
    page_size: int = 25,
    status: str | None = None,
    category: str | None = None,
    search: str | None = None,
):
    """List submitted bug reports (admin / super_admin only)."""
    if not is_admin(request.auth):
        raise HttpError(403, "Admin access is required to view bug reports.")

    qs = BugReport.objects.select_related("reporter").order_by("-created_at")

    if status and status.strip():
        st = status.strip().lower()
        if st not in BugReportStatus.values:
            allowed = ", ".join(BugReportStatus.values)
            raise HttpError(400, f"Invalid status filter. Allowed values: {allowed}.")
        qs = qs.filter(status=st)

    if category and category.strip():
        cat = category.strip().lower()
        if cat not in BugReportCategory.values:
            allowed = ", ".join(BugReportCategory.values)
            raise HttpError(400, f"Invalid category filter. Allowed values: {allowed}.")
        qs = qs.filter(category=cat)

    if search and search.strip():
        term = search.strip()
        qs = qs.filter(
            Q(title__icontains=term)
            | Q(description__icontains=term)
            | Q(reporter_email__icontains=term)
            | Q(reporter__full_name__icontains=term)
            | Q(reporter__email__icontains=term)
            | Q(page_url__icontains=term)
        )

    safe_page = max(1, page)
    safe_page_size = min(100, max(1, page_size))

    total = qs.count()
    total_pages = max(1, ceil(total / safe_page_size)) if total > 0 else 1
    if safe_page > total_pages:
        safe_page = total_pages
    offset = (safe_page - 1) * safe_page_size

    rows = list(qs[offset : offset + safe_page_size])
    return BugReportListOut(
        items=[_serialize_bug_report(row) for row in rows],
        total=total,
        page=safe_page,
        page_size=safe_page_size,
        total_pages=total_pages,
    )


@router.patch("/bug-reports/{report_id}", response=BugReportOut, auth=JWTAuth())
def update_bug_report_status(
    request,
    report_id: UUID,
    payload: BugReportStatusUpdateIn,
):
    """Update a bug report's status (admin / super_admin only)."""
    if not is_admin(request.auth):
        raise HttpError(403, "Admin access is required to update bug reports.")

    report = get_object_or_404(BugReport.objects.select_related("reporter"), id=report_id)
    old_status = report.status
    report.status = payload.status
    report.save(update_fields=["status", "updated_at"])

    log_activity(
        actor=request.auth,
        action="bug_report.status_update",
        target_type="bug_report",
        target_id=report.id,
        target_label=report.title,
        metadata={
            "old_status": old_status,
            "new_status": report.status,
        },
    )

    return _serialize_bug_report(report)
