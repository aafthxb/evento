"""Shared hierarchical account provisioning logic for single and bulk CSV creation."""
import logging
import re
import secrets
from typing import Any
from uuid import UUID

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import ProtectedError, Q
from ninja.errors import HttpError

from config.permissions import (
    ADMIN_ROLE_SLUGS,
    get_account_provisioning_scope,
    has_permission,
    is_admin,
    validate_role_assignment_for_actor,
)
from config.upload_policy import AVATAR_IMAGE_MAX_BYTES
from core.models import (
    AccountType,
    BaseRole,
    Community,
    CommunityKind,
    Event,
    EventCollaborator,
    Profile,
    Role,
    ScopeType,
    StaffDesignation,
    UserRole,
)
from core.services.audit import log_activity
from core.services.bootstrap import assign_signup_role, ensure_user_has_role
from core.services.media_validation import validate_image_url
from core.services.storage import (
    SupabaseStorageError,
    is_supabase_storage_configured,
    persist_profile_avatar,
)

logger = logging.getLogger(__name__)

FORBIDDEN_PROVISION_VALUES: frozenset[str] = frozenset(
    {"admin", "super_admin", "superadmin", "administrator"}
)

ALLOWED_STAFF_DESIGNATION_TO_ROLE: dict[str, tuple[str, str]] = {
    StaffDesignation.TEACHER: (BaseRole.TEACHER, "teacher"),
    StaffDesignation.HOD: (BaseRole.HOD, "hod"),
    StaffDesignation.PRINCIPAL: (BaseRole.PRINCIPAL, "principal"),
}

_TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
_YEAR_PREFIX_RE = re.compile(r"^\s*([1-4])\s*(?:st|nd|rd|th)?(?:\s*year)?\s*$", re.IGNORECASE)
_NULL_LITERALS: frozenset[str] = frozenset({"null", "none", "nil"})


class AccountProvisionError(Exception):
    """Structured error carrying HTTP status code and user-facing detail."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def generate_temp_password(length: int = 10) -> str:
    """Generate a secure 12-character temporary password using unambiguous characters."""
    suffix = "".join(secrets.choice(_TEMP_PASSWORD_ALPHABET) for _ in range(length))
    return f"Ev{suffix}"


def _clean_str(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _parse_uuid(value: Any) -> UUID | None:
    if value is None or value == "":
        return None
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value).strip())
    except (TypeError, ValueError):
        return None


def parse_csv_year(raw: Any) -> int | None:
    """Parse a year value like '1', '2nd', or '3rd Year' into an integer 1–4."""
    if raw is None:
        return None
    if isinstance(raw, int) and not isinstance(raw, bool):
        if 1 <= raw <= 4:
            return raw
        raise AccountProvisionError(400, "Year of study must be between 1 and 4.")
    cleaned = _clean_str(raw)
    if not cleaned:
        return None
    match = _YEAR_PREFIX_RE.match(cleaned)
    if not match:
        raise AccountProvisionError(
            400, f"Invalid year of study '{cleaned}'. Expected 1, 2, 3, or 4."
        )
    return int(match.group(1))


def resolve_department(
    department_id: Any = None,
    department_name: str | None = None,
) -> tuple[Community | None, str]:
    """Resolve a department Community by UUID or case-insensitive name/slug."""
    dept_uuid = _parse_uuid(department_id)
    if department_id and dept_uuid is None:
        raise AccountProvisionError(400, "Invalid department ID.")
    if dept_uuid is not None:
        dept = Community.objects.filter(
            id=dept_uuid,
            kind=CommunityKind.DEPARTMENT,
        ).first()
        if dept is None:
            raise AccountProvisionError(400, "Selected department does not exist.")
        return dept, dept.name
    if department_name:
        cleaned = department_name.strip()
        dept = (
            Community.objects.filter(kind=CommunityKind.DEPARTMENT)
            .filter(Q(name__iexact=cleaned) | Q(slug__iexact=cleaned))
            .first()
        )
        if dept:
            return dept, dept.name
        return None, cleaned
    return None, ""


def _resolve_hod_department(
    department_id: Any,
    department_name: str | None,
    allowed_dept_ids: set[UUID],
    *,
    explicit_null_dept_id: bool = False,
    explicit_null_dept_name: bool = False,
) -> tuple[Community, str]:
    """Enforce that HODs can only target their own department Community(ies)."""
    if not allowed_dept_ids:
        raise AccountProvisionError(
            403, "HODs can only create accounts within their own department."
        )

    if isinstance(department_id, str) and department_id.strip().lower() in _NULL_LITERALS:
        explicit_null_dept_id = True
        department_id = None
    if department_name and department_name.strip().lower() in _NULL_LITERALS:
        explicit_null_dept_name = True
        department_name = None

    if explicit_null_dept_id and not department_name:
        raise AccountProvisionError(
            403,
            "HODs cannot create departmentless accounts; accounts must belong to your own department.",
        )
    if explicit_null_dept_name and not department_id:
        raise AccountProvisionError(
            403,
            "HODs cannot create departmentless accounts; accounts must belong to your own department.",
        )

    if not department_id and not department_name:
        if len(allowed_dept_ids) == 1:
            sole_id = next(iter(allowed_dept_ids))
            dept = Community.objects.filter(
                id=sole_id,
                kind=CommunityKind.DEPARTMENT,
            ).first()
            if dept is None:
                raise AccountProvisionError(
                    403, "Your assigned department could not be verified."
                )
            return dept, dept.name
        raise AccountProvisionError(400, "Department is required.")

    if department_id:
        dept_uuid = _parse_uuid(department_id)
        if dept_uuid is None:
            raise AccountProvisionError(400, "Invalid department ID.")
        dept = Community.objects.filter(
            id=dept_uuid,
            kind=CommunityKind.DEPARTMENT,
        ).first()
        if dept is None or dept.id not in allowed_dept_ids:
            raise AccountProvisionError(
                403, "HODs can only create accounts within their own department."
            )
        if department_name:
            cleaned_name = department_name.strip().lower()
            if cleaned_name not in {
                dept.name.strip().lower(),
                dept.slug.strip().lower(),
            }:
                raise AccountProvisionError(
                    403, "HODs can only create accounts within their own department."
                )
        return dept, dept.name

    cleaned = (department_name or "").strip()
    dept = (
        Community.objects.filter(kind=CommunityKind.DEPARTMENT)
        .filter(Q(name__iexact=cleaned) | Q(slug__iexact=cleaned))
        .first()
    )
    if dept is None or dept.id not in allowed_dept_ids:
        raise AccountProvisionError(
            403, "HODs can only create accounts within their own department."
        )
    return dept, dept.name


def provision_single_account(
    actor: Profile,
    raw: dict[str, Any],
    *,
    scope: dict | None = None,
    explicit_fields: set[str] | frozenset[str] | None = None,
) -> tuple[Profile, str | None, int]:
    """Validate hierarchy, department scope, and fields, then create a user + RBAC role."""
    resolved_scope = scope if scope is not None else get_account_provisioning_scope(actor)
    if not resolved_scope["can_create_accounts"]:
        raise AccountProvisionError(
            403, "Only HOD, Principal, or Admin accounts can create new users."
        )

    allowed_roles: list[str] = list(resolved_scope["allowed_roles"])
    tier_label = (resolved_scope["tier"] or "").upper() or "Your role"

    raw_account_type = _clean_str(raw.get("account_type")).lower()
    raw_designation = _clean_str(raw.get("designation")).lower() or None
    raw_role = _clean_str(raw.get("role")).lower() or None
    raw_base_role = _clean_str(raw.get("base_role")).lower() or None

    # 1. Always reject forbidden admin/super_admin values in any role-bearing field
    for candidate in (raw_account_type, raw_designation, raw_role, raw_base_role):
        if candidate and candidate in FORBIDDEN_PROVISION_VALUES:
            raise AccountProvisionError(
                403, "Creating Admin or Super Admin accounts is not allowed."
            )

    # 2. Check explicit role/base_role overrides against caller's allowed tier
    for explicit_role in (raw_role, raw_base_role):
        if explicit_role and explicit_role not in allowed_roles:
            raise AccountProvisionError(
                403,
                f"{tier_label} accounts cannot create '{explicit_role}' accounts.",
            )

    # 3. Normalize account_type (infer 'staff' only when blank and designation is provided)
    if not raw_account_type:
        if raw_designation or raw_role in ALLOWED_STAFF_DESIGNATION_TO_ROLE:
            account_type = AccountType.STAFF
        else:
            account_type = AccountType.STUDENT
    else:
        account_type = raw_account_type

    if account_type not in (AccountType.STUDENT, AccountType.STAFF):
        raise AccountProvisionError(
            400, "Account type must be either 'student' or 'staff'."
        )

    # 4. Determine target role and validate designation
    if account_type == AccountType.STAFF:
        designation = raw_designation or (
            raw_role if raw_role in ALLOWED_STAFF_DESIGNATION_TO_ROLE else None
        )
        if not designation:
            raise AccountProvisionError(
                400, "Designation is required for staff accounts."
            )
        if designation not in ALLOWED_STAFF_DESIGNATION_TO_ROLE:
            raise AccountProvisionError(
                400,
                "Designation must be Teacher / Faculty (teacher), HOD (hod), or Principal (principal).",
            )
        assigned_base_role, assigned_role_slug = ALLOWED_STAFF_DESIGNATION_TO_ROLE[
            designation
        ]
    else:
        designation = None
        assigned_base_role = BaseRole.STUDENT
        assigned_role_slug = "student"

    # 5. Enforce hierarchical tier BEFORE uniqueness/field checks (prevents info leaks)
    if assigned_role_slug not in allowed_roles:
        raise AccountProvisionError(
            403,
            f"{tier_label} accounts cannot create '{assigned_role_slug}' accounts.",
        )

    # 6. Enforce department scoping BEFORE uniqueness checks
    raw_dept_id = raw.get("department_id")
    raw_dept_name = _clean_str(raw.get("department")) or _clean_str(
        raw.get("department_name")
    ) or None

    if resolved_scope["is_department_scoped"]:
        explicit_null_dept_id = bool(
            explicit_fields is not None
            and "department_id" in explicit_fields
            and raw_dept_id is None
        )
        explicit_null_dept_name = bool(
            explicit_fields is not None
            and ("department" in explicit_fields or "department_name" in explicit_fields)
            and not raw_dept_name
        )
        dept_obj, dept_name = _resolve_hod_department(
            raw_dept_id,
            raw_dept_name,
            set(resolved_scope["department_ids"]),
            explicit_null_dept_id=explicit_null_dept_id,
            explicit_null_dept_name=explicit_null_dept_name,
        )
    else:
        if (
            assigned_role_slug in {"student", "teacher", "hod"}
            and not raw_dept_id
            and not raw_dept_name
        ):
            role_label = (
                "student"
                if assigned_role_slug == "student"
                else "Faculty and HOD"
            )
            raise AccountProvisionError(
                400, f"Department is required for {role_label} accounts."
            )
        dept_obj, dept_name = resolve_department(raw_dept_id, raw_dept_name)

    # 7. Validate core identity fields
    full_name = _clean_str(raw.get("full_name"))
    if len(full_name) < 2 or len(full_name) > 150:
        raise AccountProvisionError(
            400, "Full name must be between 2 and 150 characters."
        )

    email = _clean_str(raw.get("email")).lower()
    if not email:
        raise AccountProvisionError(400, "Email address is required.")
    try:
        validate_email(email)
    except DjangoValidationError:
        raise AccountProvisionError(400, f"Invalid email address: '{email}'.")

    phone = _clean_str(raw.get("phone"))
    if len(phone) < 7 or len(phone) > 20:
        raise AccountProvisionError(
            400, "Phone number must be between 7 and 20 characters."
        )

    raw_password = raw.get("password")
    password_str = "" if raw_password is None else str(raw_password)
    if password_str.strip():
        if len(password_str) < 8 or len(password_str) > 128:
            raise AccountProvisionError(
                400, "Password must be between 8 and 128 characters."
            )
        final_password = password_str
        generated_password: str | None = None
    else:
        final_password = generate_temp_password()
        generated_password = final_password

    # 8. Uniqueness check on email
    if Profile.objects.filter(email__iexact=email).exists():
        raise AccountProvisionError(
            409, "An account with this email already exists."
        )

    # 9. Role-specific fields
    if account_type == AccountType.STAFF:
        staff_id_raw = _clean_str(raw.get("staff_id")).upper() or None
        if staff_id_raw and len(staff_id_raw) > 40:
            raise AccountProvisionError(
                400, "Staff ID must be 40 characters or fewer."
            )
        if staff_id_raw and Profile.objects.filter(staff_id__iexact=staff_id_raw).exists():
            raise AccountProvisionError(
                409, "This Staff ID is already linked to another account."
            )
        resolved_program_level = None
        resolved_year = None
        resolved_roll_number = None
        resolved_designation = designation
        resolved_staff_id = staff_id_raw
    else:
        roll_number_raw = _clean_str(raw.get("roll_number")).upper()
        if not roll_number_raw:
            raise AccountProvisionError(
                400, "Roll number is required for student accounts."
            )
        if len(roll_number_raw) > 40:
            raise AccountProvisionError(
                400, "Roll number must be 40 characters or fewer."
            )

        program_raw = (
            _clean_str(raw.get("program_level"))
            or _clean_str(raw.get("program"))
        ).upper()
        if program_raw not in ("UG", "PG"):
            raise AccountProvisionError(
                400, "Program (UG or PG) is required for student accounts."
            )

        raw_year_val = raw.get("year_of_study")
        if raw_year_val is None or _clean_str(raw_year_val) == "":
            raw_year_val = raw.get("year")
        year_val = parse_csv_year(raw_year_val)
        if year_val is None:
            raise AccountProvisionError(
                400, "Year of study is required for student accounts."
            )
        if program_raw == "PG" and year_val > 2:
            raise AccountProvisionError(
                400, "PG students must select 1st Year (1) or 2nd Year (2)."
            )
        if program_raw == "UG" and year_val > 4:
            raise AccountProvisionError(
                400, "UG students must select 1st through 4th Year (1–4)."
            )

        resolved_program_level = program_raw
        resolved_year = year_val
        resolved_roll_number = roll_number_raw
        resolved_designation = None
        resolved_staff_id = None

    # 9b. Optional additional existing RBAC role assignment validation (BEFORE creating user)
    extra_role: Role | None = None
    extra_scope_type: str = ScopeType.GLOBAL
    extra_scope_id: UUID | None = None
    raw_role_id = raw.get("role_id")
    raw_role_scope_id = raw.get("role_scope_id")

    if (
        resolved_scope["is_department_scoped"]
        and raw_role_scope_id is not None
        and _clean_str(raw_role_scope_id) != ""
    ):
        allowed_dept_ids = set(resolved_scope["department_ids"])
        if _clean_str(raw_role_scope_id).lower() in _NULL_LITERALS:
            raise AccountProvisionError(
                403, "HODs can only assign roles within their own department."
            )
        check_scope_uuid = _parse_uuid(raw_role_scope_id)
        if check_scope_uuid is None:
            raise AccountProvisionError(400, "Invalid role scope community ID.")
        scope_comm = Community.objects.filter(id=check_scope_uuid).first()
        if scope_comm is None:
            raise AccountProvisionError(
                403, "HODs can only assign roles within their own department."
            )
        if (
            scope_comm.kind == CommunityKind.DEPARTMENT
            and scope_comm.id not in allowed_dept_ids
        ):
            raise AccountProvisionError(
                403, "HODs can only assign roles within their own department."
            )
        if raw_role_id is None or _clean_str(raw_role_id) == "":
            if (
                scope_comm.kind != CommunityKind.DEPARTMENT
                or scope_comm.id not in allowed_dept_ids
            ):
                raise AccountProvisionError(
                    403, "HODs can only assign roles within their own department."
                )

    if raw_role_id is not None and _clean_str(raw_role_id) != "":
        role_uuid = _parse_uuid(raw_role_id)
        if role_uuid is None:
            raise AccountProvisionError(400, "Invalid role ID.")
        extra_role = Role.objects.filter(id=role_uuid).first()
        if extra_role is None:
            raise AccountProvisionError(400, "Selected role does not exist.")
        if extra_role.slug in ADMIN_ROLE_SLUGS:
            raise AccountProvisionError(
                403, "Only Admin can assign Admin roles."
            )

        extra_comm: Community | None = None
        if extra_role.slug == "principal":
            extra_scope_type = ScopeType.GLOBAL
            extra_scope_id = None
        elif extra_role.slug == "community_lead":
            scope_uuid = _parse_uuid(raw_role_scope_id)
            if scope_uuid is None:
                raise AccountProvisionError(
                    400, "Club Lead role requires a club community."
                )
            extra_comm = Community.objects.filter(
                id=scope_uuid, kind=CommunityKind.CLUB
            ).first()
            if extra_comm is None:
                raise AccountProvisionError(
                    400, "Club Lead role can only be assigned to club communities."
                )
            extra_scope_type = ScopeType.COMMUNITY
            extra_scope_id = extra_comm.id
        elif raw_role_scope_id is not None and _clean_str(raw_role_scope_id) != "":
            scope_uuid = _parse_uuid(raw_role_scope_id)
            if scope_uuid is None:
                raise AccountProvisionError(400, "Invalid role scope community ID.")
            extra_comm = Community.objects.filter(id=scope_uuid).first()
            if extra_comm is None:
                raise AccountProvisionError(400, "Selected role scope community does not exist.")
            extra_scope_type = ScopeType.COMMUNITY
            extra_scope_id = extra_comm.id
        elif dept_obj is not None:
            extra_comm = dept_obj
            extra_scope_type = ScopeType.COMMUNITY
            extra_scope_id = dept_obj.id
        else:
            extra_scope_type = ScopeType.GLOBAL
            extra_scope_id = None

        role_err = validate_role_assignment_for_actor(
            actor=actor,
            role=extra_role,
            scope_type=extra_scope_type,
            comm=extra_comm,
            scope_id=extra_scope_id,
            target_department_id=dept_obj.id if dept_obj is not None else None,
            allow_equal_rank_for_hod=True,
        )
        if role_err:
            raise AccountProvisionError(role_err[0], role_err[1])

    # 10. Validate optional avatar URL/data URI
    try:
        avatar_url, validated_avatar = validate_image_url(
            raw.get("avatar_url"),
            field_label="Profile photo",
            allow_data_uri=True,
            max_bytes=AVATAR_IMAGE_MAX_BYTES,
        )
    except HttpError as exc:
        raise AccountProvisionError(exc.status_code, exc.message)

    # 11. Persist profile, RBAC role, and pending collaborator links atomically
    try:
        with transaction.atomic():
            user = Profile(
                full_name=full_name,
                email=email,
                phone=phone,
                avatar_url=None,
                account_type=account_type,
                designation=resolved_designation,
                staff_id=resolved_staff_id,
                program_level=resolved_program_level,
                department=dept_obj,
                department_name=dept_name,
                year_of_study=resolved_year,
                roll_number=resolved_roll_number,
                base_role=assigned_base_role,
            )
            if validated_avatar is not None:
                try:
                    persisted_url, storage_backend = persist_profile_avatar(
                        user_id=user.id,
                        validated=validated_avatar,
                    )
                except SupabaseStorageError as exc:
                    logger.error(
                        "Avatar upload failed during provisioning: user_id=%s status=%s bucket=%s object_key=%s detail=%s",
                        user.id,
                        exc.http_status,
                        exc.bucket,
                        exc.object_path,
                        exc.error_detail,
                    )
                    raise AccountProvisionError(
                        exc.status_code, exc.message or "Avatar upload failed."
                    )
                if storage_backend == "database" and is_supabase_storage_configured():
                    logger.warning(
                        "Provisioned avatar persisted via database fallback (user_id=%s content_type=%s)",
                        user.id,
                        validated_avatar.content_type,
                    )
                user.avatar_url = persisted_url
            else:
                user.avatar_url = avatar_url

            user.set_password(final_password)
            user.full_clean(exclude=["password"])
            user.save()

            assign_signup_role(user, assigned_role_slug, department=dept_obj)
            ensure_user_has_role(
                user,
                role_slug=assigned_role_slug or "student",
                department=dept_obj,
            )
            if extra_role is not None:
                UserRole.objects.get_or_create(
                    user=user,
                    role=extra_role,
                    scope_type=extra_scope_type,
                    scope_id=extra_scope_id,
                )

            linked_count = EventCollaborator.objects.filter(
                email__iexact=user.email,
                user__isnull=True,
            ).update(user=user)
    except DjangoValidationError as exc:
        raise AccountProvisionError(400, "; ".join(exc.messages))
    except IntegrityError:
        raise AccountProvisionError(
            409, "Account with this email or staff ID already exists."
        )

    return user, generated_password, linked_count


def delete_user_account(
    actor: Profile,
    target: Profile,
    *,
    bulk: bool = False,
) -> dict[str, Any]:
    """Safely delete a user account after reassigning protected Event FKs and cleaning references."""
    if not has_permission(actor, "accounts.delete"):
        raise AccountProvisionError(
            403, "Missing required permission: accounts.delete"
        )
    if target.id == actor.id:
        raise AccountProvisionError(400, "You cannot delete your own account.")
    if target.is_superuser and not actor.is_superuser:
        raise AccountProvisionError(
            403, "Only a superuser can delete another superuser account."
        )
    if is_admin(target) and not is_admin(actor):
        raise AccountProvisionError(
            403, "Only an Admin can delete another Admin account."
        )

    deleted_id = str(target.id)
    deleted_email = target.email
    deleted_name = target.full_name
    deleted_role = target.base_role
    reassigned_events = 0

    try:
        with transaction.atomic():
            reassigned_events = Event.objects.filter(created_by=target).update(
                created_by=actor
            )
            for comm in Community.objects.exclude(lead_user_ids=[]):
                leads = comm.lead_user_ids or []
                filtered = [uid for uid in leads if str(uid) != deleted_id]
                if len(filtered) != len(leads):
                    comm.lead_user_ids = filtered
                    comm.save(update_fields=["lead_user_ids", "updated_at"])
            target.delete()
    except (ProtectedError, IntegrityError):
        raise AccountProvisionError(
            409,
            "Unable to delete this account because related protected records still reference it.",
        )

    log_activity(
        actor=actor,
        action="account.delete",
        target_type="profile",
        target_id=deleted_id,
        target_label=deleted_email,
        metadata={
            "full_name": deleted_name,
            "base_role": deleted_role,
            "reassigned_events_count": reassigned_events,
            "bulk": bulk,
        },
    )
    return {
        "id": deleted_id,
        "email": deleted_email,
        "full_name": deleted_name,
        "reassigned_events_count": reassigned_events,
    }


def update_user_profile(
    actor: Profile,
    target: Profile,
    data: dict[str, Any],
) -> Profile:
    """Update a user's profile fields (`accounts.edit`) without mutating RBAC roles."""
    if not has_permission(actor, "accounts.edit"):
        raise AccountProvisionError(
            403, "Missing required permission: accounts.edit"
        )

    tracked_fields = (
        "full_name",
        "account_type",
        "department_id",
        "department_name",
        "program_level",
        "year_of_study",
        "roll_number",
        "phone",
        "designation",
        "staff_id",
    )
    before = {
        field: (
            str(getattr(target, field))
            if field == "department_id" and getattr(target, field) is not None
            else getattr(target, field)
        )
        for field in tracked_fields
    }
    old_account_type = target.account_type

    if "full_name" in data and data["full_name"] is not None:
        cleaned_name = _clean_str(data["full_name"])
        if len(cleaned_name) < 2 or len(cleaned_name) > 150:
            raise AccountProvisionError(
                400, "Full name must be between 2 and 150 characters."
            )
        target.full_name = cleaned_name

    if "phone" in data:
        cleaned_phone = _clean_str(data["phone"])
        if cleaned_phone and (len(cleaned_phone) < 7 or len(cleaned_phone) > 20):
            raise AccountProvisionError(
                400, "Phone number must be between 7 and 20 characters."
            )
        target.phone = cleaned_phone

    if "account_type" in data and data["account_type"] is not None:
        new_account_type = _clean_str(data["account_type"]).lower()
        if new_account_type not in (AccountType.STUDENT, AccountType.STAFF):
            raise AccountProvisionError(
                400, "Account type must be either 'student' or 'staff'."
            )
        target.account_type = new_account_type

    if "department_id" in data or "department" in data:
        raw_dept_id = data.get("department_id")
        raw_dept_name = _clean_str(data.get("department")) or None
        if raw_dept_id is not None:
            dept_obj, dept_name = resolve_department(department_id=raw_dept_id)
            target.department = dept_obj
            target.department_name = dept_name
        elif raw_dept_name:
            dept_obj, dept_name = resolve_department(department_name=raw_dept_name)
            target.department = dept_obj
            target.department_name = dept_name
        else:
            target.department = None
            target.department_name = ""

    effective_account_type = target.account_type
    if effective_account_type == AccountType.STAFF:
        if "designation" in data:
            desig = data["designation"]
            if desig is not None and desig not in ALLOWED_STAFF_DESIGNATION_TO_ROLE:
                raise AccountProvisionError(
                    400,
                    "Designation must be Teacher / Faculty (teacher), HOD (hod), or Principal (principal).",
                )
            target.designation = desig
        if "staff_id" in data:
            sid = _clean_str(data["staff_id"]).upper() or None
            if sid and len(sid) > 40:
                raise AccountProvisionError(
                    400, "Staff ID must be 40 characters or fewer."
                )
            if (
                sid
                and Profile.objects.filter(staff_id__iexact=sid)
                .exclude(id=target.id)
                .exists()
            ):
                raise AccountProvisionError(
                    409, "This Staff ID is already linked to another account."
                )
            target.staff_id = sid
        if "program_level" in data:
            target.program_level = data["program_level"]
        if "year_of_study" in data:
            target.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            target.roll_number = _clean_str(data["roll_number"]).upper() or None
        if old_account_type != AccountType.STAFF:
            if "program_level" not in data:
                target.program_level = None
            if "year_of_study" not in data:
                target.year_of_study = None
            if "roll_number" not in data:
                target.roll_number = None
    else:
        target.designation = None
        target.staff_id = None
        if "program_level" in data:
            target.program_level = data["program_level"]
        if "year_of_study" in data:
            target.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            target.roll_number = _clean_str(data["roll_number"]).upper() or None

    try:
        with transaction.atomic():
            target.full_clean(exclude=["password"])
            target.save()
    except DjangoValidationError as exc:
        raise AccountProvisionError(400, "; ".join(exc.messages))
    except IntegrityError:
        raise AccountProvisionError(
            409, "Profile update conflicted with an existing record."
        )

    after = {
        field: (
            str(getattr(target, field))
            if field == "department_id" and getattr(target, field) is not None
            else getattr(target, field)
        )
        for field in tracked_fields
    }
    changed_fields = {
        field: {"from": before[field], "to": after[field]}
        for field in tracked_fields
        if before[field] != after[field]
    }
    log_activity(
        actor=actor,
        action="profile.admin_update",
        target_type="profile",
        target_id=target.id,
        target_label=target.email,
        metadata={
            "updated_fields": sorted(changed_fields.keys()),
            "changes": changed_fields,
        },
    )
    return target
