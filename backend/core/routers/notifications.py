"""Authenticated user notifications API router."""
from datetime import timedelta
from uuid import UUID

from django.db.models import Q
from django.utils import timezone
from ninja import Router
from config.auth import PassiffyJWTAuth

from core.models import Notification
from core.schemas import (
    MessageOut,
    NotificationListOut,
    NotificationOut,
    NotificationReadAllOut,
)

router = Router(tags=["Notifications"])


def _serialize_notification(notification: Notification) -> NotificationOut:
    return NotificationOut(
        id=notification.id,
        title=notification.title,
        message=notification.message,
        kind=notification.kind,
        link=notification.link,
        is_read=notification.is_read,
        created_at=notification.created_at,
    )


@router.get("/notifications", response=NotificationListOut, auth=PassiffyJWTAuth())
def list_notifications(request, limit: int = 20):
    """Return the signed-in user's unread and recent (last 24h) read notifications."""
    safe_limit = min(50, max(1, limit))
    cutoff = timezone.now() - timedelta(days=1)
    qs = (
        Notification.objects.filter(recipient=request.auth)
        .filter(Q(is_read=False) | Q(created_at__gte=cutoff))
        .order_by("-created_at")
    )
    unread_count = qs.filter(is_read=False).count()
    items = [_serialize_notification(item) for item in qs[:safe_limit]]
    return NotificationListOut(items=items, unread_count=unread_count)


@router.post("/notifications/read-all", response=NotificationReadAllOut, auth=PassiffyJWTAuth())
def mark_all_notifications_read(request):
    """Mark all of the signed-in user's unread notifications as read."""
    marked_count = Notification.objects.filter(
        recipient=request.auth,
        is_read=False,
    ).update(is_read=True)
    return NotificationReadAllOut(marked_count=marked_count, unread_count=0)


@router.post(
    "/notifications/{notification_id}/read",
    response={200: NotificationOut, 404: MessageOut},
    auth=PassiffyJWTAuth(),
)
def mark_notification_read(request, notification_id: UUID):
    """Mark a single notification as read (strictly scoped to its recipient)."""
    notification = Notification.objects.filter(
        id=notification_id,
        recipient=request.auth,
    ).first()
    if notification is None:
        return 404, {"detail": "Notification not found."}
    if not notification.is_read:
        notification.is_read = True
        notification.save(update_fields=["is_read"])
    return 200, _serialize_notification(notification)
