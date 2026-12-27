"""Authentication and student profile router (JWT via django-ninja-jwt)."""
import json
import logging
import urllib.request

from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError
from django.db.models import Q
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from ninja import File, Router, UploadedFile
from ninja.errors import HttpError
from ninja_jwt.authentication import JWTAuth
from ninja_jwt.exceptions import TokenError
from ninja_jwt.tokens import RefreshToken

from config.permissions import (
    get_account_provisioning_scope,
    get_actor_grantable_permissions,
    get_effective_permissions,
    get_hod_department_ids,
    get_role_management_scope,
    get_user_directory_scope,
    get_user_max_role_rank,
    get_viewable_manage_community_ids,
    has_global_event_view_manage_access,
)
from config.upload_policy import AVATAR_IMAGE_MAX_BYTES
from core.models import (
    AccountType,
    BaseRole,
    Community,
    CommunityKind,
    EventCollaborator,
    Profile,
    StaffDesignation,
    UserRole,
)
from core.services.media_validation import (
    read_uploaded_file_bytes,
    validate_image_upload,
    validate_image_url,
)
from core.services.storage import (
    SupabaseStorageError,
    is_supabase_storage_configured,
    persist_profile_avatar,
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
    assignments = UserRole.objects.filter(user=user).select_related("role")
    roles_out = [
        UserRoleOut(
            id=a.id,
            role_id=a.role_id,
            role_slug=a.role.slug,
            role_name=a.role.name,
            role_rank=a.role.rank,
            scope_type=a.scope_type,
            scope_id=a.scope_id,
        )
        for a in assignments
    ]
    role_scope = get_role_management_scope(user)
    provisioning_scope = get_account_provisioning_scope(user)
    max_rank = get_user_max_role_rank(user)
    effective_dept_id = user.department_id
    if effective_dept_id is None:
        hod_depts = get_hod_department_ids(user)
        if len(hod_depts) == 1:
            effective_dept_id = next(iter(hod_depts))
    effective_perms = get_effective_permissions(user, community_id=effective_dept_id)
    if role_scope["can_manage_roles"]:
        effective_perms = effective_perms | {"roles.manage"}
        if role_scope["is_global"]:
            effective_perms = effective_perms | get_actor_grantable_permissions(user)
    if provisioning_scope["can_create_accounts"]:
        effective_perms = effective_perms | {"accounts.create"}
    directory_scope = get_user_directory_scope(user)
    if directory_scope["can_view"]:
        effective_perms = effective_perms | {
            "users.view_all" if directory_scope["is_global"] else "users.view_department"
        }
    if has_global_event_view_manage_access(user) or get_viewable_manage_community_ids(user):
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
        department_name=user.department_name or (user.department.name if user.department_id else ""),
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
        max_role_rank=max_rank,
        academic_label=user.academic_label,
        roles=roles_out,
        permissions=sorted(effective_perms),
        linked_collaborations_count=linked_count,
        created_at=user.created_at,
    )


def _issue_tokens(user: Profile, linked_count: int = 0) -> AuthTokenOut:
    refresh = RefreshToken.for_user(user)
    return AuthTokenOut(
        access=str(refresh.access_token),
        refresh=str(refresh),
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


@router.post("/login", response={200: AuthTokenOut, 401: MessageOut})
def login(request, payload: LoginIn):
    user = authenticate(request, username=payload.email, password=payload.password)
    if user is None:
        user = authenticate(request, email=payload.email, password=payload.password)
    if user is None or not user.is_active:
        return 401, {"detail": "Invalid email or password."}
    linked_count = EventCollaborator.objects.filter(
        email__iexact=user.email,
        user__isnull=True,
    ).update(user=user)
    return 200, _issue_tokens(user, linked_count=linked_count)


@router.post("/refresh", response={200: TokenRefreshOut, 401: MessageOut})
def refresh_token(request, payload: TokenRefreshIn):
    try:
        token = RefreshToken(payload.refresh)
        return 200, TokenRefreshOut(access=str(token.access_token))
    except TokenError:
        return 401, {"detail": "Invalid or expired refresh token."}


def _send_password_reset_email(recipient: str, full_name: str, reset_url: str) -> None:
    """Send password reset link via Resend API when configured, else Django send_mail."""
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


@router.post("/forgot-password", response={200: MessageOut})
def forgot_password(request, payload: ForgotPasswordIn):
    """Send a password reset link without revealing whether the email exists."""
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


@router.post("/reset-password", response={200: MessageOut, 400: MessageOut})
def reset_password(request, payload: ResetPasswordIn):
    """Validate uid + token and update the user's password."""
    if len(payload.new_password) < 8:
        return 400, {"detail": "Password must be at least 8 characters long."}

    user = None
    try:
        user_id = force_str(urlsafe_base64_decode(payload.uid))
        user = Profile.objects.filter(pk=user_id, is_active=True).first()
    except (TypeError, ValueError, OverflowError, DjangoValidationError):
        user = None

    if user is None or not default_token_generator.check_token(user, payload.token):
        return 400, {"detail": "This password reset link is invalid or has expired."}

    user.set_password(payload.new_password)
    user.save(update_fields=["password", "updated_at"])
    return 200, {"detail": "Your password has been reset successfully."}


@router.get("/me", response=ProfileOut, auth=JWTAuth())
def get_me(request):
    user: Profile = request.auth
    return serialize_profile(user)


@router.patch(
    "/me",
    response={200: ProfileOut, 400: MessageOut, 403: MessageOut, 409: MessageOut, 413: MessageOut},
    auth=JWTAuth(),
)
def update_me(request, payload: ProfileUpdateIn):
    user: Profile = request.auth
    data = payload.model_dump(exclude_unset=True)

    for candidate in (data.get("account_type"), data.get("designation")):
        if candidate and candidate in FORBIDDEN_SELF_ASSIGN_VALUES:
            return 403, {"detail": "Admin or Super Admin cannot be self-assigned."}

    if "account_type" in data and data["account_type"] is not None:
        if data["account_type"] not in (AccountType.STUDENT, AccountType.STAFF):
            return 400, {"detail": "Account type must be either 'student' or 'staff'."}
        user.account_type = data["account_type"]

    effective_account_type = user.account_type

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

    if "department_id" in data or "department" in data:
        dept_obj, dept_name = _resolve_department(
            data.get("department_id"),
            data.get("department"),
        )
        user.department = dept_obj
        user.department_name = dept_name

    if effective_account_type == AccountType.STAFF:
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
        # Student-only fields are optional/nullable for staff
        if "program_level" in data:
            user.program_level = data["program_level"]
        if "year_of_study" in data:
            user.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            user.roll_number = data["roll_number"]
        if "account_type" in data and data["account_type"] == AccountType.STAFF:
            # Clear stale student-only fields when switching from student to staff
            if "program_level" not in data:
                user.program_level = None
            if "year_of_study" not in data:
                user.year_of_study = None
            if "roll_number" not in data:
                user.roll_number = None
    else:
        user.designation = None
        if "staff_id" in data:
            user.staff_id = None
        if "program_level" in data:
            user.program_level = data["program_level"]
        if "year_of_study" in data:
            user.year_of_study = data["year_of_study"]
        if "roll_number" in data:
            reg = data["roll_number"]
            if not reg:
                return 400, {"detail": "Roll number is required for student accounts."}
            user.roll_number = reg
        if "account_type" in data and data["account_type"] == AccountType.STUDENT:
            if not user.roll_number:
                return 400, {"detail": "Roll number is required for student accounts."}
            if not user.program_level:
                return 400, {"detail": "Program (UG or PG) is required for student accounts."}
            if user.year_of_study is None:
                return 400, {"detail": "Year of study is required for student accounts."}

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
    auth=JWTAuth(),
)
def upload_my_avatar(request, file: UploadedFile = File(...)):
    """Validate and permanently persist the authenticated user's profile avatar."""
    user: Profile = request.auth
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
