"""Shared security helpers: HTML sanitization, URL allowlisting, CSV neutralization, rate limiting, and signed private media URLs."""
from __future__ import annotations

import ipaddress
import logging
import re
from typing import Any
from urllib.parse import quote, urlparse

import nh3
from django.conf import settings
from django.core.cache import caches
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from ninja.errors import HttpError

logger = logging.getLogger(__name__)

_RICH_HTML_ALLOWED_TAGS: set[str] = {
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "h2",
    "h3",
    "h4",
    "ul",
    "ol",
    "li",
    "blockquote",
    "hr",
    "a",
    "code",
    "pre",
}
_RICH_HTML_ALLOWED_ATTRS: dict[str, set[str]] = {
    "a": {"href", "title"},
}
_RICH_HTML_URL_SCHEMES: set[str] = {"http", "https", "mailto"}

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_PRIVATE_MEDIA_SIGNER = TimestampSigner(salt="passiffy.private_media.v1")
PRIVATE_MEDIA_URL_MAX_AGE = 600  # 10 minutes


def sanitize_rich_html(html: str | None) -> str:
    """Strictly sanitize TipTap HTML output using nh3 allowlist rules."""
    if not html:
        return ""
    return nh3.clean(
        str(html),
        tags=_RICH_HTML_ALLOWED_TAGS,
        attributes=_RICH_HTML_ALLOWED_ATTRS,
        url_schemes=_RICH_HTML_URL_SCHEMES,
        link_rel="noopener noreferrer",
        strip_comments=True,
    )


def validate_safe_url(
    value: str | None,
    *,
    allow_relative: bool = False,
    allow_mailto: bool = False,
    field_label: str = "URL",
    max_length: int = 500,
) -> str | None:
    """Validate that a URL uses http(s) (or safe single-slash relative path if allowed)."""
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    if len(cleaned) > max_length:
        raise HttpError(400, f"{field_label} must be at most {max_length} characters.")
    if _CONTROL_CHAR_RE.search(cleaned):
        raise HttpError(400, f"Invalid control characters in {field_label}.")

    if allow_relative and cleaned.startswith("/"):
        if cleaned.startswith("//") or cleaned.startswith("/\\"):
            raise HttpError(400, f"Protocol-relative URLs are not allowed for {field_label}.")
        return cleaned

    parsed = urlparse(cleaned)
    allowed_schemes = {"http", "https"}
    if allow_mailto:
        allowed_schemes.add("mailto")
    scheme = (parsed.scheme or "").lower()
    if scheme not in allowed_schemes:
        raise HttpError(
            400,
            f"{field_label} must use an http:// or https:// URL.",
        )
    if scheme in ("http", "https") and not parsed.netloc:
        raise HttpError(400, f"Enter a valid {field_label}.")
    return cleaned


def sanitize_csv_cell(value: Any) -> str:
    """Neutralize spreadsheet formula injection in CSV export cells."""
    text = "" if value is None else str(value)
    if not text:
        return ""
    stripped = text.lstrip(" ")
    if stripped and stripped[0] in _FORMULA_PREFIXES:
        return f"'{text}"
    if text[0] in _FORMULA_PREFIXES:
        return f"'{text}"
    return text


def _is_valid_ip(candidate: str) -> bool:
    try:
        ipaddress.ip_address(candidate)
        return True
    except ValueError:
        return False


def get_client_ip(request) -> str:
    """Extract client IP safely without blindly trusting leftmost X-Forwarded-For."""
    # Vercel sets this header from its edge network and strips spoofed client values.
    vercel_ip = (request.META.get("HTTP_X_VERCEL_FORWARDED_FOR") or "").split(",")[0].strip()
    if vercel_ip and _is_valid_ip(vercel_ip):
        return vercel_ip

    forwarded_for = (request.META.get("HTTP_X_FORWARDED_FOR") or "").strip()
    if forwarded_for:
        hops = [h.strip() for h in forwarded_for.split(",") if h.strip() and _is_valid_ip(h.strip())]
        if hops:
            proxy_count = max(1, int(getattr(settings, "TRUSTED_PROXY_COUNT", 1)))
            idx = max(0, len(hops) - proxy_count)
            return hops[idx]

    remote_addr = (request.META.get("REMOTE_ADDR") or "").strip()
    return remote_addr or "unknown"


def enforce_rate_limit(
    scope: str,
    identifier: str,
    *,
    limit: int,
    window_seconds: int,
    detail: str = "Too many requests. Please wait a moment and try again.",
) -> None:
    """Enforce a fixed-window rate limit using the dedicated 'ratelimit' cache."""
    if not getattr(settings, "RATELIMIT_ENABLED", True):
        return
    try:
        rl_cache = caches["ratelimit"]
    except Exception:
        rl_cache = caches["default"]

    safe_id = (identifier or "anon").strip().lower()[:180]
    key = f"rl:{scope}:{safe_id}"
    rl_cache.add(key, 0, timeout=window_seconds)
    try:
        count = rl_cache.incr(key)
    except ValueError:
        rl_cache.set(key, 1, timeout=window_seconds)
        count = 1
    if count > limit:
        raise HttpError(429, detail)


def sign_private_media_path(object_path: str) -> str:
    """Generate a time-limited HMAC token referencing a private local media object path."""
    cleaned = object_path.lstrip("/").replace("\\", "/")
    return _PRIVATE_MEDIA_SIGNER.sign(cleaned)


def unsign_private_media_token(token: str, max_age: int = PRIVATE_MEDIA_URL_MAX_AGE) -> str | None:
    """Verify a signed private media token and return its relative object path or None."""
    if not token:
        return None
    try:
        return _PRIVATE_MEDIA_SIGNER.unsign(token, max_age=max_age)
    except (BadSignature, SignatureExpired):
        return None


def build_signed_private_media_url(object_path: str, request=None) -> str:
    """Return an expiring backend URL serving a private local media file."""
    token = sign_private_media_path(object_path)
    rel = f"/api/media/private?token={quote(token, safe='')}"
    if request is not None:
        return request.build_absolute_uri(rel)
    return rel
