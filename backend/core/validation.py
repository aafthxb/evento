"""Shared email and Indian mobile phone validation/normalization helpers."""
import re

_EMAIL_BASIC_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")
_DOMAIN_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_TLD_RE = re.compile(r"^(?:[a-z]{2,}|xn--[a-z0-9]{2,})$")

_PHONE_STRIP_RE = re.compile(r"[\s\-()]")
_INDIAN_MOBILE_RE = re.compile(r"^(?:\+91|91|0)?([6-9]\d{9})$")


def normalize_email(value: str | None) -> str:
    """Trim whitespace and lowercase an email string."""
    return (value or "").strip().lower()


def is_valid_email(value: str | None) -> bool:
    """Return True if value matches strict email format rules."""
    normalized = normalize_email(value)
    if not normalized or len(normalized) > 254:
        return False
    if ".." in normalized:
        return False
    if not _EMAIL_BASIC_RE.match(normalized):
        return False

    parts = normalized.split("@")
    if len(parts) != 2:
        return False

    local, domain = parts
    if not local or len(local) > 64 or local.startswith(".") or local.endswith("."):
        return False
    if not domain or domain.startswith(".") or domain.endswith("."):
        return False

    labels = domain.split(".")
    if len(labels) < 2:
        return False

    for label in labels:
        if not _DOMAIN_LABEL_RE.match(label):
            return False

    return bool(_TLD_RE.match(labels[-1]))


def validate_email_address(value: str | None) -> str:
    """Validate and normalize an email address, raising ValueError on invalid input."""
    normalized = normalize_email(value)
    if not normalized:
        raise ValueError("Email address is required.")
    if not is_valid_email(normalized):
        raise ValueError("Enter a valid email address (e.g. name@campus.edu).")
    return normalized


def _strip_phone_formatting(value: str | None) -> str:
    return _PHONE_STRIP_RE.sub("", (value or "").strip())


def is_valid_phone(value: str | None) -> bool:
    """Return True if value is a valid Indian mobile number."""
    stripped = _strip_phone_formatting(value)
    if not stripped:
        return False
    return bool(_INDIAN_MOBILE_RE.match(stripped))


def normalize_phone(value: str | None) -> str:
    """Normalize a valid Indian mobile number to +91XXXXXXXXXX format."""
    stripped = _strip_phone_formatting(value)
    match = _INDIAN_MOBILE_RE.match(stripped)
    if match:
        return f"+91{match.group(1)}"
    return (value or "").strip()


def validate_indian_phone(value: str | None) -> str:
    """Validate and normalize an Indian mobile number, raising ValueError on invalid input."""
    if not (value or "").strip():
        raise ValueError("Phone number is required.")
    stripped = _strip_phone_formatting(value)
    match = _INDIAN_MOBILE_RE.match(stripped)
    if not match:
        raise ValueError(
            "Enter a valid 10-digit Indian mobile number (e.g. 9847000000 or +91 98470 00000)."
        )
    return f"+91{match.group(1)}"
