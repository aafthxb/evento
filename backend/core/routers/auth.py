"""Authentication and student profile router (hardened JWT with token_version revocation)."""
import json
import logging
import urllib.request

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.models import update_last_login
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError
from django.db.models import F, Q
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from ninja import File, Router, UploadedFile
from ninja.errors import HttpError
from ninja_jwt.exceptions import TokenError
from ninja_jwt.tokens import RefreshToken

from config.auth import PassiffyJWTAuth, mint_access_from_refresh, mint_token_pair
from config.permissions import build_user_permission_context, is_admin
from config.upload_policy import AVATAR_IMAGE_MAX_BYTES
from core.models import (
    AccountType,
    BaseRole,
    Community,
    CommunityKind,
    EventCollaborator,
    Profile,
    StaffDesignation,
)
from core.schemas import (
    AuthTokenOut,
    ForgotPasswordIn,
    LoginIn,
    MessageOut,
    ProfileOut,
    ProfileUpdateIn,
    ResetPasswordIn,
    TokenRefreshIn,
    TokenRefreshOut,
    UserRoleOut,
)
from core.services.media_validation import (
    read_uploaded_file_bytes,
    validate_image_upload,
    validate_image_url,
)
from core.services.security import enforce_rate_limit, get_client_ip
from core.services.storage import (
    SupabaseStorageError,
    is_supabase_storage_configured,
    persist_profile_avatar,
)

logger = logging.getLogger(__name__)

router = Router(tags=["Auth"])

FORBIDDEN_SELF_ASSIGN_VALUES: frozenset[str] = frozenset(
    {"admin", "super_admin", "superadmin", "administrator"}
)
ALLOWED_STAFF_DESIGNATION_TO_ROLE: dict[str, tuple[str, str]] = {
    StaffDesignation.TEACHER: (BaseRole.TEACHER, "teacher"),
    StaffDesignation.HOD: (BaseRole.HOD, "hod"),
    StaffDesignation.PRINCIPAL: (BaseRole.PRINCIPAL, "principal"),
}


def _resolve_department(department_id=None, department_name: str | None = None) -> tuple[Community | None, str]:
    if department_id:
        dept = Community.objects.filter(id=department_id, kind=CommunityKind.DEPARTMENT).first()
        if dept is None:
            raise HttpError(400, "Selected department does not exist.")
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


def serialize_profile(user: Profile, linked_count: int = 0) -> ProfileOut:
    """Serialize Profile using a single-pass UserPermissionContext (~3 DB queries total)."""
    ctx = build_user_permission_context(user)
    roles_out = [
        UserRoleOut(
            id=a.id,
            role_id=a.role_id,
            role_slug=a.role.slug,
            role_name=a.role.name,
            role_rank=a.role.rank,
            scope_type=a.scope_type,
            scope_id=a.scope_community_id,
        )
        for a in ctx.assignments
    ]
    role_scope = ctx.role_management_scope
    provisioning_scope = ctx.account_provisioning_scope
    directory_scope = ctx.user_directory_scope

    effective_dept_id = user.department_id
    if effective_dept_id is None and len(ctx.hod_dept_ids) == 1:
        effective_dept_id = next(iter(ctx.hod_dept_ids))

    effective_perms = ctx.effective_permissions(community_id=effective_dept_id)
    if role_scope["can_manage_roles"]:
        effective_perms = effective_perms | {"roles.manage"}
        if role_scope["is_global"]:
            effective_perms = effective_perms | ctx.grantable_permissions()
    if provisioning_scope["can_create_accounts"]:
        effective_perms = effective_perms | {"accounts.create"}
    if directory_scope["can_view"]:
        effective_perms = effective_perms | {
            "users.view_all" if directory_scope["is_global"] else "users.view_department"
        }
    if ctx.has_global_view_manage or ctx.viewable_manage_community_ids:
        effective_perms = effective_perms | {"event.view_manage"}

    return ProfileOut(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        phone=user.phone,
        avatar_url=user.avatar_url,
        account_type=user.account_type,
        designation=user.designation,
        staff_id=user.staff_id,
        program_level=user.program_level,
        department_id=user.department_id,
        department_name=user.department.name if user.department_id else "",
        year_of_study=user.year_of_study,
        roll_number=user.roll_number,
        base_role=user.base_role,
        is_superuser=bool(user.is_superuser),
        can_manage_roles=bool(role_scope["can_manage_roles"]),
        can_manage_roles_globally=bool(role_scope["is_global"]),
        manageable_role_community_ids=sorted(role_scope["community_ids"], key=str),
        can_create_accounts=bool(provisioning_scope["can_create_accounts"]),
        creatable_account_roles=list(provisioning_scope["allowed_roles"]),
        account_creation_department_ids=sorted(
            provisioning_scope["department_ids"], key=str
        ),
        max_role_rank=ctx.max_role_rank,
        academic_label=user.academic_label,
        roles=roles_out,
        permissions=sorted(effective_perms),
        linked_collaborations_count=linked_count,
        created_at=user.created_at,
    )


def _issue_tokens(user: Profile, linked_count: int = 0) -> AuthTokenOut:
    access, refresh = mint_token_pair(user)
    return AuthTokenOut(
        access=access,
        refresh=refresh,
        user=serialize_profile(user, linked_count=linked_count),
    )


@router.post("/signup", response={403: MessageOut})
def signup(request):
    """Public self-registration is disabled; accounts must be provisioned by HOD, Principal, or Admin."""
    return 403, {
        "detail": (
            "Public self-registration is disabled. Contact your Department HOD, "
            "Principal, or Admin to create an account."
        )
    }


@router.post("/login", response={200: AuthTokenOut, 401: MessageOut, 429: MessageOut})
def login(request, payload: LoginIn):
    ip = get_client_ip(request)
    enforce_rate_limit(
        "auth_login_ip",
        ip,
        limit=20,
        window_seconds=300,
        detail="Too many login attempts. Please wait a few minutes and try again.",
    )
    enforce_rate_limit(
        "auth_login_acct",
        f"{ip}:{payload.email}",
        limit=10,
        window_seconds=300,
        detail="Too many login attempts for this email. Please wait a few minutes.",
    )
    user = authenticate(request, username=payload.email, password=payload.password)
    if user is None or not user.is_active:
        return 401, {"detail": "Invalid email or password."}
    update_last_login(None, user)
    linked_count = EventCollaborator.objects.filter(
        email__iexact=user.email,
        user__isnull=True,
    ).update(user=user)
    return 200, _issue_tokens(user, linked_count=linked_count)


@router.post("/refresh", response={200: TokenRefreshOut, 401: MessageOut, 429: MessageOut})
def refresh_token(request, payload: TokenRefreshIn):
    enforce_rate_limit(
        "auth_refresh",
        get_client_ip(request),
        limit=40,
        window_seconds=300,
        detail="Too many token refresh requests. Please wait a moment.",
    )
    try:
        token = RefreshToken(payload.refresh)
    except TokenError:
        return 401, {"detail": "Invalid or expired refresh token."}

    user_id = token.get(settings.NINJA_JWT.get("USER_ID_CLAIM", "user_id"))
    if not user_id:
        return 401, {"detail": "Invalid refresh token."}
    user = Profile.objects.filter(pk=user_id, is_active=True).first()
    if user is None:
        return 401, {"detail": "Account is inactive or no longer exists."}
    try:
        claim_tv = int(token.get("tv", 1))
    except (TypeError, ValueError):
        return 401, {"detail": "Invalid refresh token."}
    if claim_tv != int(user.token_version or 1):
        return 401, {"detail": "Session has been revoked. Please sign in again."}
    return 200, TokenRefreshOut(access=mint_access_from_refresh(token, user))


@router.post("/logout", response={200: MessageOut}, auth=PassiffyJWTAuth())
def logout(request):
    """Revoke all active JWT access and refresh tokens for the authenticated user."""
    user: Profile = request.auth
    Profile.objects.filter(pk=user.pk).update(token_version=F("token_version") + 1)
    return 200, {"detail": "Signed out successfully."}


def _send_password_reset_email(recipient: str, full_name: str, reset_url: str) -> None:
    app_name = getattr(settings, "APP_NAME", "Passiffy")
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", f"{app_name} <noreply@passiffy.local>")
    subject = f"[{app_name}] Reset your password"
    body = (
        f"Hi {full_name or 'there'},\n\n"
        f"We received a request to reset your {app_name} password.\n"
        f"Click the link below to set a new password:\n\n"
        f"{reset_url}\n\n"
        f"If you did not request a password reset, you can safely ignore this email.\n"
    )

    use_resend = (
        getattr(settings, "EMAIL_PROVIDER", "resend").strip().lower() == "resend"
        and bool((getattr(settings, "RESEND_API_KEY", "") or "").strip())
    )

    if use_resend:
        api_key = settings.RESEND_API_KEY.strip()
        req_payload = {
            "from": from_email,
            "to": [recipient],
            "subject": subject,
            "text": body,
        }
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps(req_payload).encode("utf-8"),
            method="POST",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "Passiffy-Auth/1.0",
            },
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status not in (200, 201, 202):
                raise RuntimeError(f"Resend API returned status {resp.status}.")
        return

    send_mail(
        subject=subject,
        message=body,
        from_email=from_email,
        recipient_list=[recipient],
        fail_silently=False,
    )


@router.post("/forgot-password", response={200: MessageOut, 429: MessageOut})
def forgot_password(request, payload: ForgotPasswordIn):
    ip = get_client_ip(request)
    enforce_rate_limit(
        "auth_forgot_ip",
        ip,
        limit=10,
        window_seconds=900,
        detail="Too many password reset requests. Please wait and try again.",
    )
    enforce_rate_limit(
        "auth_forgot_email",
        payload.email,
        limit=5,
        window_seconds=900,
        detail="Too many password reset requests for this email. Please wait and try again.",
    )
    generic_message = "If an account exists with that email, a reset link has been sent."
    user = Profile.objects.filter(email__iexact=payload.email, is_active=True).first()
    if user is not None:
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        frontend_url = getattr(settings, "FRONTEND_URL", "http://localhost:3000").rstrip("/")
        reset_url = f"{frontend_url}/reset-password?uid={uid}&token={token}"
        try:
            _send_password_reset_email(user.email, user.full_name, reset_url)
        except Exception:
            logger.exception("Failed to send password reset email to %s", user.email)

    return 200, {"detail": generic_message}


@router.post("/reset-password", response={200: MessageOut, 400: MessageOut, 429: MessageOut})
def reset_password(request, payload: ResetPasswordIn):
    enforce_rate_limit(
        "auth_reset",
        get_client_ip(request),
        limit=10,
        window_seconds=900,
        detail="Too many password reset attempts. Please wait and try again.",
    )
    user = None
    try:
        user_id = force_str(urlsafe_base64_decode(payload.uid))
        user = Profile.objects.filter(pk=user_id, is_active=True).first()
    except (TypeError, ValueError, OverflowError, DjangoValidationError):
        user = None

    if user is None or not default_token_generator.check_token(user, payload.token):
        return 400, {"detail": "This password reset link is invalid or has expired."}

    try:
        validate_password(payload.new_password, user=user)
    except DjangoValidationError as exc:
        return 400, {"detail": " ".join(exc.messages)}

    user.set_password(payload.new_password)
    user.token_version = int(user.token_version or 1) + 1
    user.save(update_fields=["password", "token_version", "updated_at"])
    return 200, {"detail": "Your password has been reset successfully."}


@router.get("/me", response=ProfileOut, auth=PassiffyJWTAuth())
def get_me(request):
    user: Profile = request.auth
    return serialize_profile(user)


@router.patch(
    "/me",
    response={200: ProfileOut, 400: MessageOut, 403: MessageOut, 409: MessageOut, 413: MessageOut},
    auth=PassiffyJWTAuth(),
)
def update_me(request, payload: ProfileUpdateIn):
    """Self-service profile update: locks privileged identity/role/department fields."""
    user: Profile = request.auth
    data = payload.model_dump(exclude_unset=True)

    for candidate in (data.get("account_type"), data.get("designation")):
        if candidate and candidate in FORBIDDEN_SELF_ASSIGN_VALUES:
            return 403, {"detail": "Admin or Super Admin cannot be self-assigned."}

    caller_is_admin = is_admin(user)

    # Non-admins cannot mutate account_type, designation, staff_id, or department_id/department.
    if not caller_is_admin:
        if "account_type" in data and data["account_type"] is not None and data["account_type"] != user.account_type:
            return 403, {"detail": "Account type cannot be changed via self-service profile update."}
        if "designation" in data and data["designation"] != user.designation:
            return 403, {"detail": "Designation cannot be changed via self-service profile update."}
        if "staff_id" in data and data["staff_id"] != user.staff_id:
            return 403, {"detail": "Staff ID cannot be changed via self-service profile update."}
        if "department_id" in data and data["department_id"] != user.department_id:
            return 403, {"detail": "Department cannot be changed via self-service profile update."}
        if "department" in data and data["department"] is not None:
            current_dept_name = (user.department.name if user.department_id else "").strip().lower()
            if data["department"].strip().lower() != current_dept_name:
                return 403, {"detail": "Department cannot be changed via self-service profile update."}

    if "full_name" in data and data["full_name"] is not None:
        user.full_name = data["full_name"].strip()
    if "phone" in data and data["phone"] is not None:
        user.phone = data["phone"].strip()
    if "avatar_url" in data:
        avatar_url, validated_avatar = validate_image_url(
            data["avatar_url"],
            field_label="Profile photo",
            allow_data_uri=True,
            max_bytes=AVATAR_IMAGE_MAX_BYTES,
        )
        if validated_avatar is not None:
            try:
                persisted_url, storage_backend = persist_profile_avatar(
                    user_id=user.id,
                    validated=validated_avatar,
                )
            except SupabaseStorageError as exc:
                logger.error(
                    "Avatar upload failed during profile update: user_id=%s status=%s bucket=%s object_key=%s detail=%s",
                    user.id,
                    exc.http_status,
                    exc.bucket,
                    exc.object_path,
                    exc.error_detail,
                )
                raise
            if storage_backend == "database" and is_supabase_storage_configured():
                logger.warning(
                    "Profile update avatar persisted via database fallback (user_id=%s content_type=%s)",
                    user.id,
                    validated_avatar.content_type,
                )
            user.avatar_url = persisted_url
        else:
            user.avatar_url = avatar_url

    if caller_is_admin:
        if "account_type" in data and data["account_type"] is not None:
            if data["account_type"] not in (AccountType.STUDENT, AccountType.STAFF):
                return 400, {"detail": "Account type must be either 'student' or 'staff'."}
            user.account_type = data["account_type"]
        if "department_id" in data or "department" in data:
            dept_obj, _ = _resolve_department(
                data.get("department_id"),
                data.get("department"),
            )
            user.department = dept_obj
        if user.account_type == AccountType.STAFF:
            if "designation" in data:
                desig = data["designation"]
                if desig is not None and desig not in ALLOWED_STAFF_DESIGNATION_TO_ROLE:
                    return 400, {
                        "detail": "Designation must be Teacher / Faculty (teacher), HOD (hod), or Principal (principal)."
                    }
                user.designation = desig
            if "staff_id" in data:
                sid = data["staff_id"]
                if sid and Profile.objects.filter(staff_id__iexact=sid).exclude(id=user.id).exists():
                    return 409, {"detail": "This Staff ID is already linked to another account."}
                user.staff_id = sid

    if user.account_type == AccountType.STAFF:
        if "program_level" in data:
            user.program_level = data["program_level"]
        if "year_of_study" in data:
            user.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            user.roll_number = data["roll_number"]
    else:
        if "program_level" in data:
            user.program_level = data["program_level"]
        if "year_of_study" in data:
            user.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            reg = data["roll_number"]
            if not reg:
                return 400, {"detail": "Roll number is required for student accounts."}
            user.roll_number = reg

    try:
        user.full_clean(exclude=["password"])
        user.save()
    except DjangoValidationError as exc:
        return 400, {"detail": "; ".join(exc.messages)}
    except IntegrityError:
        return 409, {"detail": "Profile update conflicted with an existing record."}

    return 200, serialize_profile(user)


@router.post(
    "/me/avatar",
    response={200: ProfileOut, 400: MessageOut, 413: MessageOut},
    auth=PassiffyJWTAuth(),
)
def upload_my_avatar(request, file: UploadedFile = File(...)):
    """Validate and permanently persist the authenticated user's profile avatar."""
    user: Profile = request.auth
    enforce_rate_limit(
        "avatar_upload",
        str(user.id),
        limit=10,
        window_seconds=300,
        detail="Too many avatar uploads. Please wait a few minutes.",
    )
    raw_bytes = read_uploaded_file_bytes(
        file,
        max_bytes=AVATAR_IMAGE_MAX_BYTES,
        label="Profile photo",
    )
    validated = validate_image_upload(
        raw_bytes,
        content_type=file.content_type or "",
        filename=file.name,
        max_bytes=AVATAR_IMAGE_MAX_BYTES,
        label="Profile photo",
    )
    try:
        avatar_url, storage_backend = persist_profile_avatar(
            user_id=user.id,
            validated=validated,
            filename=file.name or "avatar",
        )
    except SupabaseStorageError as exc:
        logger.error(
            "Avatar upload failed on /me/avatar: user_id=%s status=%s bucket=%s object_key=%s detail=%s",
            user.id,
            exc.http_status,
            exc.bucket,
            exc.object_path,
            exc.error_detail,
        )
        raise
    if storage_backend == "database" and is_supabase_storage_configured():
        logger.warning(
            "Multipart avatar persisted via database fallback (user_id=%s content_type=%s)",
            user.id,
            validated.content_type,
        )
    user.avatar_url = avatar_url
    user.save(update_fields=["avatar_url", "updated_at"])
    return 200, serialize_profile(user)
