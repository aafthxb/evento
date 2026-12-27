"""Lightweight activity audit logging helper for Passiffy."""
import logging
from typing import Any

from core.models import AuditLog, Profile

logger = logging.getLogger(__name__)


def log_activity(
    *,
    actor: Profile | None,
    action: str,
    target_type: str,
    target_id: Any = "",
    target_label: str = "",
    metadata: dict[str, Any] | None = None,
) -> AuditLog | None:
    """Persist an AuditLog entry without interrupting the caller on logging failures."""
    try:
        actor_obj = (
            actor
            if actor is not None and getattr(actor, "is_authenticated", False)
            else None
        )
        return AuditLog.objects.create(
            actor=actor_obj,
            action=(action or "").strip()[:80],
            target_type=(target_type or "").strip()[:60],
            target_id=str(target_id or "")[:120],
            target_label=str(target_label or "")[:255],
            metadata=metadata if isinstance(metadata, dict) else {},
        )
    except Exception:
        logger.exception(
            "Failed to record audit log for action=%s target_type=%s target_id=%s",
            action,
            target_type,
            target_id,
        )
        return None
