"""Django Admin registrations for all 3NF Passiffy models."""
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from core.models import (
    AuditLog,
    BugReport,
    Community,
    Event,
    EventCollaborator,
    EventLink,
    EventReport,
    EventReportPhoto,
    EventTicket,
    EventUpiAccount,
    Notification,
    Permission,
    Profile,
    Registration,
    Role,
    RolePermission,
    UserRole,
)
from core.services.bootstrap import ensure_user_has_role


@admin.register(Profile)
class ProfileAdmin(UserAdmin):
    model = Profile
    list_display = (
        "email",
        "full_name",
        "account_type",
        "designation",
        "base_role",
        "program_level",
        "department",
        "year_of_study",
        "roll_number",
        "staff_id",
        "is_active",
    )
    list_filter = ("account_type", "designation", "base_role", "program_level", "department", "is_active", "is_staff")
    search_fields = ("email", "full_name", "phone", "roll_number", "staff_id")
    ordering = ("email",)
    raw_id_fields = ("department",)
    fieldsets = (
        (None, {"fields": ("email", "password", "token_version")}),
        ("Personal", {"fields": ("full_name", "phone", "avatar_url")}),
        (
            "Academic / Staff",
            {
                "fields": (
                    "account_type",
                    "designation",
                    "staff_id",
                    "program_level",
                    "department",
                    "year_of_study",
                    "roll_number",
                )
            },
        ),
        ("Permissions", {"fields": ("base_role", "is_active", "is_staff", "is_superuser", "groups", "user_permissions")}),
        ("Important dates", {"fields": ("last_login",)}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": ("email", "full_name", "phone", "base_role", "password1", "password2"),
            },
        ),
    )

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        if not change:
            ensure_user_has_role(obj, department=obj.department)


@admin.register(Permission)
class PermissionAdmin(admin.ModelAdmin):
    list_display = ("key", "description")
    search_fields = ("key", "description")


@admin.register(Role)
class RoleAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "rank", "is_custom", "updated_at")
    list_filter = ("is_custom",)
    search_fields = ("name", "slug")


@admin.register(RolePermission)
class RolePermissionAdmin(admin.ModelAdmin):
    list_display = ("role", "permission")
    list_filter = ("role", "permission")
    raw_id_fields = ("role", "permission")


@admin.register(UserRole)
class UserRoleAdmin(admin.ModelAdmin):
    list_display = ("user", "role", "scope_type", "scope_community", "created_at")
    list_filter = ("scope_type", "role")
    search_fields = ("user__email", "user__full_name", "role__slug")
    raw_id_fields = ("user", "role", "scope_community")


@admin.register(Community)
class CommunityAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "kind", "coordinator", "is_active", "updated_at")
    list_filter = ("kind", "is_active")
    search_fields = ("name", "slug")
    prepopulated_fields = {"slug": ("name",)}
    raw_id_fields = ("coordinator",)


@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "slug",
        "community",
        "status",
        "start_at",
        "is_paid",
        "enable_waitlist",
        "created_by",
        "approved_by",
    )
    list_filter = ("status", "event_mode", "is_paid", "enable_waitlist", "attendance_mode", "community")
    search_fields = ("title", "slug", "venue")
    prepopulated_fields = {"slug": ("title",)}
    raw_id_fields = ("community", "created_by", "approver", "approved_by")


@admin.register(EventLink)
class EventLinkAdmin(admin.ModelAdmin):
    list_display = ("event", "category", "key_or_type", "label", "value", "sort_order")
    list_filter = ("category",)
    raw_id_fields = ("event",)


@admin.register(EventTicket)
class EventTicketAdmin(admin.ModelAdmin):
    list_display = ("name", "event", "price", "capacity", "team_size", "is_paid", "is_active")
    list_filter = ("is_paid", "is_active")
    search_fields = ("name", "event__title")
    raw_id_fields = ("event",)


@admin.register(EventCollaborator)
class EventCollaboratorAdmin(admin.ModelAdmin):
    list_display = ("email", "user", "event", "event_role", "added_by", "created_at")
    list_filter = ("event_role",)
    search_fields = ("email", "event__title", "event__slug")
    raw_id_fields = ("event", "user", "added_by")


@admin.register(EventUpiAccount)
class EventUpiAccountAdmin(admin.ModelAdmin):
    list_display = ("label", "upi_id", "event", "daily_limit", "today_count", "is_active", "last_assigned_at")
    list_filter = ("is_active",)
    search_fields = ("label", "upi_id", "event__title")
    raw_id_fields = ("event",)


@admin.register(Registration)
class RegistrationAdmin(admin.ModelAdmin):
    list_display = (
        "student",
        "event",
        "ticket",
        "amount_snapshot",
        "status",
        "utr_number",
        "morning_scanned_at",
        "afternoon_scanned_at",
    )
    list_filter = ("status", "event")
    search_fields = ("student__email", "student__full_name", "utr_number", "qr_token")
    raw_id_fields = ("event", "ticket", "student", "assigned_upi", "payment_batch_parent")


@admin.register(EventReport)
class EventReportAdmin(admin.ModelAdmin):
    list_display = ("event", "created_by", "generated_pdf_url", "updated_at")
    search_fields = ("event__title",)
    raw_id_fields = ("event", "created_by")


@admin.register(EventReportPhoto)
class EventReportPhotoAdmin(admin.ModelAdmin):
    list_display = ("report", "url", "sort_order", "created_at")
    raw_id_fields = ("report",)


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "actor", "action", "target_type", "target_label")
    list_filter = ("action", "target_type")
    search_fields = ("actor__email", "actor__full_name", "action", "target_label", "target_id")
    readonly_fields = ("id", "actor", "action", "target_type", "target_id", "target_label", "metadata", "created_at")


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ("created_at", "recipient", "kind", "title", "is_read")
    list_filter = ("kind", "is_read")
    search_fields = ("recipient__email", "recipient__full_name", "title", "message")
    raw_id_fields = ("recipient",)


@admin.register(BugReport)
class BugReportAdmin(admin.ModelAdmin):
    list_display = ("title", "category", "status", "reporter", "reporter_email", "created_at")
    list_filter = ("status", "category")
    search_fields = ("title", "description", "reporter_email", "reporter__email")
    readonly_fields = ("id", "created_at", "updated_at")
    raw_id_fields = ("reporter",)
