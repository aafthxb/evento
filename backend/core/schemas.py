"""Pydantic v2 / Django Ninja schemas for Passiffy."""
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from ninja import Schema
from pydantic import EmailStr, Field, field_validator, model_validator

from core.validation import validate_email_address, validate_indian_phone


class MessageOut(Schema):
    detail: str


# ---------------------------------------------------------------------------
# Auth & Profile Schemas
# ---------------------------------------------------------------------------


class SignupIn(Schema):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    phone: str = Field(min_length=7, max_length=20)
    password: str = Field(min_length=8, max_length=128)
    avatar_url: str | None = None
    account_type: str = "student"
    designation: str | None = None
    staff_id: str | None = Field(default=None, max_length=40)
    role: str | None = None
    base_role: str | None = None
    program_level: Literal["UG", "PG"] | None = None
    department_id: UUID | None = None
    department: str | None = None
    year_of_study: int | None = Field(default=None, ge=1, le=4)
    roll_number: str | None = Field(default=None, max_length=40)

    @field_validator("full_name", "phone")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field cannot be blank.")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("account_type")
    @classmethod
    def normalize_account_type(cls, value: str) -> str:
        return (value or "student").strip().lower()

    @field_validator("designation", "role", "base_role")
    @classmethod
    def normalize_optional_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned or None

    @field_validator("roll_number", "staff_id")
    @classmethod
    def normalize_identifier(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("department")
    @classmethod
    def normalize_department(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_program_year(self) -> "SignupIn":
        if self.program_level == "PG" and self.year_of_study is not None and self.year_of_study > 2:
            raise ValueError("PG students must select 1st Year (1) or 2nd Year (2).")
        if self.program_level == "UG" and self.year_of_study is not None and self.year_of_study > 4:
            raise ValueError("UG students must select 1st through 4th Year (1–4).")
        return self


class LoginIn(Schema):
    email: str
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return validate_email_address(value)


class ForgotPasswordIn(Schema):
    email: str

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return validate_email_address(value)


class ResetPasswordIn(Schema):
    uid: str = Field(min_length=1)
    token: str = Field(min_length=1)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("uid", "token")
    @classmethod
    def strip_required_token(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field cannot be blank.")
        return cleaned


class TokenRefreshIn(Schema):
    refresh: str = Field(min_length=1)


class TokenRefreshOut(Schema):
    access: str


class ProfileUpdateIn(Schema):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    phone: str | None = Field(default=None, min_length=7, max_length=20)
    avatar_url: str | None = None
    account_type: str | None = None
    designation: str | None = None
    staff_id: str | None = Field(default=None, max_length=40)
    program_level: Literal["UG", "PG"] | None = None
    department_id: UUID | None = None
    department: str | None = None
    year_of_study: int | None = Field(default=None, ge=1, le=4)
    roll_number: str | None = Field(default=None, max_length=40)

    @field_validator("account_type", "designation")
    @classmethod
    def normalize_optional_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned or None

    @field_validator("roll_number", "staff_id")
    @classmethod
    def normalize_identifier(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @model_validator(mode="after")
    def validate_program_year(self) -> "ProfileUpdateIn":
        if self.program_level == "PG" and self.year_of_study is not None and self.year_of_study > 2:
            raise ValueError("PG students must select 1st Year (1) or 2nd Year (2).")
        return self


class AdminProfileUpdateIn(Schema):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    account_type: str | None = None
    department_id: UUID | None = None
    department: str | None = None
    program_level: Literal["UG", "PG"] | None = None
    year_of_study: int | None = Field(default=None, ge=1, le=4)
    roll_number: str | None = Field(default=None, max_length=40)
    phone: str | None = Field(default=None, max_length=20)
    designation: str | None = None
    staff_id: str | None = Field(default=None, max_length=40)

    @field_validator("full_name")
    @classmethod
    def normalize_full_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip()

    @field_validator("account_type", "designation")
    @classmethod
    def normalize_optional_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned or None

    @field_validator("program_level", mode="before")
    @classmethod
    def normalize_program_level(cls, value: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, str):
            cleaned = value.strip().upper()
            return cleaned or None
        return value

    @field_validator("roll_number", "staff_id")
    @classmethod
    def normalize_identifier(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("department")
    @classmethod
    def normalize_department(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_program_year(self) -> "AdminProfileUpdateIn":
        if self.program_level == "PG" and self.year_of_study is not None and self.year_of_study > 2:
            raise ValueError("PG students must select 1st Year (1) or 2nd Year (2).")
        return self


class UserRoleOut(Schema):
    id: UUID
    role_id: UUID
    role_slug: str
    role_name: str
    role_rank: int = 10
    scope_type: str
    scope_id: UUID | None = None


class ProfileOut(Schema):
    id: UUID
    full_name: str
    email: str
    phone: str
    avatar_url: str | None = None
    account_type: str = "student"
    designation: str | None = None
    staff_id: str | None = None
    program_level: str | None = None
    department_id: UUID | None = None
    department_name: str = ""
    year_of_study: int | None = None
    roll_number: str | None = None
    base_role: str
    is_superuser: bool = False
    can_manage_roles: bool = False
    can_manage_roles_globally: bool = False
    manageable_role_community_ids: list[UUID] = Field(default_factory=list)
    can_create_accounts: bool = False
    creatable_account_roles: list[str] = Field(default_factory=list)
    account_creation_department_ids: list[UUID] = Field(default_factory=list)
    max_role_rank: int = 0
    academic_label: str = ""
    roles: list[UserRoleOut] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)
    linked_collaborations_count: int = 0
    created_at: datetime


class AuthTokenOut(Schema):
    access: str
    refresh: str
    user: ProfileOut


class AccountCreateIn(Schema):
    full_name: str = Field(min_length=2, max_length=150)
    email: str
    phone: str
    password: str | None = Field(default=None, max_length=128)
    avatar_url: str | None = None
    account_type: str = "student"
    designation: str | None = None
    staff_id: str | None = Field(default=None, max_length=40)
    role: str | None = None
    base_role: str | None = None
    program_level: Literal["UG", "PG"] | None = None
    department_id: UUID | None = None
    department: str | None = None
    year_of_study: int | None = Field(default=None, ge=1, le=4)
    roll_number: str | None = Field(default=None, max_length=40)
    role_id: UUID | None = None
    role_scope_id: UUID | None = None

    @field_validator("full_name")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("This field cannot be blank.")
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return validate_email_address(value)

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value: str) -> str:
        return validate_indian_phone(value)

    @field_validator("password")
    @classmethod
    def normalize_optional_password(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value.strip():
            return None
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters long.")
        return value

    @field_validator("account_type")
    @classmethod
    def normalize_account_type(cls, value: str) -> str:
        return (value or "student").strip().lower()

    @field_validator("designation", "role", "base_role")
    @classmethod
    def normalize_optional_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned or None

    @field_validator("roll_number", "staff_id")
    @classmethod
    def normalize_identifier(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None

    @field_validator("department")
    @classmethod
    def normalize_department(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_program_year(self) -> "AccountCreateIn":
        if self.program_level == "PG" and self.year_of_study is not None and self.year_of_study > 2:
            raise ValueError("PG students must select 1st Year (1) or 2nd Year (2).")
        if self.program_level == "UG" and self.year_of_study is not None and self.year_of_study > 4:
            raise ValueError("UG students must select 1st through 4th Year (1–4).")
        return self


class AccountCreateOut(Schema):
    user: ProfileOut
    generated_password: str | None = None


class BulkImportRowResultOut(Schema):
    row_number: int
    email: str = ""
    full_name: str = ""
    role: str = ""
    department: str = ""
    status: Literal["created", "failed"]
    reason: str = ""
    generated_password: str | None = None


class BulkImportOut(Schema):
    total_rows: int
    created_count: int
    failed_count: int
    results: list[BulkImportRowResultOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Role & Community Schemas
# ---------------------------------------------------------------------------


class RoleOut(Schema):
    id: UUID
    name: str
    slug: str
    rank: int = 10
    is_custom: bool
    permissions_json: dict[str, bool] = Field(default_factory=dict)


class RoleCreateIn(Schema):
    name: str = Field(min_length=2, max_length=80)
    slug: str | None = None
    rank: int = Field(default=10, ge=1, le=100)
    permissions_json: dict[str, bool] = Field(default_factory=dict)


class RoleUpdateIn(Schema):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    slug: str | None = None
    rank: int | None = Field(default=None, ge=1, le=100)
    permissions_json: dict[str, bool] | None = None


class RoleAssignIn(Schema):
    role_id: UUID
    user_email: EmailStr | None = None
    user_id: UUID | None = None
    scope_type: Literal["global", "community"] = "global"
    scope_id: UUID | None = None


class RoleAssignmentOut(Schema):
    id: UUID | None = None
    user_id: UUID
    user_full_name: str
    user_email: str
    user_base_role: str = ""
    user_account_type: str = ""
    user_is_superuser: bool = False
    user_department_id: UUID | None = None
    user_department_name: str = ""
    user_avatar_url: str | None = None
    user_program_level: str | None = None
    user_year_of_study: int | None = None
    user_roll_number: str | None = None
    user_designation: str | None = None
    user_staff_id: str | None = None
    user_phone: str = ""
    has_role: bool = True
    role_id: UUID | None = None
    role_slug: str | None = None
    role_name: str | None = None
    role_rank: int | None = None
    scope_type: str | None = None
    scope_id: UUID | None = None
    community_name: str | None = None


class RoleAssignmentUpdateIn(Schema):
    role_id: UUID
    scope_type: Literal["global", "community"] = "global"
    scope_id: UUID | None = None


class RoleAssignmentBulkIn(Schema):
    action: Literal["add_role", "change_role", "unassign", "delete_accounts"]
    assignment_ids: list[UUID] = Field(default_factory=list)
    user_ids: list[UUID] = Field(default_factory=list)
    role_id: UUID | None = None
    scope_type: Literal["global", "community"] = "global"
    scope_id: UUID | None = None


class RoleAssignmentBulkItemOut(Schema):
    id: str
    label: str = ""
    status: Literal["succeeded", "skipped", "failed"]
    reason: str = ""


class RoleAssignmentBulkOut(Schema):
    action: Literal["add_role", "change_role", "unassign", "delete_accounts"]
    processed_count: int
    succeeded_count: int
    failed_count: int
    detail: str
    results: list[RoleAssignmentBulkItemOut] = Field(default_factory=list)


class CommunityOut(Schema):
    id: UUID
    name: str
    slug: str
    kind: Literal["department", "club"]
    description: str = ""
    logo_url: str | None = None
    is_active: bool
    coordinator_id: UUID | None = None
    coordinator_name: str | None = None
    lead_user_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class CommunityCreateIn(Schema):
    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=120)
    kind: Literal["department", "club"]
    description: str = ""
    logo_url: str | None = None
    is_active: bool = True
    coordinator_id: UUID | None = None
    lead_user_ids: list[UUID] = Field(default_factory=list)


class CommunityUpdateIn(Schema):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=120)
    kind: Literal["department", "club"] | None = None
    description: str | None = None
    logo_url: str | None = None
    is_active: bool | None = None


class CommunityLeadershipIn(Schema):
    coordinator_id: UUID | None = None
    coordinator_email: EmailStr | None = None
    lead_user_ids: list[UUID] = Field(default_factory=list)
    lead_emails: list[EmailStr] | None = None


class UserDirectoryOut(Schema):
    id: UUID
    full_name: str
    email: str
    base_role: str
    department_name: str = ""


# ---------------------------------------------------------------------------
# Event, Ticket, Collaborator, UPI, Registration & Report Schemas
# ---------------------------------------------------------------------------


class EventTicketOut(Schema):
    id: UUID
    event_id: UUID
    name: str
    description: str = ""
    price: Decimal
    capacity: int | None = None
    is_paid: bool
    team_size: int
    is_active: bool


class EventCollaboratorOut(Schema):
    id: UUID
    event_id: UUID
    email: str
    user_id: UUID | None = None
    event_role: Literal["editor", "scanner", "verifier", "co_organizer"]
    added_by_id: UUID | None = None
    created_at: datetime


class EventUpiAccountOut(Schema):
    id: UUID
    event_id: UUID
    label: str
    upi_id: str
    qr_image_url: str | None = None
    daily_limit: int
    today_count: int
    is_active: bool
    last_assigned_at: datetime | None = None


class EventOut(Schema):
    id: UUID
    slug: str
    title: str
    description_rich_html: str = ""
    logo_url: str | None = None
    banner_url: str | None = None
    event_mode: Literal["in_person", "online"]
    venue: str = ""
    venue_details: str = ""
    meeting_url: str | None = None
    start_at: datetime
    end_at: datetime
    timezone: str
    reg_open_at: datetime | None = None
    reg_close_at: datetime | None = None
    is_registration_closed: bool
    social_links_json: dict[str, Any] = Field(default_factory=dict)
    community_id: UUID
    status: str
    approver_id: UUID | None = None
    approved_by_id: UUID | None = None
    approval_notes: str = ""
    enable_waitlist: bool
    is_paid: bool
    has_multiple_tickets: bool
    registration_fee: Decimal
    attendance_mode: Literal["single", "dual"]
    media_links_json: list[dict[str, Any]] = Field(default_factory=list)
    ticket_template_url: str | None = None
    ticket_config_json: dict[str, Any] = Field(default_factory=dict)
    cert_template_url: str | None = None
    cert_config_json: dict[str, Any] = Field(default_factory=dict)
    max_seats: int | None = None
    created_by_id: UUID
    created_at: datetime
    updated_at: datetime


class RegistrationOut(Schema):
    id: UUID
    event_id: UUID
    ticket_id: UUID | None = None
    student_id: UUID
    assigned_upi_id: UUID | None = None
    utr_number: str | None = None
    payment_screenshot_url: str | None = None
    payment_note: str = ""
    qr_token: str | None = None
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    status: str
    certificate_sent_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class EventReportOut(Schema):
    id: UUID
    event_id: UUID
    answers_json: dict[str, Any] = Field(default_factory=dict)
    photo_urls: list[str] = Field(default_factory=list)
    generated_pdf_url: str | None = None
    created_by_id: UUID | None = None
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Phase 2: Events, Approval Routing, Collaborators & Past Attendance Schemas
# ---------------------------------------------------------------------------


TimelineBucket = Literal["ongoing", "upcoming", "past"]
EventStatusLiteral = Literal["draft", "pending_approval", "published", "completed", "rejected"]
CollaboratorRoleLiteral = Literal["editor", "scanner", "verifier", "co_organizer"]


class EventCreatorSummaryOut(Schema):
    id: UUID
    full_name: str
    email: str = ""
    role: str = ""


class EventSummaryOut(Schema):
    id: UUID
    slug: str
    title: str
    logo_url: str | None = None
    banner_url: str | None = None
    event_mode: Literal["in_person", "online"]
    venue: str = ""
    venue_details: str = ""
    start_at: datetime
    end_at: datetime
    timezone: str
    reg_open_at: datetime | None = None
    reg_close_at: datetime | None = None
    is_registration_closed: bool
    community_id: UUID
    community_name: str
    community_slug: str
    community_kind: Literal["department", "club"]
    status: EventStatusLiteral
    enable_waitlist: bool
    is_paid: bool
    has_multiple_tickets: bool
    registration_fee: Decimal
    max_seats: int | None = None
    registered_count: int = 0
    timeline_bucket: TimelineBucket
    can_approve: bool = False
    created_by: EventCreatorSummaryOut | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    submitted_at: datetime | None = None


class EventDetailOut(EventOut):
    community_name: str
    community_slug: str
    community_kind: Literal["department", "club"]
    created_by_name: str = ""
    created_by: EventCreatorSummaryOut | None = None
    approver_name: str | None = None
    approved_by_name: str | None = None
    registered_count: int = 0
    timeline_bucket: TimelineBucket
    can_edit: bool = False
    can_delete: bool = False
    can_approve: bool = False
    can_publish_direct: bool = False
    can_manage_collaborators: bool = False
    can_view_manage: bool = False
    can_customize_templates: bool = False
    can_scan: bool = False
    can_verify: bool = False
    can_manage_certificates: bool = False
    can_generate_od: bool = False
    can_create_report: bool = False
    submitted_at: datetime | None = None
    tickets: list["EventTicketPublicOut"] = Field(default_factory=list)


class EventCreateIn(Schema):
    title: str = Field(min_length=3, max_length=200)
    slug: str | None = Field(default=None, max_length=160)
    community_id: UUID
    description_rich_html: str = ""
    logo_url: str | None = None
    banner_url: str | None = None
    event_mode: Literal["in_person", "online"] = "in_person"
    venue: str = ""
    venue_details: str = ""
    meeting_url: str | None = None
    start_at: datetime
    end_at: datetime
    timezone: str = "Asia/Kolkata"
    reg_open_at: datetime | None = None
    reg_close_at: datetime | None = None
    is_registration_closed: bool = False
    social_links_json: dict[str, Any] = Field(default_factory=dict)
    enable_waitlist: bool = False
    is_paid: bool = False
    has_multiple_tickets: bool = False
    registration_fee: Decimal = Decimal("0")
    attendance_mode: Literal["single", "dual"] = "single"
    media_links_json: list[dict[str, Any]] = Field(default_factory=list)
    max_seats: int | None = Field(default=None, ge=1)
    publish: bool = False

    @model_validator(mode="after")
    def validate_schedule(self) -> "EventCreateIn":
        if self.end_at <= self.start_at:
            raise ValueError("End time must be after start time.")
        return self


class EventUpdateIn(Schema):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    slug: str | None = Field(default=None, max_length=160)
    community_id: UUID | None = None
    description_rich_html: str | None = None
    logo_url: str | None = None
    banner_url: str | None = None
    event_mode: Literal["in_person", "online"] | None = None
    venue: str | None = None
    venue_details: str | None = None
    meeting_url: str | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    timezone: str | None = None
    reg_open_at: datetime | None = None
    reg_close_at: datetime | None = None
    is_registration_closed: bool | None = None
    social_links_json: dict[str, Any] | None = None
    enable_waitlist: bool | None = None
    is_paid: bool | None = None
    has_multiple_tickets: bool | None = None
    registration_fee: Decimal | None = None
    attendance_mode: Literal["single", "dual"] | None = None
    media_links_json: list[dict[str, Any]] | None = None
    max_seats: int | None = None


class EventApprovalIn(Schema):
    action: Literal[
        "submit",
        "approve",
        "reject",
        "complete",
        "publish",
        "unpublish",
        "withdraw",
        "reopen",
    ]
    approval_notes: str = ""


class CollaboratorInviteIn(Schema):
    email: EmailStr
    event_role: CollaboratorRoleLiteral

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class CollaboratorOut(Schema):
    id: UUID
    event_id: UUID
    email: str
    user_id: UUID | None = None
    user_name: str | None = None
    event_role: CollaboratorRoleLiteral
    is_pending: bool
    added_by_id: UUID | None = None
    created_at: datetime


class PastParticipantOut(Schema):
    registration_id: UUID
    student_id: UUID
    full_name: str
    email: str
    phone: str
    program_level: str | None = None
    department_name: str = ""
    year_of_study: int | None = None
    roll_number: str | None = None
    ticket_name: str | None = None
    status: str
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    certificate_sent_at: datetime | None = None


# ---------------------------------------------------------------------------
# Phase 3: Ticketing, Multi-UPI Pool, Registration, Verification & Templates
# ---------------------------------------------------------------------------


class EventTicketPublicOut(Schema):
    id: UUID
    event_id: UUID
    name: str
    description: str = ""
    price: Decimal
    capacity: int | None = None
    is_paid: bool
    team_size: int
    is_active: bool
    registered_count: int = 0
    seats_remaining: int | None = None


class EventTicketIn(Schema):
    name: str = Field(min_length=2, max_length=120)
    description: str = ""
    price: Decimal = Field(default=Decimal("0"), ge=0)
    capacity: int | None = Field(default=None, ge=1)
    team_size: int = Field(default=1, ge=1, le=20)
    is_active: bool = True


class EventTicketUpdateIn(Schema):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = None
    price: Decimal | None = Field(default=None, ge=0)
    capacity: int | None = None
    team_size: int | None = Field(default=None, ge=1, le=20)
    is_active: bool | None = None


class EventUpiAccountIn(Schema):
    label: str = Field(min_length=2, max_length=120)
    upi_id: str = Field(min_length=3, max_length=120)
    qr_image_url: str | None = None
    daily_limit: int = Field(default=18, ge=1, le=500)
    is_active: bool = True


class EventUpiAccountUpdateIn(Schema):
    label: str | None = Field(default=None, min_length=2, max_length=120)
    upi_id: str | None = Field(default=None, min_length=3, max_length=120)
    qr_image_url: str | None = None
    daily_limit: int | None = Field(default=None, ge=1, le=500)
    is_active: bool | None = None


class UpiSubtotalOut(Schema):
    upi_account_id: UUID
    label: str
    upi_id: str
    daily_limit: int
    today_count: int
    is_active: bool
    verified_count: int
    verified_amount: Decimal
    pending_count: int
    pending_amount: Decimal


class RegisterEventIn(Schema):
    ticket_ids: list[UUID] = Field(default_factory=list)
    payment_note: str = ""
    roll_number: str | None = None


class PaymentSubmitIn(Schema):
    registration_ids: list[UUID] = Field(min_length=1)
    utr_number: str = Field(min_length=12, max_length=12)
    payment_screenshot_url: str | None = None
    payment_note: str = ""


class VerifyRegistrationIn(Schema):
    action: Literal["approve_waitlist", "reject_waitlist", "verify_payment", "reject_payment"]
    note: str = ""


class GuestLookupOut(Schema):
    found: bool
    already_registered: bool = False
    full_name: str = ""
    email: str = ""
    phone: str = ""
    department_name: str = ""
    program_level: str | None = None
    year_of_study: int | None = None
    academic_label: str = ""


class ManualGuestIn(Schema):
    email: EmailStr
    status: Literal["registered", "waitlisted", "attended"] = "registered"
    full_name: str = ""
    phone: str = ""
    department: str | None = None
    program_level: Literal["UG", "PG"] | None = None
    year_of_study: int | None = Field(default=None, ge=1, le=4)
    ticket_id: UUID | None = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("full_name", "phone")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return (value or "").strip()

    @field_validator("department")
    @classmethod
    def normalize_department(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def validate_program_year(self) -> "ManualGuestIn":
        if self.program_level == "PG" and self.year_of_study is not None and self.year_of_study > 2:
            raise ValueError("PG students must select 1st Year (1) or 2nd Year (2).")
        if self.program_level == "UG" and self.year_of_study is not None and self.year_of_study > 4:
            raise ValueError("UG students must select 1st through 4th Year (1–4).")
        return self


class StudentRegistrationOut(Schema):
    id: UUID
    event_id: UUID
    event_slug: str
    event_title: str
    event_start_at: datetime
    event_end_at: datetime
    event_venue: str = ""
    event_mode: str = "in_person"
    community_name: str = ""
    attendance_mode: str = "single"
    timeline_bucket: TimelineBucket
    ticket_id: UUID | None = None
    ticket_name: str | None = None
    team_size: int = 1
    amount: Decimal
    student_id: UUID
    student_name: str
    student_email: str
    student_phone: str = ""
    student_roll_number: str | None = None
    student_department_name: str = ""
    student_program_level: str | None = None
    student_year_of_study: int | None = None
    student_academic_label: str = ""
    assigned_upi_id: UUID | None = None
    assigned_upi_label: str | None = None
    assigned_upi_vpa: str | None = None
    assigned_upi_today_count: int | None = None
    assigned_upi_daily_limit: int | None = None
    upi_deep_link: str | None = None
    utr_number: str | None = None
    payment_screenshot_url: str | None = None
    payment_note: str = ""
    qr_token: str | None = None
    ticket_template_url: str | None = None
    ticket_config_json: dict[str, Any] | None = None
    status: str
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    certificate_sent_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class PaymentQueueOut(Schema):
    upi_subtotals: list[UpiSubtotalOut] = Field(default_factory=list)
    verified_total: Decimal = Decimal("0")
    pending_total: Decimal = Decimal("0")
    waitlisted_count: int = 0
    payment_pending_count: int = 0
    verified_count: int = 0
    registrations: list[StudentRegistrationOut] = Field(default_factory=list)


class UploadResultOut(Schema):
    url: str
    storage_backend: str


class EventTemplatesOut(Schema):
    event_id: UUID
    ticket_template_url: str | None = None
    ticket_config_json: dict[str, Any] = Field(default_factory=dict)
    cert_template_url: str | None = None
    cert_config_json: dict[str, Any] = Field(default_factory=dict)


class TemplateConfigUpdateIn(Schema):
    ticket_template_url: str | None = None
    ticket_config_json: dict[str, Any] | None = None
    cert_template_url: str | None = None
    cert_config_json: dict[str, Any] | None = None


class TemplatePreviewIn(Schema):
    kind: Literal["ticket", "certificate"] = "certificate"
    student_id: UUID | None = None
    send_test_email: bool = False
    test_email: EmailStr | None = None


class TemplatePreviewOut(Schema):
    kind: Literal["ticket", "certificate"]
    values: dict[str, str]
    template_url: str | None = None
    config: dict[str, Any]
    email_sent: bool = False
    email_detail: str = ""


# ---------------------------------------------------------------------------
# Phase 4 & 5: Attendance Scanner, Certificates, OD Letters & Reports
# ---------------------------------------------------------------------------


class AttendanceScanIn(Schema):
    qr_token: str | None = None
    registration_id: UUID | None = None
    session: Literal["auto", "morning", "afternoon"] = "auto"
    ticket_id: UUID | None = None
    source: Literal["qr", "manual"] = "qr"


class AttendanceScanOut(Schema):
    registration_id: UUID
    student_name: str
    student_email: str
    student_phone: str = ""
    student_roll_number: str | None = None
    student_department_name: str = ""
    student_program_level: str | None = None
    student_year_of_study: int | None = None
    student_academic_label: str = ""
    ticket_id: UUID | None = None
    ticket_name: str | None = None
    qr_token: str | None = None
    attendance_mode: Literal["single", "dual"]
    recorded_session: Literal["single", "morning", "afternoon"]
    status: str
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    already_scanned: bool = False
    outcome: Literal["attended", "partial", "already_attended", "already_scanned_session"]
    message: str
    detail: str | None = None


class AttendanceEntryOut(Schema):
    registration_id: UUID
    student_id: UUID
    full_name: str
    email: str
    phone: str = ""
    roll_number: str | None = None
    academic_label: str = ""
    program_level: str | None = None
    department_name: str = ""
    year_of_study: int | None = None
    ticket_id: UUID | None = None
    ticket_name: str | None = None
    qr_token: str | None = None
    status: str
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    certificate_sent_at: datetime | None = None


class AttendanceRosterOut(Schema):
    event_id: UUID
    attendance_mode: Literal["single", "dual"]
    total_confirmed: int = 0
    attended_count: int = 0
    partial_count: int = 0
    pending_scan_count: int = 0
    morning_count: int = 0
    afternoon_count: int = 0
    tickets: list[EventTicketPublicOut] = Field(default_factory=list)
    entries: list[AttendanceEntryOut] = Field(default_factory=list)


class MyCertificateOut(Schema):
    registration_id: UUID
    event_id: UUID
    event_slug: str
    event_title: str
    community_name: str = ""
    event_start_at: datetime
    event_end_at: datetime
    ticket_name: str | None = None
    attendance_mode: Literal["single", "dual"]
    status: str
    morning_scanned_at: datetime | None = None
    afternoon_scanned_at: datetime | None = None
    certificate_sent_at: datetime | None = None
    cert_id: str
    is_eligible: bool
    ineligible_reason: str = ""


class CertificateRecipientStatusOut(Schema):
    registration_id: UUID
    full_name: str
    email: str
    academic_label: str = ""
    ticket_name: str | None = None
    cert_id: str
    certificate_sent_at: datetime | None = None


class CertificateStatusOut(Schema):
    event_id: UUID
    attendance_mode: Literal["single", "dual"]
    total_attended: int = 0
    total_partial: int = 0
    total_sent: int = 0
    remaining_unsent: int = 0
    recipients: list[CertificateRecipientStatusOut] = Field(default_factory=list)


class CertificateBatchIn(Schema):
    batch_size: int = Field(default=15, ge=1, le=20)
    resend_already_sent: bool = False


class CertificateBatchOut(Schema):
    event_id: UUID
    batch_size: int
    processed_count: int
    sent_count: int
    failed_count: int
    total_eligible: int
    total_sent: int
    remaining_count: int
    sent_emails: list[str] = Field(default_factory=list)
    errors: list[dict[str, str]] = Field(default_factory=list)
    emails_disabled: bool = False
    detail: str = ""


class OdStudentOut(Schema):
    registration_id: UUID
    full_name: str
    roll_number: str | None = None
    email: str
    phone: str = ""
    ticket_name: str | None = None
    status: str


class OdCohortGroupOut(Schema):
    program_level: str
    year_of_study: int | None = None
    cohort_label: str
    students: list[OdStudentOut] = Field(default_factory=list)


class OdDepartmentGroupOut(Schema):
    department_name: str
    department_slug: str
    attendee_count: int = 0
    cohorts: list[OdCohortGroupOut] = Field(default_factory=list)


class OdLettersPreviewOut(Schema):
    event_id: UUID
    event_title: str
    community_name: str
    event_date_label: str
    venue: str
    attendance_mode: Literal["single", "dual"]
    total_attendees: int = 0
    departments: list[OdDepartmentGroupOut] = Field(default_factory=list)


class AttendanceBreakdownDeptOut(Schema):
    department_name: str
    program_level: str
    year_of_study: int | None = None
    cohort_label: str
    count: int = 0


class AttendanceBreakdownTicketOut(Schema):
    ticket_name: str
    registered: int = 0
    attended: int = 0


class AttendanceBreakdownOut(Schema):
    total_registered: int = 0
    attended_count: int = 0
    partial_count: int = 0
    absent_count: int = 0
    attendance_rate_pct: float = 0.0
    by_department: list[AttendanceBreakdownDeptOut] = Field(default_factory=list)
    by_ticket: list[AttendanceBreakdownTicketOut] = Field(default_factory=list)


class EventReportUpsertIn(Schema):
    answers_json: dict[str, Any] = Field(default_factory=dict)
    photo_urls: list[str] = Field(default_factory=list, max_length=6)


class EventReportDetailOut(Schema):
    id: UUID | None = None
    event_id: UUID
    answers_json: dict[str, Any] = Field(default_factory=dict)
    photo_urls: list[str] = Field(default_factory=list)
    generated_pdf_url: str | None = None
    updated_at: datetime | None = None
    attendance_breakdown: AttendanceBreakdownOut


# ---------------------------------------------------------------------------
# Admin-Only Audit Logs
# ---------------------------------------------------------------------------


class AuditLogOut(Schema):
    id: UUID
    actor_id: UUID | None = None
    actor_name: str = ""
    actor_email: str = ""
    action: str
    target_type: str
    target_id: str = ""
    target_label: str = ""
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class AuditLogListOut(Schema):
    items: list[AuditLogOut] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 25
    total_pages: int = 1
    available_actions: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------

NotificationKindLiteral = Literal[
    "event_approved",
    "event_rejected",
    "event_pending_approval",
    "general",
]


class NotificationOut(Schema):
    id: UUID
    title: str
    message: str
    kind: NotificationKindLiteral
    link: str = ""
    is_read: bool
    created_at: datetime


class NotificationListOut(Schema):
    items: list[NotificationOut] = Field(default_factory=list)
    unread_count: int = 0


class NotificationReadAllOut(Schema):
    marked_count: int = 0
    unread_count: int = 0


# ---------------------------------------------------------------------------
# Bug Reports
# ---------------------------------------------------------------------------

BugReportCategoryLiteral = Literal[
    "ui_layout",
    "tickets_qr",
    "payments",
    "permissions",
    "other",
]

BugReportStatusLiteral = Literal[
    "open",
    "in_progress",
    "resolved",
    "closed",
]


class BugReportOut(Schema):
    id: UUID
    reporter_id: UUID | None = None
    reporter_name: str | None = None
    reporter_email: str = ""
    category: BugReportCategoryLiteral
    title: str
    description: str
    page_url: str = ""
    user_agent: str = ""
    screenshot_url: str | None = None
    status: BugReportStatusLiteral
    created_at: datetime
    updated_at: datetime


class BugReportListOut(Schema):
    items: list[BugReportOut] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 25
    total_pages: int = 1


class BugReportStatusUpdateIn(Schema):
    status: BugReportStatusLiteral
