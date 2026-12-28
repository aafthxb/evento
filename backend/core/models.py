"""PRD Section 19 & 3NF-normalized database models for Passiffy."""
import uuid

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower
from django.utils.text import slugify
from ninja.errors import HttpError

from config.upload_policy import AVATAR_IMAGE_MAX_BYTES
from core.services.media_validation import validate_image_url


class ProgramLevel(models.TextChoices):
    UG = "UG", "Undergraduate (UG)"
    PG = "PG", "Postgraduate (PG)"


class AccountType(models.TextChoices):
    STUDENT = "student", "Student"
    STAFF = "staff", "Staff"


class StaffDesignation(models.TextChoices):
    TEACHER = "teacher", "Teacher / Faculty"
    HOD = "hod", "HOD"
    PRINCIPAL = "principal", "Principal"


class BaseRole(models.TextChoices):
    STUDENT = "student", "Student"
    TEACHER = "teacher", "Teacher"
    HOD = "hod", "HOD"
    PRINCIPAL = "principal", "Principal"
    ADMIN = "admin", "Admin"


class ScopeType(models.TextChoices):
    GLOBAL = "global", "Global"
    COMMUNITY = "community", "Community"


class CommunityKind(models.TextChoices):
    DEPARTMENT = "department", "Department"
    CLUB = "club", "Club"


class EventMode(models.TextChoices):
    IN_PERSON = "in_person", "In Person"
    ONLINE = "online", "Online"


class EventStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    PENDING_APPROVAL = "pending_approval", "Pending Approval"
    PUBLISHED = "published", "Published"
    COMPLETED = "completed", "Completed"
    REJECTED = "rejected", "Rejected"


class AttendanceMode(models.TextChoices):
    SINGLE = "single", "Single Scan"
    DUAL = "dual", "Dual Session (Morning + Afternoon)"


class CollaboratorRole(models.TextChoices):
    EDITOR = "editor", "Editor"
    SCANNER = "scanner", "Scanner"
    VERIFIER = "verifier", "Verifier / Reviewer"
    CO_ORGANIZER = "co_organizer", "Co-Organizer (Full)"


class RegistrationStatus(models.TextChoices):
    WAITLISTED = "waitlisted", "Waitlisted"
    PAYMENT_PENDING = "payment_pending", "Payment Pending"
    REGISTERED = "registered", "Registered"
    REJECTED = "rejected", "Rejected"
    PARTIAL = "partial", "Partial Attendance"
    ATTENDED = "attended", "Attended"


class NotificationKind(models.TextChoices):
    EVENT_APPROVED = "event_approved", "Event Approved"
    EVENT_REJECTED = "event_rejected", "Event Rejected"
    EVENT_PENDING_APPROVAL = "event_pending_approval", "Event Pending Approval"
    GENERAL = "general", "General"


class BugReportCategory(models.TextChoices):
    UI_LAYOUT = "ui_layout", "UI / Layout"
    TICKETS_QR = "tickets_qr", "Tickets / QR"
    PAYMENTS = "payments", "Payments"
    PERMISSIONS = "permissions", "Permissions"
    OTHER = "other", "Other"


class BugReportStatus(models.TextChoices):
    OPEN = "open", "Open"
    IN_PROGRESS = "in_progress", "In Progress"
    RESOLVED = "resolved", "Resolved"
    CLOSED = "closed", "Closed"


class EventLinkCategory(models.TextChoices):
    SOCIAL = "social", "Social"
    MEDIA = "media", "Media"


class ProfileManager(BaseUserManager):
    """Custom manager using email as the unique login identifier."""

    def create_user(self, email: str, password: str | None = None, **extra_fields):
        if not email:
            raise ValueError("An email address is required.")
        normalized_email = self.normalize_email(email).strip().lower()
        # Drop legacy denormalized argument gracefully if passed by older helpers/tests
        extra_fields.pop("department_name", None)
        extra_fields.setdefault("base_role", BaseRole.STUDENT)
        base_role = extra_fields["base_role"]
        if "account_type" not in extra_fields:
            if base_role in {
                BaseRole.TEACHER,
                BaseRole.HOD,
                BaseRole.PRINCIPAL,
                BaseRole.ADMIN,
            }:
                extra_fields["account_type"] = AccountType.STAFF
            else:
                extra_fields["account_type"] = AccountType.STUDENT
        if (
            extra_fields["account_type"] == AccountType.STAFF
            and "designation" not in extra_fields
            and base_role in {BaseRole.TEACHER, BaseRole.HOD, BaseRole.PRINCIPAL}
        ):
            extra_fields["designation"] = base_role
        extra_fields.setdefault("is_active", True)
        user = self.model(email=normalized_email, **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.full_clean(exclude=["password"])
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, password: str | None = None, **extra_fields):
        extra_fields.setdefault("full_name", "Administrator")
        extra_fields.setdefault("base_role", BaseRole.ADMIN)
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        if extra_fields.get("is_staff") is not True:
            raise ValueError("Superuser must have is_staff=True.")
        if extra_fields.get("is_superuser") is not True:
            raise ValueError("Superuser must have is_superuser=True.")
        return self.create_user(email=email, password=password, **extra_fields)


class Community(models.Model):
    """Unified entity representing both academic departments and student clubs."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=120, unique=True)
    slug = models.SlugField(max_length=120, unique=True)
    kind = models.CharField(max_length=20, choices=CommunityKind.choices, db_index=True)
    description = models.TextField(blank=True, default="")
    logo_url = models.URLField(max_length=500, null=True, blank=True)
    is_active = models.BooleanField(default=True, db_index=True)
    coordinator = models.ForeignKey(
        "Profile",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="coordinated_communities",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "communities"
        ordering = ["kind", "name"]
        verbose_name_plural = "communities"
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                name="uniq_community_name_ci",
            ),
            models.UniqueConstraint(
                Lower("slug"),
                name="uniq_community_slug_ci",
            ),
        ]
        indexes = [
            models.Index(fields=["kind", "is_active"], name="idx_comm_kind_active"),
            models.Index(fields=["coordinator", "kind"], name="idx_comm_coord_kind"),
        ]

    def get_lead_user_ids(self) -> list[str]:
        """Return club lead user UUID strings sourced from normalized UserRole records."""
        if self.kind != CommunityKind.CLUB:
            return []
        prefetched = getattr(self, "_prefetched_club_leads", None)
        if prefetched is not None:
            return [str(uid) for uid in prefetched]
        cache_dict = getattr(self, "_prefetched_objects_cache", {})
        if "scoped_user_roles" in cache_dict:
            return [
                str(ur.user_id)
                for ur in cache_dict["scoped_user_roles"]
                if ur.role.slug == "community_lead"
            ]
        return [
            str(uid)
            for uid in self.scoped_user_roles.filter(
                role__slug="community_lead",
                scope_type=ScopeType.COMMUNITY,
            ).values_list("user_id", flat=True)
        ]

    def save(self, *args, **kwargs):
        if self.name:
            self.name = self.name.strip()
        self.slug = slugify(self.slug) if self.slug else slugify(self.name)
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.name} ({self.kind})"


class Profile(AbstractBaseUser, PermissionsMixin):
    """Primary user account and student/faculty profile."""

    YEAR_CHOICES = [
        (1, "1st Year"),
        (2, "2nd Year"),
        (3, "3rd Year"),
        (4, "4th Year"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    full_name = models.CharField(max_length=150)
    email = models.EmailField(unique=True)
    phone = models.CharField(max_length=20, blank=True, default="")
    avatar_url = models.TextField(null=True, blank=True)
    program_level = models.CharField(
        max_length=4,
        choices=ProgramLevel.choices,
        null=True,
        blank=True,
    )
    department = models.ForeignKey(
        Community,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        limit_choices_to={"kind": CommunityKind.DEPARTMENT},
        related_name="department_members",
    )
    year_of_study = models.PositiveSmallIntegerField(
        choices=YEAR_CHOICES,
        null=True,
        blank=True,
    )
    roll_number = models.CharField(
        max_length=40,
        null=True,
        blank=True,
        db_index=True,
    )
    account_type = models.CharField(
        max_length=20,
        choices=AccountType.choices,
        default=AccountType.STUDENT,
        db_index=True,
    )
    designation = models.CharField(
        max_length=20,
        choices=StaffDesignation.choices,
        null=True,
        blank=True,
        db_index=True,
    )
    staff_id = models.CharField(
        max_length=40,
        unique=True,
        null=True,
        blank=True,
    )
    base_role = models.CharField(
        max_length=20,
        choices=BaseRole.choices,
        default=BaseRole.STUDENT,
        db_index=True,
    )
    token_version = models.PositiveIntegerField(default=1)
    is_active = models.BooleanField(default=True, db_index=True)
    is_staff = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = ProfileManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]

    class Meta:
        db_table = "profiles"
        ordering = ["full_name", "email"]
        constraints = [
            models.UniqueConstraint(
                Lower("email"),
                name="uniq_profile_email_ci",
            ),
            models.UniqueConstraint(
                Lower("staff_id"),
                condition=Q(staff_id__isnull=False),
                name="uniq_profile_staff_id_ci",
            ),
            models.CheckConstraint(
                condition=(
                    Q(program_level__isnull=True)
                    | Q(year_of_study__isnull=True)
                    | Q(program_level=ProgramLevel.UG, year_of_study__gte=1, year_of_study__lte=4)
                    | Q(program_level=ProgramLevel.PG, year_of_study__gte=1, year_of_study__lte=2)
                ),
                name="chk_profile_program_year_bounds",
            ),
        ]
        indexes = [
            models.Index(fields=["department", "is_active"], name="idx_profile_dept_active"),
            models.Index(
                fields=["department", "program_level", "year_of_study"],
                name="idx_profile_dept_cohort",
            ),
        ]

    @property
    def department_name(self) -> str:
        """Derived read-only department name from the normalized department FK."""
        return self.department.name if self.department_id else ""

    def clean(self):
        super().clean()
        if self.email:
            self.email = self.email.strip().lower()
        if self.roll_number is not None:
            cleaned_reg = self.roll_number.strip().upper()
            self.roll_number = cleaned_reg or None
        if self.staff_id is not None:
            cleaned_staff_id = self.staff_id.strip().upper()
            self.staff_id = cleaned_staff_id or None
        if self.avatar_url is not None:
            try:
                normalized_avatar, _ = validate_image_url(
                    self.avatar_url,
                    field_label="Profile photo",
                    allow_data_uri=True,
                    max_bytes=AVATAR_IMAGE_MAX_BYTES,
                )
            except HttpError as exc:
                raise ValidationError({"avatar_url": exc.message})
            self.avatar_url = normalized_avatar
        if self.year_of_study is not None and self.program_level:
            if self.program_level == ProgramLevel.PG and self.year_of_study not in {1, 2}:
                raise ValidationError(
                    {"year_of_study": "PG students must select 1st Year or 2nd Year."}
                )
            if self.program_level == ProgramLevel.UG and self.year_of_study not in {1, 2, 3, 4}:
                raise ValidationError(
                    {"year_of_study": "UG students must select 1st through 4th Year."}
                )
        if self.department_id and self.department.kind != CommunityKind.DEPARTMENT:
            raise ValidationError(
                {"department": "Selected community must be a department."}
            )

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        if self.roll_number is not None:
            self.roll_number = self.roll_number.strip().upper() or None
        if self.staff_id is not None:
            self.staff_id = self.staff_id.strip().upper() or None
        super().save(*args, **kwargs)

    @property
    def academic_label(self) -> str:
        dept = self.department.name if self.department_id else ""
        if self.account_type == AccountType.STAFF or self.base_role in {
            BaseRole.TEACHER,
            BaseRole.HOD,
            BaseRole.PRINCIPAL,
            BaseRole.ADMIN,
        }:
            role_label = (
                self.get_designation_display()
                if self.designation
                else self.get_base_role_display()
            )
            return " · ".join(p for p in (role_label, dept) if p)
        parts = []
        if self.program_level:
            parts.append(self.program_level)
        if dept:
            parts.append(dept)
        if self.year_of_study:
            suffix = {1: "1st", 2: "2nd", 3: "3rd", 4: "4th"}.get(
                self.year_of_study, str(self.year_of_study)
            )
            parts.append(f"{suffix} Year")
        return " · ".join(parts)

    def __str__(self) -> str:
        return f"{self.full_name} <{self.email}>"


class Permission(models.Model):
    """Normalized catalog of atomic RBAC permission keys."""

    key = models.CharField(max_length=64, primary_key=True)
    description = models.CharField(max_length=255, blank=True, default="")

    class Meta:
        db_table = "permissions"
        ordering = ["key"]

    def __str__(self) -> str:
        return self.key


class Role(models.Model):
    """Built-in 7 roles and custom toggleable-permission roles."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80, unique=True)
    slug = models.SlugField(max_length=80, unique=True)
    rank = models.IntegerField(default=10, db_index=True)
    is_custom = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "roles"
        ordering = ["-rank", "is_custom", "name"]
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_role_name_ci"),
            models.UniqueConstraint(Lower("slug"), name="uniq_role_slug_ci"),
            models.CheckConstraint(
                condition=Q(rank__gte=1, rank__lte=100),
                name="chk_role_rank_bounds",
            ),
        ]

    def get_enabled_permission_keys(self) -> set[str]:
        """Return enabled permission keys from prefetched role_permissions or DB."""
        cache_dict = getattr(self, "_prefetched_objects_cache", {})
        if "role_permissions" in cache_dict:
            return {rp.permission_id for rp in cache_dict["role_permissions"]}
        return set(self.role_permissions.values_list("permission_id", flat=True))

    def get_permissions_dict(self, all_keys: set[str] | frozenset[str] | None = None) -> dict[str, bool]:
        """Build backward-compatible `{perm_key: bool}` map from RolePermission rows."""
        enabled = self.get_enabled_permission_keys()
        if all_keys is None:
            from config.permissions import ALL_PERMISSIONS
            all_keys = ALL_PERMISSIONS
        return {perm: (perm in enabled) for perm in sorted(all_keys)}

    def set_permissions(self, permissions: dict[str, bool] | set[str] | list[str] | None) -> None:
        """Replace RolePermission join rows cleanly from a dict map or iterable of keys."""
        from config.permissions import BUILTIN_PERMISSIONS

        if not permissions:
            enabled_keys: set[str] = set()
        elif isinstance(permissions, dict):
            enabled_keys = {
                key
                for key, enabled in permissions.items()
                if enabled is True and key in BUILTIN_PERMISSIONS
            }
        else:
            enabled_keys = {str(k) for k in permissions if str(k) in BUILTIN_PERMISSIONS}

        # Ensure Permission catalog entries exist before creating join rows
        existing_catalog = set(
            Permission.objects.filter(key__in=enabled_keys).values_list("key", flat=True)
        )
        missing = enabled_keys - existing_catalog
        if missing:
            Permission.objects.bulk_create(
                [Permission(key=k, description=BUILTIN_PERMISSIONS.get(k, "")) for k in missing],
                ignore_conflicts=True,
            )

        current_keys = set(self.role_permissions.values_list("permission_id", flat=True))
        to_remove = current_keys - enabled_keys
        to_add = enabled_keys - current_keys
        if to_remove:
            self.role_permissions.filter(permission_id__in=to_remove).delete()
        if to_add:
            RolePermission.objects.bulk_create(
                [RolePermission(role=self, permission_id=k) for k in sorted(to_add)],
                ignore_conflicts=True,
            )

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name).replace("-", "_")
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.name


class RolePermission(models.Model):
    """Normalized Role <-> Permission M2M join table."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    role = models.ForeignKey(
        Role,
        on_delete=models.CASCADE,
        related_name="role_permissions",
    )
    permission = models.ForeignKey(
        Permission,
        on_delete=models.CASCADE,
        related_name="role_links",
    )

    class Meta:
        db_table = "role_permissions"
        constraints = [
            models.UniqueConstraint(
                fields=["role", "permission"],
                name="uniq_role_permission",
            ),
        ]
        indexes = [
            models.Index(fields=["role", "permission"], name="idx_role_perm_role_perm"),
        ]

    def __str__(self) -> str:
        return f"{self.role.slug}:{self.permission_id}"


class UserRole(models.Model):
    """Role assignment scoped either globally or to a specific Community FK."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        Profile,
        on_delete=models.CASCADE,
        related_name="role_assignments",
    )
    role = models.ForeignKey(
        Role,
        on_delete=models.CASCADE,
        related_name="user_assignments",
    )
    scope_type = models.CharField(
        max_length=20,
        choices=ScopeType.choices,
        default=ScopeType.GLOBAL,
        db_index=True,
    )
    scope_community = models.ForeignKey(
        Community,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="scoped_user_roles",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "user_roles"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role", "scope_type", "scope_community"],
                condition=Q(scope_community__isnull=False),
                name="uniq_user_role_scoped",
            ),
            models.UniqueConstraint(
                fields=["user", "role", "scope_type"],
                condition=Q(scope_community__isnull=True),
                name="uniq_user_role_unscoped",
            ),
            models.CheckConstraint(
                condition=(
                    Q(scope_type=ScopeType.GLOBAL, scope_community__isnull=True)
                    | Q(scope_type=ScopeType.COMMUNITY, scope_community__isnull=False)
                ),
                name="chk_user_role_scope_consistency",
            ),
        ]
        indexes = [
            models.Index(
                fields=["user", "scope_type", "scope_community"],
                name="idx_user_role_user_scope",
            ),
            models.Index(
                fields=["scope_type", "scope_community"],
                name="idx_user_role_scope_comm",
            ),
            models.Index(
                fields=["role", "scope_type", "scope_community"],
                name="idx_user_role_role_scope",
            ),
        ]

    @property
    def scope_id(self):
        """Read-only compatibility alias for scope_community_id."""
        return self.scope_community_id

    def clean(self):
        super().clean()
        if self.scope_type == ScopeType.COMMUNITY and not self.scope_community_id:
            raise ValidationError(
                {"scope_community": "Community-scoped role assignments require a community."}
            )
        if self.scope_type == ScopeType.GLOBAL:
            self.scope_community = None

    def __str__(self) -> str:
        scope = (
            f"{self.scope_type}:{self.scope_community_id}"
            if self.scope_community_id
            else self.scope_type
        )
        return f"{self.user.email} -> {self.role.slug} ({scope})"


class Event(models.Model):
    """Campus event record with scheduling, controls, paid tiers, and template configs."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    slug = models.SlugField(max_length=160, unique=True)
    title = models.CharField(max_length=200)
    description_rich_html = models.TextField(blank=True, default="")
    logo_url = models.URLField(max_length=500, null=True, blank=True)
    banner_url = models.URLField(max_length=500, null=True, blank=True)
    event_mode = models.CharField(
        max_length=20,
        choices=EventMode.choices,
        default=EventMode.IN_PERSON,
    )
    venue = models.CharField(max_length=160, blank=True, default="")
    venue_details = models.CharField(max_length=200, blank=True, default="")
    meeting_url = models.URLField(max_length=500, null=True, blank=True)
    start_at = models.DateTimeField(db_index=True)
    end_at = models.DateTimeField(db_index=True)
    timezone = models.CharField(max_length=64, default="Asia/Kolkata")
    reg_open_at = models.DateTimeField(null=True, blank=True)
    reg_close_at = models.DateTimeField(null=True, blank=True)
    is_registration_closed = models.BooleanField(default=False)
    community = models.ForeignKey(
        Community,
        on_delete=models.PROTECT,
        related_name="events",
    )
    status = models.CharField(
        max_length=24,
        choices=EventStatus.choices,
        default=EventStatus.DRAFT,
        db_index=True,
    )
    approver = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="approved_events",
    )
    approved_by = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="teacher_approved_events",
    )
    approval_notes = models.TextField(blank=True, default="")
    enable_waitlist = models.BooleanField(default=False)
    is_paid = models.BooleanField(default=False)
    has_multiple_tickets = models.BooleanField(default=False)
    registration_fee = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    attendance_mode = models.CharField(
        max_length=12,
        choices=AttendanceMode.choices,
        default=AttendanceMode.SINGLE,
    )
    ticket_template_url = models.URLField(max_length=500, null=True, blank=True)
    ticket_config_json = models.JSONField(default=dict, blank=True)
    cert_template_url = models.URLField(max_length=500, null=True, blank=True)
    cert_config_json = models.JSONField(default=dict, blank=True)
    max_seats = models.PositiveIntegerField(null=True, blank=True)
    created_by = models.ForeignKey(
        Profile,
        on_delete=models.PROTECT,
        related_name="created_events",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        db_table = "events"
        ordering = ["-start_at"]
        constraints = [
            models.UniqueConstraint(Lower("slug"), name="uniq_event_slug_ci"),
            models.CheckConstraint(
                condition=Q(end_at__gt=F("start_at")),
                name="chk_event_end_after_start",
            ),
            models.CheckConstraint(
                condition=Q(registration_fee__gte=0),
                name="chk_event_fee_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(max_seats__isnull=True) | Q(max_seats__gte=1),
                name="chk_event_max_seats_pos",
            ),
            models.CheckConstraint(
                condition=(
                    Q(reg_open_at__isnull=True)
                    | Q(reg_close_at__isnull=True)
                    | Q(reg_close_at__gte=F("reg_open_at"))
                ),
                name="chk_event_reg_window_valid",
            ),
        ]
        indexes = [
            models.Index(fields=["status", "-start_at"], name="idx_event_status_start"),
            models.Index(
                fields=["community", "status", "-start_at"],
                name="idx_event_comm_status_start",
            ),
        ]

    def _links_iterable(self):
        cache_dict = getattr(self, "_prefetched_objects_cache", {})
        if "links" in cache_dict:
            return cache_dict["links"]
        return self.links.all().order_by("category", "sort_order")

    def get_social_links_dict(self) -> dict[str, str]:
        return {
            link.key_or_type: link.value
            for link in self._links_iterable()
            if link.category == EventLinkCategory.SOCIAL and link.key_or_type
        }

    def get_media_links_list(self) -> list[dict[str, str]]:
        return [
            {
                "label": link.label,
                "url": link.value,
                "type": link.key_or_type or "link",
            }
            for link in sorted(
                (l for l in self._links_iterable() if l.category == EventLinkCategory.MEDIA),
                key=lambda item: item.sort_order,
            )
        ]

    def sync_social_links(self, raw_dict: dict | None) -> None:
        self.links.filter(category=EventLinkCategory.SOCIAL).delete()
        rows = []
        for idx, (key, val) in enumerate((raw_dict or {}).items()):
            k = str(key or "").strip()[:64]
            v = str(val or "").strip()[:500]
            if k and v:
                rows.append(
                    EventLink(
                        event=self,
                        category=EventLinkCategory.SOCIAL,
                        key_or_type=k,
                        label=k,
                        value=v,
                        sort_order=idx,
                    )
                )
        if rows:
            EventLink.objects.bulk_create(rows)

    def sync_media_links(self, raw_list: list | None) -> None:
        self.links.filter(category=EventLinkCategory.MEDIA).delete()
        rows = []
        for idx, item in enumerate(raw_list or []):
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "").strip()[:500]
            if not url:
                continue
            label = str(item.get("label") or "").strip()[:160]
            link_type = str(item.get("type") or "link").strip()[:64]
            rows.append(
                EventLink(
                    event=self,
                    category=EventLinkCategory.MEDIA,
                    key_or_type=link_type,
                    label=label,
                    value=url,
                    sort_order=idx,
                )
            )
        if rows:
            EventLink.objects.bulk_create(rows)

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.title)[:150]
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"


class EventLink(models.Model):
    """Normalized social and media gallery links for an Event."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="links",
    )
    category = models.CharField(
        max_length=16,
        choices=EventLinkCategory.choices,
        db_index=True,
    )
    key_or_type = models.CharField(max_length=64, blank=True, default="")
    label = models.CharField(max_length=160, blank=True, default="")
    value = models.CharField(max_length=500)
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = "event_links"
        ordering = ["category", "sort_order"]
        indexes = [
            models.Index(
                fields=["event", "category", "sort_order"],
                name="idx_event_links_cat_order",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.event_id} [{self.category}] {self.label or self.key_or_type}"


class EventTicket(models.Model):
    """Competition / pass tier under a parent Event."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="tickets",
    )
    name = models.CharField(max_length=120)
    description = models.TextField(blank=True, default="")
    price = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    capacity = models.PositiveIntegerField(null=True, blank=True)
    is_paid = models.BooleanField(default=False)
    team_size = models.PositiveSmallIntegerField(default=1)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "event_tickets"
        ordering = ["price", "name"]
        constraints = [
            models.UniqueConstraint(
                "event",
                Lower("name"),
                name="uniq_event_ticket_name_ci",
            ),
            models.CheckConstraint(
                condition=Q(price__gte=0),
                name="chk_ticket_price_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(capacity__isnull=True) | Q(capacity__gte=1),
                name="chk_ticket_capacity_pos",
            ),
            models.CheckConstraint(
                condition=Q(team_size__gte=1),
                name="chk_ticket_team_size_pos",
            ),
            models.CheckConstraint(
                condition=Q(price__gt=0, is_paid=True) | Q(price=0, is_paid=False),
                name="chk_ticket_is_paid_matches_price",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "is_active"], name="idx_ticket_event_active"),
        ]

    def __str__(self) -> str:
        return f"{self.event.title} — {self.name}"


class EventCollaborator(models.Model):
    """Strictly event-scoped team delegation invited by email."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="collaborators",
    )
    email = models.EmailField(db_index=True)
    user = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="event_collaborations",
    )
    event_role = models.CharField(max_length=20, choices=CollaboratorRole.choices)
    added_by = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="invited_collaborators",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "event_collaborators"
        constraints = [
            models.UniqueConstraint(
                "event",
                Lower("email"),
                name="uniq_event_collaborator_email_ci",
            ),
            models.UniqueConstraint(
                fields=["event", "user"],
                condition=Q(user__isnull=False),
                name="uniq_event_collaborator_user",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "user"], name="idx_collab_event_user"),
            models.Index(fields=["email", "user"], name="idx_collab_email_user"),
        ]

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.email} ({self.event_role}) @ {self.event_id}"


class EventUpiAccount(models.Model):
    """Multi-UPI round-robin pool entry for zero-fee paid event collection."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="upi_accounts",
    )
    label = models.CharField(max_length=120)
    upi_id = models.CharField(max_length=120)
    qr_image_url = models.URLField(max_length=500, null=True, blank=True)
    daily_limit = models.PositiveIntegerField(default=18)
    today_count = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    last_assigned_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "event_upi_accounts"
        ordering = ["last_assigned_at", "label"]
        constraints = [
            models.UniqueConstraint(
                "event",
                Lower("upi_id"),
                name="uniq_event_upi_vpa_ci",
            ),
            models.CheckConstraint(
                condition=Q(daily_limit__gte=1),
                name="chk_upi_daily_limit_pos",
            ),
        ]
        indexes = [
            models.Index(
                fields=["event", "is_active", "last_assigned_at"],
                name="idx_upi_event_active_assign",
            ),
        ]

    def save(self, *args, **kwargs):
        if self.upi_id:
            self.upi_id = self.upi_id.strip().lower()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.label} ({self.upi_id})"


class Registration(models.Model):
    """Student registration, payment verification state, QR token, and attendance scans."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.ForeignKey(
        Event,
        on_delete=models.CASCADE,
        related_name="registrations",
    )
    ticket = models.ForeignKey(
        EventTicket,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="registrations",
    )
    student = models.ForeignKey(
        Profile,
        on_delete=models.CASCADE,
        related_name="registrations",
    )
    assigned_upi = models.ForeignKey(
        EventUpiAccount,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="assigned_registrations",
    )
    payment_batch_parent = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="batch_children",
    )
    amount_snapshot = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    utr_number = models.CharField(max_length=32, null=True, blank=True)
    payment_screenshot_url = models.URLField(max_length=500, null=True, blank=True)
    payment_note = models.TextField(blank=True, default="")
    qr_token = models.CharField(max_length=128, unique=True, null=True, blank=True)
    morning_scanned_at = models.DateTimeField(null=True, blank=True)
    afternoon_scanned_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(
        max_length=24,
        choices=RegistrationStatus.choices,
        default=RegistrationStatus.REGISTERED,
        db_index=True,
    )
    certificate_sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "registrations"
        constraints = [
            models.UniqueConstraint(
                fields=["event", "utr_number"],
                condition=Q(utr_number__isnull=False),
                name="uniq_registration_event_utr",
            ),
            models.UniqueConstraint(
                fields=["event", "student", "ticket"],
                condition=Q(ticket__isnull=False),
                name="uniq_registration_event_student_ticket",
            ),
            models.UniqueConstraint(
                fields=["event", "student"],
                condition=Q(ticket__isnull=True),
                name="uniq_registration_event_student_single",
            ),
            models.CheckConstraint(
                condition=Q(amount_snapshot__gte=0),
                name="chk_reg_amount_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(utr_number__isnull=True) | ~Q(utr_number=""),
                name="chk_reg_utr_not_blank",
            ),
            models.CheckConstraint(
                condition=Q(qr_token__isnull=True) | ~Q(qr_token=""),
                name="chk_reg_qr_not_blank",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "status"], name="idx_reg_event_status"),
            models.Index(fields=["event", "ticket", "status"], name="idx_reg_event_ticket_status"),
            models.Index(fields=["student", "-created_at"], name="idx_reg_student_created"),
            models.Index(fields=["student", "status"], name="idx_reg_student_status"),
            models.Index(fields=["event", "-updated_at"], name="idx_reg_event_updated"),
            models.Index(fields=["event", "assigned_upi"], name="idx_reg_event_upi"),
        ]

    def save(self, *args, **kwargs):
        if self.utr_number is not None:
            self.utr_number = self.utr_number.strip() or None
        if self.qr_token is not None:
            self.qr_token = self.qr_token.strip().upper() or None
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.student.email} -> {self.event.title} ({self.status})"


class EventReport(models.Model):
    """Post-event Q&A report metadata and generated PDF link."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.OneToOneField(
        Event,
        on_delete=models.CASCADE,
        related_name="report",
    )
    answers_json = models.JSONField(default=dict, blank=True)
    generated_pdf_url = models.URLField(max_length=500, null=True, blank=True)
    created_by = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_reports",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "event_reports"

    def get_photo_urls_list(self) -> list[str]:
        cache_dict = getattr(self, "_prefetched_objects_cache", {})
        if "photos" in cache_dict:
            return [p.url for p in sorted(cache_dict["photos"], key=lambda x: x.sort_order)]
        return list(self.photos.order_by("sort_order").values_list("url", flat=True))

    def sync_photo_urls(self, urls: list[str] | None) -> None:
        self.photos.all().delete()
        rows = [
            EventReportPhoto(report=self, url=str(u).strip()[:500], sort_order=idx)
            for idx, u in enumerate((urls or [])[:6])
            if str(u or "").strip()
        ]
        if rows:
            EventReportPhoto.objects.bulk_create(rows)

    def __str__(self) -> str:
        return f"Report: {self.event.title}"


class EventReportPhoto(models.Model):
    """Normalized photograph attachment for an EventReport."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    report = models.ForeignKey(
        EventReport,
        on_delete=models.CASCADE,
        related_name="photos",
    )
    url = models.URLField(max_length=500)
    sort_order = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "event_report_photos"
        ordering = ["sort_order"]
        indexes = [
            models.Index(fields=["report", "sort_order"], name="idx_report_photos_order"),
        ]

    def __str__(self) -> str:
        return f"Photo #{self.sort_order} @ {self.report_id}"


class AuditLog(models.Model):
    """Admin-only activity audit trail for mutating actions across Passiffy."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    actor = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_logs",
    )
    action = models.CharField(max_length=80, db_index=True)
    target_type = models.CharField(max_length=60, db_index=True)
    target_id = models.CharField(max_length=120, blank=True, default="", db_index=True)
    target_label = models.CharField(max_length=255, blank=True, default="")
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "audit_logs"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at", "action"], name="idx_audit_created_action"),
            models.Index(fields=["action", "-created_at"], name="idx_audit_action_created"),
            models.Index(fields=["actor", "-created_at"], name="idx_audit_actor_created"),
            models.Index(fields=["target_type", "target_id"], name="idx_audit_target"),
        ]

    def __str__(self) -> str:
        actor_label = self.actor.email if self.actor_id else "system"
        return f"{self.action} by {actor_label} on {self.target_type}:{self.target_label or self.target_id}"


class Notification(models.Model):
    """User-targeted in-app notifications for approvals and campus activity."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    recipient = models.ForeignKey(
        Profile,
        on_delete=models.CASCADE,
        related_name="notifications",
        db_index=True,
    )
    title = models.CharField(max_length=160)
    message = models.TextField()
    kind = models.CharField(
        max_length=32,
        choices=NotificationKind.choices,
        default=NotificationKind.GENERAL,
        db_index=True,
    )
    link = models.CharField(max_length=300, blank=True, default="")
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "notifications"
        ordering = ["-created_at"]
        indexes = [
            models.Index(
                fields=["recipient", "-created_at"],
                name="idx_notif_recipient_created",
            ),
            models.Index(
                fields=["recipient", "is_read"],
                name="idx_notif_recipient_read",
            ),
            models.Index(
                fields=["is_read", "created_at"],
                name="idx_notif_read_created",
            ),
        ]

    def __str__(self) -> str:
        status_label = "read" if self.is_read else "unread"
        return f"{self.recipient.email}: {self.title} ({status_label})"


class BugReport(models.Model):
    """User- or guest-submitted bug report for platform issues."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    reporter = models.ForeignKey(
        Profile,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="bug_reports",
    )
    reporter_email = models.EmailField(blank=True, default="")
    category = models.CharField(
        max_length=32,
        choices=BugReportCategory.choices,
        default=BugReportCategory.OTHER,
        db_index=True,
    )
    title = models.CharField(max_length=160)
    description = models.TextField()
    page_url = models.CharField(max_length=500, blank=True, default="")
    user_agent = models.CharField(max_length=500, blank=True, default="")
    screenshot_url = models.URLField(max_length=500, null=True, blank=True)
    status = models.CharField(
        max_length=24,
        choices=BugReportStatus.choices,
        default=BugReportStatus.OPEN,
        db_index=True,
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "bug_reports"
        ordering = ["-created_at"]
        indexes = [
            models.Index(
                fields=["-created_at", "status"],
                name="idx_bug_report_created_status",
            ),
            models.Index(
                fields=["status", "-created_at"],
                name="idx_bug_report_status_created",
            ),
            models.Index(
                fields=["category", "-created_at"],
                name="idx_bug_report_cat_created",
            ),
        ]

    def __str__(self) -> str:
        return f"[{self.status}] {self.title}"
