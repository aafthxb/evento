"""Storage helper supporting Supabase Storage REST API with safe fallbacks."""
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


def is_supabase_storage_configured() -> bool:
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").strip()
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    return bool(supabase_url and service_key)


def _safe_filename(name: str, extension: str) -> str:
    stem = Path(name or "upload").stem
    cleaned_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._")[:64] or "image"
    return f"{cleaned_stem}{extension}"


def _upload_to_supabase(
    *,
    file_bytes: bytes,
    object_path: str,
    content_type: str,
    private: bool,
) -> str:
    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").rstrip("/")
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    bucket = (
        getattr(settings, "SUPABASE_PRIVATE_BUCKET", "evento-private")
        if private
        else getattr(settings, "SUPABASE_PUBLIC_BUCKET", "evento-public")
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
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            if resp.status not in (200, 201):
                raise HttpError(502, "Supabase storage upload failed.")
    except urllib.error.HTTPError as exc:
        raise HttpError(502, f"Supabase storage error ({exc.code}).")
    except urllib.error.URLError as exc:
        raise HttpError(502, f"Could not reach Supabase storage: {exc.reason}")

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

    relative_url = f"{settings.MEDIA_URL.rstrip('/')}/{object_path}"
    if request is not None:
        return request.build_absolute_uri(relative_url), "local"
    return relative_url, "local"


def persist_profile_avatar(
    *,
    user_id,
    validated: ValidatedImage,
    filename: str = "avatar",
) -> tuple[str, str]:
    """Persist a validated profile avatar permanently.

    Stores in Supabase public object storage when configured; otherwise stores
    the canonical validated base64 data URI directly in the database so avatars
    work reliably even when `DEBUG=False` and no object storage is configured.
    """
    if is_supabase_storage_configured():
        safe_name = _safe_filename(filename, validated.extension)
        unique_name = f"{uuid4().hex[:12]}_{safe_name}"
        object_path = f"avatars/{user_id}/{unique_name}"
        url = _upload_to_supabase(
            file_bytes=validated.raw_bytes,
            object_path=object_path,
            content_type=validated.content_type,
            private=False,
        )
        return url, "supabase"

    return encode_validated_data_uri(validated), "database"
