"""Canonical site-wide image upload validation policy constants.

Mirrored in `frontend/src/lib/uploadPolicy.ts` so UI hints, client checks,
and API enforcement stay strictly synchronized.
"""

ALLOWED_IMAGE_CONTENT_TYPES: tuple[str, ...] = (
    "image/jpeg",
    "image/png",
    "image/webp",
)
ALLOWED_IMAGE_CONTENT_TYPE_SET: frozenset[str] = frozenset(ALLOWED_IMAGE_CONTENT_TYPES)

ALLOWED_IMAGE_EXTENSIONS: tuple[str, ...] = (".jpg", ".jpeg", ".png", ".webp")

ALLOWED_IMAGE_PILLOW_FORMATS: dict[str, str] = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
}

MIME_TO_EXTENSION: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}

# Byte size caps (raw image bytes; decoded bytes for base64 data URIs)
GENERAL_IMAGE_MAX_BYTES: int = 1 * 1024 * 1024  # 1 MB
AVATAR_IMAGE_MAX_BYTES: int = 512 * 1024  # 512 KB
BUG_REPORT_SCREENSHOT_MAX_BYTES: int = 5 * 1024 * 1024  # 5 MB

# Pixel & URL safety limits
MAX_IMAGE_DIMENSION_PX: int = 8192
MAX_IMAGE_PIXELS: int = 25_000_000
MAX_IMAGE_URL_LENGTH: int = 500

# Human-readable labels shared in error messages
ALLOWED_IMAGE_FORMAT_LABEL: str = "JPEG, PNG, or WebP"
GENERAL_IMAGE_MAX_LABEL: str = "1 MB"
AVATAR_IMAGE_MAX_LABEL: str = "512 KB"
BUG_REPORT_SCREENSHOT_MAX_LABEL: str = "5 MB"
