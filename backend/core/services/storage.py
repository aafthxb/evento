"""Storage helper supporting Supabase Storage REST API with safe fallbacks."""
import json
import logging
from pathlib import Path
import re
import urllib.error
import urllib.request
from uuid import uuid4

from django.conf import settings
from ninja.errors import HttpError

from config.upload_policy import GENERAL_IMAGE_MAX_BYTES
from core.services.media_validation import (
    ValidatedImage,
    encode_validated_data_uri,
    validate_image_upload,
)
from core.services.security import build_signed_private_media_url

logger = logging.getLogger(__name__)

_BEARER_TOKEN_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]+", re.IGNORECASE)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
_SECRET_KV_RE = re.compile(
    r"(?i)\b(apikey|api_key|service_role_key|authorization|access_token|token)\s*[:=]\s*[^\s,;\"']+"
)


class SupabaseStorageError(HttpError):
    """Structured error raised when a Supabase Storage request fails."""

    def __init__(
        self,
        status_code: int,
        message: str,
        *,
        http_status: int | None = None,
        bucket: str = "",
        object_path: str = "",
        content_type: str = "",
        error_detail: str = "",
        config_hint: str | None = None,
        is_bucket_misconfiguration: bool = False,
    ):
        super().__init__(status_code, message)
        self.http_status = http_status
        self.bucket = bucket
        self.object_path = object_path
        self.content_type = content_type
        self.error_detail = error_detail
        self.config_hint = config_hint
        self.is_bucket_misconfiguration = is_bucket_misconfiguration


def is_supabase_storage_configured() -> bool:
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").strip()
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    return bool(supabase_url and service_key)


def _safe_filename(name: str, extension: str) -> str:
    stem = Path(name or "upload").stem
    cleaned_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._")[:64] or "image"
    return f"{cleaned_stem}{extension}"


def _sanitize_error_text(
    raw_text: str,
    *,
    secrets: tuple[str, ...] = (),
    max_len: int = 300,
) -> str:
    """Extract a readable message and strip any potential API keys or tokens."""
    text = (raw_text or "").strip()
    if text:
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                parts = []
                for key in ("error", "message", "msg"):
                    val = parsed.get(key)
                    if isinstance(val, str) and val.strip():
                        val_clean = val.strip()
                        if val_clean not in parts:
                            parts.append(val_clean)
                if parts:
                    text = " - ".join(parts)
        except (ValueError, TypeError):
            pass

    for secret in secrets:
        s = (secret or "").strip()
        if s and s in text:
            text = text.replace(s, "[REDACTED]")

    text = _BEARER_TOKEN_RE.sub(r"\1[REDACTED]", text)
    text = _JWT_RE.sub("[REDACTED_TOKEN]", text)
    text = _SECRET_KV_RE.sub(r"\1=[REDACTED]", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        text = text[: max_len - 3] + "..."
    return text or "No error detail returned."


def _read_http_error_body(exc: urllib.error.HTTPError, max_bytes: int = 4096) -> str:
    try:
        raw = exc.read(max_bytes)
    except Exception:
        return ""
    if not raw:
        return ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


def _classify_supabase_storage_error(
    *,
    http_status: int,
    error_detail: str,
    content_type: str,
    bucket: str,
) -> tuple[bool, str | None]:
    """Identify whether a 400/404 response looks like bucket/MIME misconfiguration."""
    if http_status not in (400, 404):
        return False, None

    lowered = (error_detail or "").lower()
    if any(
        token in lowered
        for token in ("mime", "content-type", "content type", "not supported", "unsupported")
    ):
        hint = (
            f"Supabase bucket '{bucket}' rejected content type '{content_type}'. "
            f"Ensure '{content_type}' is enabled in the bucket's allowed MIME types."
        )
        return True, hint

    if (
        http_status == 404
        or "bucket" in lowered
        or "not found" in lowered
        or "no such bucket" in lowered
    ):
        hint = (
            f"Supabase bucket '{bucket}' appears missing or misconfigured. "
            "Verify the bucket exists and matches SUPABASE_PUBLIC_BUCKET/SUPABASE_PRIVATE_BUCKET."
        )
        return True, hint

    if http_status == 400:
        hint = (
            f"Supabase bucket '{bucket}' returned 400 for content type '{content_type}'. "
            "Check bucket existence, policies, and allowed MIME types (e.g., image/jpeg, image/png, image/webp)."
        )
        return True, hint

    return False, None


def _build_client_error_message(
    *,
    http_status: int,
    bucket: str,
    sanitized_detail: str,
    config_hint: str | None,
) -> str:
    if getattr(settings, "DEBUG", False):
        base = f"Supabase storage error ({http_status}) for bucket '{bucket}': {sanitized_detail}"
        if config_hint:
            return f"{base} Hint: {config_hint}"
        return base
    if config_hint:
        return f"Supabase storage error ({http_status}). {config_hint}"
    return f"Supabase storage error ({http_status})."


def _upload_to_supabase(
    *,
    file_bytes: bytes,
    object_path: str,
    content_type: str,
    private: bool,
) -> str:
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    anon_key = (getattr(settings, "SUPABASE_ANON_KEY", "") or "").strip()
    # Honors SUPABASE_PRIVATE_BUCKET / SUPABASE_PUBLIC_BUCKET env vars first; keep
    # evento-private / evento-public explicitly set in Render and local .env until migrated.
    bucket = (
        getattr(settings, "SUPABASE_PRIVATE_BUCKET", "passiffy-private")
        if private
        else getattr(settings, "SUPABASE_PUBLIC_BUCKET", "passiffy-public")
    )
    upload_url = f"{supabase_url}/storage/v1/object/{bucket}/{object_path}"
    req = urllib.request.Request(
        upload_url,
        data=file_bytes,
        method="POST",
        headers={
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
            "Content-Type": content_type,
            "x-upsert": "true",
        },
    )
    secrets = (service_key, anon_key)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            if resp.status not in (200, 201):
                raw_body = ""
                try:
                    raw_body = resp.read(4096).decode("utf-8", errors="replace")
                except Exception:
                    pass
                detail = _sanitize_error_text(raw_body, secrets=secrets)
                is_misconfig, hint = _classify_supabase_storage_error(
                    http_status=resp.status,
                    error_detail=detail,
                    content_type=content_type,
                    bucket=bucket,
                )
                logger.error(
                    "Supabase storage upload failed: status=%s bucket=%s object_key=%s content_type=%s detail=%s",
                    resp.status,
                    bucket,
                    object_path,
                    content_type,
                    detail,
                )
                raise SupabaseStorageError(
                    502,
                    _build_client_error_message(
                        http_status=resp.status,
                        bucket=bucket,
                        sanitized_detail=detail,
                        config_hint=hint,
                    ),
                    http_status=resp.status,
                    bucket=bucket,
                    object_path=object_path,
                    content_type=content_type,
                    error_detail=detail,
                    config_hint=hint,
                    is_bucket_misconfiguration=is_misconfig,
                )
    except urllib.error.HTTPError as exc:
        raw_body = _read_http_error_body(exc)
        detail = _sanitize_error_text(raw_body or str(exc.reason or ""), secrets=secrets)
        is_misconfig, hint = _classify_supabase_storage_error(
            http_status=exc.code,
            error_detail=detail,
            content_type=content_type,
            bucket=bucket,
        )
        logger.error(
            "Supabase storage HTTP error: status=%s bucket=%s object_key=%s content_type=%s detail=%s hint=%s",
            exc.code,
            bucket,
            object_path,
            content_type,
            detail,
            hint or "none",
        )
        raise SupabaseStorageError(
            502,
            _build_client_error_message(
                http_status=exc.code,
                bucket=bucket,
                sanitized_detail=detail,
                config_hint=hint,
            ),
            http_status=exc.code,
            bucket=bucket,
            object_path=object_path,
            content_type=content_type,
            error_detail=detail,
            config_hint=hint,
            is_bucket_misconfiguration=is_misconfig,
        )
    except urllib.error.URLError as exc:
        reason = _sanitize_error_text(str(exc.reason or ""), secrets=secrets)
        logger.error(
            "Supabase storage unreachable: bucket=%s object_key=%s content_type=%s reason=%s",
            bucket,
            object_path,
            content_type,
            reason,
        )
        raise SupabaseStorageError(
            502,
            f"Could not reach Supabase storage: {reason}",
            http_status=None,
            bucket=bucket,
            object_path=object_path,
            content_type=content_type,
            error_detail=reason,
        )

    if private:
        # Private bucket path reference; frontend/verifiers can fetch via signed URL or proxy
        return f"{supabase_url}/storage/v1/object/authenticated/{bucket}/{object_path}"
    return f"{supabase_url}/storage/v1/object/public/{bucket}/{object_path}"


def upload_media_file(
    *,
    file_bytes: bytes,
    filename: str,
    content_type: str,
    folder: str,
    private: bool = True,
    max_bytes: int = GENERAL_IMAGE_MAX_BYTES,
    label: str = "Image",
    request=None,
) -> tuple[str, str]:
    """Validate and upload an image file.

    Returns (url, storage_backend) where storage_backend is 'supabase' or 'local'.
    """
    validated = validate_image_upload(
        file_bytes,
        content_type=content_type,
        filename=filename,
        max_bytes=max_bytes,
        label=label,
    )

    safe_name = _safe_filename(filename, validated.extension)
    unique_name = f"{uuid4().hex[:12]}_{safe_name}"
    object_path = f"{folder.strip('/')}/{unique_name}"

    if is_supabase_storage_configured():
        url = _upload_to_supabase(
            file_bytes=validated.raw_bytes,
            object_path=object_path,
            content_type=validated.content_type,
            private=private,
        )
        return url, "supabase"

    # Safe local/dev fallback under MEDIA_ROOT
    media_root = Path(settings.MEDIA_ROOT)
    target_path = media_root / object_path
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_bytes(validated.raw_bytes)

    if private:
        return build_signed_private_media_url(object_path, request=request), "local"

    relative_url = f"{settings.MEDIA_URL.rstrip('/')}/{object_path}"
    if request is not None:
        return request.build_absolute_uri(relative_url), "local"
    return relative_url, "local"


def create_supabase_signed_url(bucket: str, object_path: str, expires_in: int = 600) -> str | None:
    """Generate a short-lived signed URL for a Supabase private bucket object."""
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    if not supabase_url or not service_key:
        return None
    sign_endpoint = f"{supabase_url}/storage/v1/object/sign/{bucket}/{object_path.lstrip('/')}"
    req = urllib.request.Request(
        sign_endpoint,
        data=json.dumps({"expiresIn": expires_in}).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {service_key}",
            "apikey": service_key,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            if resp.status not in (200, 201):
                return None
            payload = json.loads(resp.read(8192).decode("utf-8", errors="replace"))
            signed_path = payload.get("signedURL") or payload.get("signedUrl")
            if isinstance(signed_path, str) and signed_path.startswith("/"):
                return f"{supabase_url}/storage/v1{signed_path}" if not signed_path.startswith("/storage/v1/") else f"{supabase_url}{signed_path}"
    except Exception:
        logger.warning("Failed to create Supabase signed URL for %s/%s", bucket, object_path)
    return None


def resolve_private_media_url(stored_url: str | None, request=None) -> str | None:
    """Convert stored private media reference into an expiring signed URL."""
    if not stored_url:
        return None
    cleaned = stored_url.strip()
    if not cleaned:
        return None
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    private_bucket = getattr(settings, "SUPABASE_PRIVATE_BUCKET", "passiffy-private")
    auth_prefix = f"{supabase_url}/storage/v1/object/authenticated/{private_bucket}/" if supabase_url else ""
    if auth_prefix and cleaned.startswith(auth_prefix):
        obj_path = cleaned[len(auth_prefix):]
        signed = create_supabase_signed_url(private_bucket, obj_path)
        return signed or cleaned
    media_prefix = (getattr(settings, "MEDIA_URL", "/media/") or "/media/").rstrip("/") + "/"
    if "/media/payments/" in cleaned or "/media/bug-reports/" in cleaned:
        idx = cleaned.find(media_prefix)
        if idx >= 0:
            obj_path = cleaned[idx + len(media_prefix):]
            return build_signed_private_media_url(obj_path, request=request)
    return cleaned


def persist_profile_avatar(
    *,
    user_id,
    validated: ValidatedImage,
    filename: str = "avatar",
    allow_db_fallback: bool | None = None,
) -> tuple[str, str]:
    """Persist a validated profile avatar permanently.

    Stores in Supabase public object storage when configured; otherwise stores
    the canonical validated base64 data URI directly in the database so avatars
    work reliably even when `DEBUG=False` and no object storage is configured.

    When Supabase returns HTTP 400/404 due to bucket misconfiguration (missing
    bucket or disallowed MIME type such as `image/webp`) and
    `SUPABASE_AVATAR_DB_FALLBACK` is enabled (or `allow_db_fallback=True`), logs
    the sanitized diagnostics and falls back to storing the validated data URI
    so avatars do not stay permanently broken while debugging bucket policies.
    """
    if is_supabase_storage_configured():
        safe_name = _safe_filename(filename, validated.extension)
        unique_name = f"{uuid4().hex[:12]}_{safe_name}"
        object_path = f"avatars/{user_id}/{unique_name}"
        try:
            url = _upload_to_supabase(
                file_bytes=validated.raw_bytes,
                object_path=object_path,
                content_type=validated.content_type,
                private=False,
            )
            return url, "supabase"
        except SupabaseStorageError as exc:
            fallback_enabled = (
                bool(getattr(settings, "SUPABASE_AVATAR_DB_FALLBACK", True))
                if allow_db_fallback is None
                else bool(allow_db_fallback)
            )
            if (
                fallback_enabled
                and exc.http_status in (400, 404)
                and exc.is_bucket_misconfiguration
            ):
                logger.warning(
                    "Avatar upload falling back to database data URI after Supabase %s "
                    "(user_id=%s bucket=%s object_key=%s content_type=%s detail=%s hint=%s)",
                    exc.http_status,
                    user_id,
                    exc.bucket,
                    exc.object_path or object_path,
                    validated.content_type,
                    exc.error_detail,
                    exc.config_hint or "none",
                )
                return encode_validated_data_uri(validated), "database"
            raise

    return encode_validated_data_uri(validated), "database"
