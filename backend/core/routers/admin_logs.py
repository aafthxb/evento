"""Admin-only Audit Logs API router."""
import csv
import io
import json
from datetime import datetime, timedelta
from math import ceil
from typing import Literal
from uuid import UUID

from django.db.models import Q, QuerySet
from django.http import StreamingHttpResponse
from django.utils import timezone
from ninja import Query, Router
from ninja.errors import HttpError

from config.auth import PassiffyJWTAuth
from config.permissions import require_permission
from core.models import AuditLog
from core.schemas import AuditLogListOut, AuditLogOut
from core.services.security import sanitize_csv_cell

router = Router(tags=["Admin"])

STANDARD_AUDIT_ACTIONS: tuple[str, ...] = (
    "account.bulk_import",
    "account.create",
    "account.delete",
    "bug_report.create",
    "bug_report.status_update",
    "collaborator.invite",
    "collaborator.remove",
    "community.create",
    "community.delete",
    "community.handover",
    "community.update",
    "event.approve",
    "event.complete",
    "event.create",
    "event.delete",
    "event.edit",
    "event.publish",
    "event.reject",
    "event.reopen",
    "event.submit",
    "event.unpublish",
    "event.withdraw",
    "guest.add",
    "guest.approve",
    "guest.checkin",
    "guest.reject",
    "guest.remove",
    "payment.reject",
    "payment.verify",
    "profile.admin_update",
    "role.assign",
    "role.create",
    "role.delete",
    "role.remove",
    "role.update",
    "role.update_assignment",
    "template.update",
)

TIME_RANGE_PRESETS: dict[str, timedelta | None] = {
    "all": None,
    "24h": timedelta(hours=24),
    "1d": timedelta(days=1),
    "7d": timedelta(days=7),
    "10d": timedelta(days=10),
    "30d": timedelta(days=30),
    "90d": timedelta(days=90),
}


def _filter_audit_logs_qs(
    *,
    action: str | None = None,
    actor: str | None = None,
    search: str | None = None,
    time_range: str | None = None,
    days: int | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> tuple[QuerySet[AuditLog], str]:
    """Build filtered AuditLog queryset and normalized range label."""
    qs = AuditLog.objects.select_related("actor").order_by("-created_at")
    range_slug = "all"

    if action and action.strip():
        action_term = action.strip()
        if "." in action_term:
            qs = qs.filter(action__iexact=action_term)
        else:
            qs = qs.filter(
                Q(action__iexact=action_term) | Q(action__istartswith=f"{action_term}.")
            )

    if actor and actor.strip():
        actor_term = actor.strip()
        try:
            actor_uuid = UUID(actor_term)
            qs = qs.filter(actor_id=actor_uuid)
        except ValueError:
            qs = qs.filter(
                Q(actor__email__icontains=actor_term)
                | Q(actor__full_name__icontains=actor_term)
            )

    if search and search.strip():
        term = search.strip()
        qs = qs.filter(
            Q(action__icontains=term)
            | Q(target_type__icontains=term)
            | Q(target_id__icontains=term)
            | Q(target_label__icontains=term)
            | Q(actor__full_name__icontains=term)
            | Q(actor__email__icontains=term)
        )

    if days is not None:
        if days <= 0:
            raise HttpError(400, "days must be a positive integer.")
        qs = qs.filter(created_at__gte=timezone.now() - timedelta(days=days))
        range_slug = f"{days}d"
    elif time_range and time_range.strip():
        key = time_range.strip().lower()
        if key not in TIME_RANGE_PRESETS:
            allowed = ", ".join(TIME_RANGE_PRESETS.keys())
            raise HttpError(400, f"Invalid time_range '{time_range}'. Allowed values: {allowed}.")
        delta = TIME_RANGE_PRESETS[key]
        if delta is not None:
            qs = qs.filter(created_at__gte=timezone.now() - delta)
        range_slug = key

    if since is not None:
        qs = qs.filter(created_at__gte=since)
    if until is not None:
        qs = qs.filter(created_at__lte=until)

    return qs, range_slug


@router.get("/logs", response=AuditLogListOut, auth=PassiffyJWTAuth())
@require_permission("logs.view")
def list_audit_logs(
    request,
    page: int = 1,
    page_size: int = 25,
    action: str | None = None,
    actor: str | None = None,
    search: str | None = None,
    time_range: str | None = None,
    days: int | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
):
    """Return paginated, filterable activity audit logs for users with `logs.view`."""
    safe_page = max(1, page)
    safe_page_size = min(100, max(1, page_size))

    qs, _ = _filter_audit_logs_qs(
        action=action,
        actor=actor,
        search=search,
        time_range=time_range,
        days=days,
        since=since,
        until=until,
    )

    total = qs.count()
    total_pages = max(1, ceil(total / safe_page_size)) if total > 0 else 1
    if safe_page > total_pages:
        safe_page = total_pages
    offset = (safe_page - 1) * safe_page_size

    rows = list(qs[offset : offset + safe_page_size])
    db_actions = set(AuditLog.objects.values_list("action", flat=True).distinct())
    available_actions = sorted(set(STANDARD_AUDIT_ACTIONS) | db_actions)

    items = [
        AuditLogOut(
            id=row.id,
            actor_id=row.actor_id,
            actor_name=row.actor.full_name if row.actor_id else "System",
            actor_email=row.actor.email if row.actor_id else "",
            action=row.action,
            target_type=row.target_type,
            target_id=row.target_id,
            target_label=row.target_label,
            metadata=row.metadata or {},
            created_at=row.created_at,
        )
        for row in rows
    ]

    return AuditLogListOut(
        items=items,
        total=total,
        page=safe_page,
        page_size=safe_page_size,
        total_pages=total_pages,
        available_actions=available_actions,
    )


@router.get("/logs/export", auth=PassiffyJWTAuth())
@require_permission("logs.view")
def export_audit_logs(
    request,
    export_format: Literal["csv", "json"] = Query("csv", alias="format"),
    time_range: str | None = None,
    days: int | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    action: str | None = None,
    actor: str | None = None,
    search: str | None = None,
):
    """Export filtered audit logs as streaming CSV or bounded JSON for users with `logs.view`."""
    qs, range_slug = _filter_audit_logs_qs(
        action=action,
        actor=actor,
        search=search,
        time_range=time_range,
        days=days,
        since=since,
        until=until,
    )

    now = timezone.now()
    date_stamp = now.strftime("%Y%m%d")

    if export_format == "json":
        rows = list(qs[:10000])
        payload = {
            "exported_at": now.isoformat(),
            "time_range": range_slug,
            "total": len(rows),
            "truncated": len(rows) == 10000,
            "items": [
                {
                    "id": str(row.id),
                    "created_at": row.created_at.isoformat(),
                    "actor_id": str(row.actor_id) if row.actor_id else None,
                    "actor_name": row.actor.full_name if row.actor_id else "System",
                    "actor_email": row.actor.email if row.actor_id else "",
                    "action": row.action,
                    "target_type": row.target_type,
                    "target_id": row.target_id,
                    "target_label": row.target_label,
                    "metadata": row.metadata or {},
                }
                for row in rows
            ],
        }
        body = json.dumps(payload, indent=2, ensure_ascii=False)
        from django.http import HttpResponse
        response = HttpResponse(body, content_type="application/json; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="passiffy-audit-logs-{range_slug}-{date_stamp}.json"'
        )
        return response

    def _csv_stream():
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "created_at",
                "actor_name",
                "actor_email",
                "action",
                "target_type",
                "target_id",
                "target_label",
                "metadata",
            ]
        )
        yield buf.getvalue()
        buf.seek(0)
        buf.truncate(0)

        for row in qs.iterator(chunk_size=500):
            writer.writerow(
                [
                    str(row.id),
                    row.created_at.isoformat(),
                    sanitize_csv_cell(row.actor.full_name if row.actor_id else "System"),
                    sanitize_csv_cell(row.actor.email if row.actor_id else ""),
                    sanitize_csv_cell(row.action),
                    sanitize_csv_cell(row.target_type),
                    sanitize_csv_cell(row.target_id),
                    sanitize_csv_cell(row.target_label),
                    sanitize_csv_cell(json.dumps(row.metadata or {}, ensure_ascii=False)),
                ]
            )
            yield buf.getvalue()
            buf.seek(0)
            buf.truncate(0)

    response = StreamingHttpResponse(_csv_stream(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = (
        f'attachment; filename="passiffy-audit-logs-{range_slug}-{date_stamp}.csv"'
    )
    return response
