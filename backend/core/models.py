"""PRD Section 19 database models for Passiffy."""
import uuid

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q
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


class ProfileManager(BaseUserManager):
    """Custom manager using email as the unique login identifier."""

    def create_user(self, email: str, password: str | None = None, **extra_fields):
        if not email:
            raise ValueError("An email address is required.")
        normalized_email = self.normalize_email(email).strip().lower()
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
    lead_user_ids = models.JSONField(default=list, blank=True)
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
    email = models.EmailField(unique=True, db_index=True)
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
    department_name = models.CharField(max_length=120, blank=True, default="")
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
        db_index=True,
    )
    base_role = models.CharField(
        max_length=20,
        choices=BaseRole.choices,
        default=BaseRole.STUDENT,
        db_index=True,
    )
    is_active = models.BooleanField(default=True)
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
        ]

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
        if self.department_id:
            self.department_name = self.department.name
        super().save(*args, **kwargs)

    @property
    def academic_label(self) -> str:
        dept = self.department_name or (self.department.name if self.department_id else "")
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


class Role(models.Model):
    """Built-in 7 roles and custom toggleable-permission roles."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80, unique=True)
    slug = models.SlugField(max_length=80, unique=True)
    rank = models.IntegerField(default=10, db_index=True)
    is_custom = models.BooleanField(default=False)
    permissions_json = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "roles"
        ordering = ["-rank", "is_custom", "name"]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.name).replace("-", "_")
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.name


class UserRole(models.Model):
    """Role assignment scoped either globally or to a specific Community UUID."""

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
    scope_id = models.UUIDField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "user_roles"
        constraints = [
            models.UniqueConstraint(
                fields=["user", "role", "scope_type", "scope_id"],
                condition=Q(scope_id__isnull=False),
                name="uniq_user_role_scoped",
            ),
            models.UniqueConstraint(
                fields=["user", "role", "scope_type"],
                condition=Q(scope_id__isnull=True),
                name="uniq_user_role_unscoped",
            ),
        ]

    def clean(self):
        super().clean()
        if self.scope_type == ScopeType.COMMUNITY and not self.scope_id:
            raise ValidationError(
                {"scope_id": "Community-scoped role assignments require scope_id."}
            )
        if self.scope_type == ScopeType.GLOBAL:
            self.scope_id = None

    def __str__(self) -> str:
        scope = f"{self.scope_type}:{self.scope_id}" if self.scope_id else self.scope_type
        return f"{self.user.email} -> {self.role.slug} ({scope})"


class Event(models.Model):
    """Campus event record with scheduling, controls, paid tiers, and template configs."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    slug = models.SlugField(max_length=160, unique=True, db_index=True)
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
    end_at = models.DateTimeField()
    timezone = models.CharField(max_length=64, default="Asia/Kolkata")
    reg_open_at = models.DateTimeField(null=True, blank=True)
    reg_close_at = models.DateTimeField(null=True, blank=True)
    is_registration_closed = models.BooleanField(default=False)
    social_links_json = models.JSONField(default=dict, blank=True)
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
    media_links_json = models.JSONField(default=list, blank=True)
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
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "events"
        ordering = ["-start_at"]

    def save(self, *args, **kwargs):
        if not self.slug:
            self.slug = slugify(self.title)[:150]
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.title} ({self.status})"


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
        on_delete=models.SET_NULL,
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
                fields=["event", "email"],
                name="uniq_event_collaborator_email",
            ),
        ]
        indexes = [
            models.Index(fields=["event", "user"], name="idx_collab_event_user"),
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
        on_delete=models.SET_NULL,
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
        on_delete=models.SET_NULL,
        related_name="assigned_registrations",
    )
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
        ]

    def save(self, *args, **kwargs):
        if self.utr_number is not None:
            self.utr_number = self.utr_number.strip() or None
        if self.qr_token is not None:
            self.qr_token = self.qr_token.strip() or None
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.student.email} -> {self.event.title} ({self.status})"


class EventReport(models.Model):
    """Post-event Q&A report metadata, photo URLs, and generated PDF link."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event = models.OneToOneField(
        Event,
        on_delete=models.CASCADE,
        related_name="report",
    )
    answers_json = models.JSONField(default=dict, blank=True)
    photo_urls = models.JSONField(default=list, blank=True)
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

    def __str__(self) -> str:
        return f"Report: {self.event.title}"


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
        ]

    def __str__(self) -> str:
        return f"[{self.status}] {self.title}"
