"""Hierarchical account provisioning and bulk CSV import router."""
import csv
import io
from uuid import UUID

from django.shortcuts import get_object_or_404
from ninja import File, Router, UploadedFile

from config.auth import PassiffyJWTAuth
from config.permissions import (
    get_account_provisioning_scope,
    require_account_provisioning,
    require_permission,
)
from core.models import Profile
from core.routers.auth import serialize_profile
from core.schemas import (
    AccountCreateIn,
    AccountCreateOut,
    AdminProfileUpdateIn,
    BulkImportOut,
    BulkImportRowResultOut,
    MessageOut,
    ProfileOut,
)
from core.services.accounts import (
    AccountProvisionError,
    delete_user_account,
    provision_single_account,
    update_user_profile,
)
from core.services.audit import log_activity

router = Router(tags=["Accounts"])

MAX_CSV_BYTES = 2 * 1024 * 1024  # 2 MB
MAX_CSV_ROWS = 250


def _normalize_row(raw_row: dict) -> dict[str, str]:
    normalized: dict[str, str] = {}
    for key, val in raw_row.items():
        if key is None:
            continue
        clean_key = key.strip().lower().replace(" ", "_").replace("-", "_")
        normalized[clean_key] = val.strip() if isinstance(val, str) else ("" if val is None else str(val).strip())
    return normalized


@router.post(
    "/",
    response={
        201: AccountCreateOut,
        400: MessageOut,
        403: MessageOut,
        409: MessageOut,
        413: MessageOut,
    },
    auth=PassiffyJWTAuth(),
)
@require_account_provisioning
def create_account(request, payload: AccountCreateIn):
    """Create a single user account enforcing hierarchical role and department scope."""
    actor: Profile = request.auth
    try:
        user, generated_password, linked_count = provision_single_account(
            actor,
            payload.model_dump(),
            explicit_fields=payload.model_fields_set,
        )
    except AccountProvisionError as exc:
        return exc.status_code, {"detail": exc.detail}

    log_activity(
        actor=actor,
        action="account.create",
        target_type="profile",
        target_id=user.id,
        target_label=user.email,
        metadata={
            "account_type": user.account_type,
            "base_role": user.base_role,
            "department": user.department_name,
            "auto_generated_password": bool(generated_password),
        },
    )
    return 201, AccountCreateOut(
        user=serialize_profile(user, linked_count=linked_count),
        generated_password=generated_password,
    )


@router.post(
    "/bulk-import",
    response={
        200: BulkImportOut,
        400: MessageOut,
        403: MessageOut,
        413: MessageOut,
    },
    auth=PassiffyJWTAuth(),
)
@require_account_provisioning
def bulk_import_accounts(request, file: UploadedFile = File(...)):
    """Bulk-create accounts from a CSV file with per-row RBAC/department enforcement."""
    actor: Profile = request.auth
    scope = get_account_provisioning_scope(actor)

    raw_bytes = file.read(MAX_CSV_BYTES + 1)
    if len(raw_bytes) > MAX_CSV_BYTES:
        return 413, {"detail": "CSV file must be 2 MB or smaller."}
    if not raw_bytes:
        return 400, {"detail": "Uploaded CSV file is empty."}

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        return 400, {"detail": "CSV file must be UTF-8 encoded."}

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or not any((h or "").strip() for h in reader.fieldnames):
        return 400, {"detail": "CSV file must include a header row."}

    rows: list[tuple[int, dict[str, str]]] = []
    for row_number, raw_row in enumerate(reader, start=2):
        norm = _normalize_row(raw_row)
        if not any(norm.values()):
            continue
        rows.append((row_number, norm))
        if len(rows) > MAX_CSV_ROWS:
            return 400, {
                "detail": f"CSV import supports at most {MAX_CSV_ROWS} accounts per upload."
            }

    if not rows:
        return 400, {"detail": "CSV file contains no data rows to import."}

    results: list[BulkImportRowResultOut] = []
    created_count = 0
    failed_count = 0

    for row_number, norm in rows:
        display_email = norm.get("email", "")
        display_name = norm.get("full_name", "")
        display_role = (
            norm.get("designation")
            or norm.get("role")
            or (norm.get("account_type") or "student")
        )
        display_dept = norm.get("department") or norm.get("department_name") or ""

        mapped_payload = {
            "full_name": norm.get("full_name", ""),
            "email": norm.get("email", ""),
            "phone": norm.get("phone", ""),
            "password": norm.get("password", ""),
            "account_type": norm.get("account_type", ""),
            "designation": norm.get("designation") or None,
            "role": norm.get("role") or None,
            "base_role": norm.get("base_role") or None,
            "department": norm.get("department") or norm.get("department_name") or None,
            "department_id": norm.get("department_id") or None,
            "program_level": norm.get("program") or norm.get("program_level") or None,
            "year_of_study": norm.get("year") or norm.get("year_of_study") or None,
            "roll_number": norm.get("roll_number") or None,
            "staff_id": norm.get("staff_id") or None,
            "role_id": norm.get("role_id") or None,
            "role_scope_id": norm.get("role_scope_id") or None,
        }

        row_explicit_fields: set[str] = set()
        if norm.get("department_id"):
            row_explicit_fields.add("department_id")
        if norm.get("department") or norm.get("department_name"):
            row_explicit_fields.add("department")

        try:
            user, generated_password, _ = provision_single_account(
                actor,
                mapped_payload,
                scope=scope,
                explicit_fields=row_explicit_fields,
            )
        except AccountProvisionError as exc:
            failed_count += 1
            results.append(
                BulkImportRowResultOut(
                    row_number=row_number,
                    email=display_email,
                    full_name=display_name,
                    role=display_role,
                    department=display_dept,
                    status="failed",
                    reason=exc.detail,
                )
            )
            continue

        created_count += 1
        results.append(
            BulkImportRowResultOut(
                row_number=row_number,
                email=user.email,
                full_name=user.full_name,
                role=user.base_role,
                department=user.department_name,
                status="created",
                reason="Created with temporary password" if generated_password else "Created",
                generated_password=generated_password,
            )
        )

    log_activity(
        actor=actor,
        action="account.bulk_import",
        target_type="profile",
        target_id="",
        target_label=file.name or "bulk-import.csv",
        metadata={
            "total_rows": len(rows),
            "created_count": created_count,
            "failed_count": failed_count,
        },
    )

    return 200, BulkImportOut(
        total_rows=len(rows),
        created_count=created_count,
        failed_count=failed_count,
        results=results,
    )


@router.patch(
    "/{user_id}/profile",
    response={
        200: ProfileOut,
        400: MessageOut,
        403: MessageOut,
        404: MessageOut,
        409: MessageOut,
    },
    auth=PassiffyJWTAuth(),
)
@require_permission("accounts.edit")
def update_account_profile(request, user_id: UUID, payload: AdminProfileUpdateIn):
    """Update any user's profile fields (`accounts.edit`) with audit logging."""
    actor: Profile = request.auth
    target = get_object_or_404(Profile.objects.select_related("department"), id=user_id)
    try:
        updated = update_user_profile(
            actor, target, payload.model_dump(exclude_unset=True)
        )
    except AccountProvisionError as exc:
        return exc.status_code, {"detail": exc.detail}
    return 200, serialize_profile(updated)


@router.delete(
    "/{user_id}",
    response={
        200: MessageOut,
        400: MessageOut,
        403: MessageOut,
        404: MessageOut,
        409: MessageOut,
    },
    auth=PassiffyJWTAuth(),
)
@require_permission("accounts.delete")
def delete_account(request, user_id: UUID):
    """Permanently delete a user account (`accounts.delete`, blocks self/superuser protection)."""
    actor: Profile = request.auth
    target = get_object_or_404(Profile, id=user_id)
    try:
        info = delete_user_account(actor, target)
    except AccountProvisionError as exc:
        return exc.status_code, {"detail": exc.detail}
    return 200, {"detail": f"Deleted account {info['full_name']} ({info['email']})."}
