"""Admin-only Audit Logs API router."""
from math import ceil
from uuid import UUID

from django.db.models import Q
from ninja import Router
from ninja_jwt.authentication import JWTAuth

from config.permissions import require_permission
from core.models import AuditLog
from core.schemas import AuditLogListOut, AuditLogOut

router = Router(tags=["Admin"])

STANDARD_AUDIT_ACTIONS: tuple[str, ...] = (
    "account.create",
    "account.bulk_import",
    "account.delete",
    "profile.admin_update",
    "role.assign",
    "role.remove",
    "role.create",
    "role.update",
    "role.delete",
    "event.create",
    "event.edit",
    "event.submit",
    "event.publish",
    "event.approve",
    "event.reject",
    "event.complete",
    "event.delete",
    "collaborator.invite",
    "collaborator.remove",
    "community.create",
    "community.update",
    "community.handover",
    "payment.verify",
    "payment.reject",
    "guest.add",
    "guest.approve",
    "guest.reject",
    "guest.checkin",
    "guest.remove",
    "template.update",
)


@router.get("/logs", response=AuditLogListOut, auth=JWTAuth())
@require_permission("logs.view")
def list_audit_logs(
    request,
    page: int = 1,
    page_size: int = 25,
    action: str | None = None,
    actor: str | None = None,
    search: str | None = None,
):
    """Return paginated, filterable activity audit logs for users with `logs.view`."""
    safe_page = max(1, page)
    safe_page_size = min(100, max(1, page_size))

    qs = AuditLog.objects.select_related("actor").order_by("-created_at")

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
