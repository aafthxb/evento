"""Lightweight in-app notification creation helpers for Passiffy."""
import logging

from core.models import Event, Notification, NotificationKind, Profile

logger = logging.getLogger(__name__)


def create_notification(
    *,
    recipient: Profile | None,
    title: str,
    message: str,
    kind: str = NotificationKind.GENERAL,
    link: str = "",
) -> Notification | None:
    """Persist a Notification without interrupting the caller on unexpected failures."""
    if recipient is None or not getattr(recipient, "pk", None):
        return None
    try:
        return Notification.objects.create(
            recipient=recipient,
            title=(title or "").strip()[:160],
            message=(message or "").strip(),
            kind=kind,
            link=(link or "").strip()[:300],
        )
    except Exception:
        logger.exception(
            "Failed to create notification for recipient_id=%s kind=%s title=%s",
            getattr(recipient, "pk", None),
            kind,
            title,
        )
        return None


def notify_event_approved(event: Event, notes: str = "") -> Notification | None:
    """Notify the event creator that their event approval request was accepted."""
    cleaned_notes = (notes or "").strip()
    if cleaned_notes:
        message = f"'{event.title}' has been approved and is now live. Note: {cleaned_notes}"
    else:
        message = f"'{event.title}' has been approved and is now live."
    return create_notification(
        recipient=event.created_by,
        title="Event Approved",
        message=message,
        kind=NotificationKind.EVENT_APPROVED,
        link=f"/manage/{event.slug}",
    )


def notify_event_rejected(event: Event, notes: str = "") -> Notification | None:
    """Notify the event creator that their event approval request was rejected."""
    cleaned_notes = (notes or "").strip()
    if cleaned_notes:
        message = f"'{event.title}' was rejected: {cleaned_notes}"
    else:
        message = f"'{event.title}' was rejected. Review the event details and resubmit when ready."
    return create_notification(
        recipient=event.created_by,
        title="Event Rejected",
        message=message,
        kind=NotificationKind.EVENT_REJECTED,
        link=f"/manage/{event.slug}",
    )


def notify_event_pending_approval(event: Event, submitter: Profile) -> Notification | None:
    """Notify the assigned approver when an event is submitted for approval."""
    if not event.approver_id or event.approver_id == submitter.id:
        return None
    return create_notification(
        recipient=event.approver,
        title="Event Approval Requested",
        message=f"'{event.title}' by {submitter.full_name} is awaiting your approval.",
        kind=NotificationKind.EVENT_PENDING_APPROVAL,
        link=f"/manage/{event.slug}",
    )
