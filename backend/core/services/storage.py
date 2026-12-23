"""Storage helper supporting Supabase Storage REST API with local/dev MEDIA_ROOT fallback."""
from pathlib import Path
import re
import urllib.error
import urllib.request
from uuid import uuid4

from django.conf import settings
from ninja.errors import HttpError

MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB

IMAGE_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
TEMPLATE_CONTENT_TYPES = IMAGE_CONTENT_TYPES | {"application/pdf"}


def _safe_filename(name: str) -> str:
    stem = Path(name or "upload").name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._")
    return cleaned[:80] or "file"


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
    allow_pdf: bool = False,
    request=None,
) -> tuple[str, str]:
    """Validate and upload a file.

    Returns (url, storage_backend) where storage_backend is 'supabase' or 'local'.
    """
    if not file_bytes:
        raise HttpError(400, "Uploaded file is empty.")
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise HttpError(400, "File exceeds the 5 MB upload limit.")

    allowed = TEMPLATE_CONTENT_TYPES if allow_pdf else IMAGE_CONTENT_TYPES
    normalized_ct = (content_type or "").split(";")[0].strip().lower()
    if normalized_ct not in allowed:
        types_label = "PNG, JPG, WebP, or PDF" if allow_pdf else "PNG, JPG, or WebP"
        raise HttpError(400, f"Unsupported file type. Allowed: {types_label}.")

    safe_name = _safe_filename(filename)
    unique_name = f"{uuid4().hex[:12]}_{safe_name}"
    object_path = f"{folder.strip('/')}/{unique_name}"

    supabase_url = (getattr(settings, "SUPABASE_URL", "") or "").strip()
    service_key = (getattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "") or "").strip()
    if supabase_url and service_key:
        url = _upload_to_supabase(
            file_bytes=file_bytes,
            object_path=object_path,
            content_type=normalized_ct,
            private=private,
        )
        return url, "supabase"

    # Safe local/dev fallback under MEDIA_ROOT
    media_root = Path(settings.MEDIA_ROOT)
    target_path = media_root / object_path
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_bytes(file_bytes)

    relative_url = f"{settings.MEDIA_URL.rstrip('/')}/{object_path}"
    if request is not None:
        return request.build_absolute_uri(relative_url), "local"
    return relative_url, "local"
