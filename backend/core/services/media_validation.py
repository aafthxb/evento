"""Reusable image upload, base64 data-URI, and image URL validation helpers."""
from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
import re

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import URLValidator
from ninja.errors import HttpError
from PIL import Image, UnidentifiedImageError

from config.upload_policy import (
    ALLOWED_IMAGE_CONTENT_TYPE_SET,
    ALLOWED_IMAGE_EXTENSIONS,
    ALLOWED_IMAGE_FORMAT_LABEL,
    ALLOWED_IMAGE_PILLOW_FORMATS,
    AVATAR_IMAGE_MAX_BYTES,
    GENERAL_IMAGE_MAX_BYTES,
    MAX_IMAGE_DIMENSION_PX,
    MAX_IMAGE_PIXELS,
    MAX_IMAGE_URL_LENGTH,
    MIME_TO_EXTENSION,
)

_DATA_URI_RE = re.compile(
    r"^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$",
    re.IGNORECASE,
)
_BLOCKED_MARKUP_PREFIXES = (
    b"<svg",
    b"<?xml",
    b"<!doctype",
    b"<html",
    b"<script",
)
_URL_VALIDATOR = URLValidator(schemes=["http", "https"])


@dataclass(frozen=True)
class ValidatedImage:
    """Verified image payload and canonical metadata."""

    raw_bytes: bytes
    content_type: str
    extension: str
    width: int
    height: int


def format_byte_limit(max_bytes: int) -> str:
    if max_bytes >= 1024 * 1024 and max_bytes % (1024 * 1024) == 0:
        return f"{max_bytes // (1024 * 1024)} MB"
    if max_bytes >= 1024 and max_bytes % 1024 == 0:
        return f"{max_bytes // 1024} KB"
    return f"{max_bytes} bytes"


def read_uploaded_file_bytes(
    uploaded_file,
    *,
    max_bytes: int = GENERAL_IMAGE_MAX_BYTES,
    label: str = "Image",
) -> bytes:
    """Read an uploaded file safely without buffering unbounded payloads in memory."""
    declared_size = getattr(uploaded_file, "size", None)
    if isinstance(declared_size, int) and declared_size > max_bytes:
        raise HttpError(
            413,
            f"{label} exceeds the {format_byte_limit(max_bytes)} maximum size limit.",
        )

    data = uploaded_file.read(max_bytes + 1)
    if not data:
        raise HttpError(400, f"{label} file is empty.")
    if len(data) > max_bytes:
        raise HttpError(
            413,
            f"{label} exceeds the {format_byte_limit(max_bytes)} maximum size limit.",
        )
    return data


def _has_valid_magic_bytes(raw: bytes) -> bool:
    leading = raw[:64].lstrip().lower()
    if any(leading.startswith(prefix) for prefix in _BLOCKED_MARKUP_PREFIXES):
        return False

    if raw[:3] == b"\xff\xd8\xff":
        return True
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return True
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return True
    return False


def validate_image_upload(
    file_bytes: bytes,
    *,
    content_type: str | None = None,
    filename: str | None = None,
    max_bytes: int = GENERAL_IMAGE_MAX_BYTES,
    label: str = "Image",
) -> ValidatedImage:
    """Validate uploaded image bytes against the site-wide upload policy.

    Checks: non-empty, max byte cap (413), declared MIME type, filename extension
    (when present), magic bytes (rejecting SVG/HTML/XML/EXE disguises), and full
    Pillow decode verification (`verify()` + `load()`).
    """
    if not file_bytes:
        raise HttpError(400, f"{label} file is empty.")

    if len(file_bytes) > max_bytes:
        raise HttpError(
            413,
            f"{label} exceeds the {format_byte_limit(max_bytes)} maximum size limit.",
        )

    if content_type is not None and content_type.strip():
        declared_ct = content_type.split(";")[0].strip().lower()
        if declared_ct not in ALLOWED_IMAGE_CONTENT_TYPE_SET:
            raise HttpError(
                400,
                f"Unsupported {label.lower()} format. Allowed formats: {ALLOWED_IMAGE_FORMAT_LABEL}.",
            )

    if filename:
        suffix = Path(filename).suffix.lower()
        if suffix and suffix not in ALLOWED_IMAGE_EXTENSIONS:
            raise HttpError(
                400,
                f"Unsupported {label.lower()} format. Allowed formats: {ALLOWED_IMAGE_FORMAT_LABEL}.",
            )

    if not _has_valid_magic_bytes(file_bytes):
        raise HttpError(
            400,
            f"Invalid or unsupported {label.lower()} file. Allowed formats: {ALLOWED_IMAGE_FORMAT_LABEL}.",
        )

    previous_max_pixels = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        with Image.open(BytesIO(file_bytes)) as img:
            fmt = (img.format or "").upper()
            if fmt not in ALLOWED_IMAGE_PILLOW_FORMATS:
                raise HttpError(
                    400,
                    f"Unsupported {label.lower()} format. Allowed formats: {ALLOWED_IMAGE_FORMAT_LABEL}.",
                )
            width, height = img.size
            if (
                width <= 0
                or height <= 0
                or width > MAX_IMAGE_DIMENSION_PX
                or height > MAX_IMAGE_DIMENSION_PX
                or (width * height) > MAX_IMAGE_PIXELS
            ):
                raise HttpError(
                    400,
                    f"{label} dimensions exceed the allowed maximum ({MAX_IMAGE_DIMENSION_PX}px per side).",
                )
            img.verify()

        # Re-open and decode pixel data to catch truncated or corrupt streams.
        with Image.open(BytesIO(file_bytes)) as decoded:
            decoded.load()
            detected_ct = ALLOWED_IMAGE_PILLOW_FORMATS[fmt]
            extension = MIME_TO_EXTENSION[detected_ct]
    except HttpError:
        raise
    except (
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        ValueError,
        Image.DecompressionBombError,
    ):
        raise HttpError(
            400,
            f"Corrupt or unreadable {label.lower()} file. Please upload a valid {ALLOWED_IMAGE_FORMAT_LABEL} image.",
        )
    finally:
        Image.MAX_IMAGE_PIXELS = previous_max_pixels

    return ValidatedImage(
        raw_bytes=file_bytes,
        content_type=detected_ct,
        extension=extension,
        width=width,
        height=height,
    )


def encode_validated_data_uri(validated: ValidatedImage) -> str:
    """Encode a validated image as a canonical base64 data URI."""
    encoded = base64.b64encode(validated.raw_bytes).decode("ascii")
    return f"data:{validated.content_type};base64,{encoded}"


def validate_avatar_data_uri(
    data_uri: str,
    *,
    max_bytes: int = AVATAR_IMAGE_MAX_BYTES,
    label: str = "Profile photo",
) -> ValidatedImage:
    """Validate a base64 `data:image/(jpeg|png|webp);base64,...` URI and verify its bytes."""
    match = _DATA_URI_RE.match((data_uri or "").strip())
    if not match:
        raise HttpError(
            400,
            f"Unsupported {label.lower()} format. Allowed formats: {ALLOWED_IMAGE_FORMAT_LABEL}.",
        )

    declared_mime = match.group(1).lower()
    b64_compact = re.sub(r"\s+", "", match.group(2))
    if not b64_compact:
        raise HttpError(400, f"{label} file is empty.")

    max_b64_len = ((max_bytes + 2) // 3) * 4
    if len(b64_compact) > max_b64_len:
        raise HttpError(
            413,
            f"{label} exceeds the {format_byte_limit(max_bytes)} maximum size limit.",
        )

    try:
        raw_bytes = base64.b64decode(b64_compact, validate=True)
    except (binascii.Error, ValueError):
        raise HttpError(400, f"Invalid base64 {label.lower()} data.")

    return validate_image_upload(
        raw_bytes,
        content_type=declared_mime,
        max_bytes=max_bytes,
        label=label,
    )


def validate_image_url(
    value: str | None,
    *,
    field_label: str = "Image URL",
    allow_data_uri: bool = False,
    max_bytes: int = AVATAR_IMAGE_MAX_BYTES,
) -> tuple[str | None, ValidatedImage | None]:
    """Validate an image URL (HTTP/HTTPS) or optional validated base64 image data URI.

    Returns `(normalized_url, validated_image_or_none)`.
    """
    if value is None:
        return None, None
    cleaned = value.strip()
    if not cleaned:
        return None, None

    if cleaned.lower().startswith("data:"):
        if not allow_data_uri:
            raise HttpError(400, f"{field_label} must be a valid HTTP(S) URL.")
        validated = validate_avatar_data_uri(
            cleaned,
            max_bytes=max_bytes,
            label=field_label,
        )
        return encode_validated_data_uri(validated), validated

    if len(cleaned) > MAX_IMAGE_URL_LENGTH:
        raise HttpError(
            400,
            f"{field_label} must be at most {MAX_IMAGE_URL_LENGTH} characters.",
        )

    try:
        _URL_VALIDATOR(cleaned)
    except DjangoValidationError:
        raise HttpError(400, f"Enter a valid HTTP(S) URL for {field_label}.")

    return cleaned, None
