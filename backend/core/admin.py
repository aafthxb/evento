"""Django Admin registrations for all PRD Section 19 models."""
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from core.models import (
    AuditLog,
    BugReport,
    Community,
    Event,
    EventCollaborator,
    EventReport,
    EventTicket,
    EventUpiAccount,
    Notification,
    Profile,
    Registration,
    Role,
    UserRole,
)
from core.services.bootstrap import ensure_user_has_role


@admin.register(Profile)
class ProfileAdmin(UserAdmin):
    model = Profile
    list_display = ("email", "full_name", "base_role", "program_level", "department", "year_of_study", "roll_number", "is_active")
    list_filter = ("base_role", "program_level", "department", "is_active", "is_staff")
    search_fields = ("email", "full_name", "phone", "roll_number")
    ordering = ("email",)
    fieldsets = (
        (None, {"fields": ("email", "password")}),
        ("Personal", {"fields": ("full_name", "phone", "avatar_url")}),
        ("Academic", {"fields": ("program_level", "department", "department_name", "year_of_study", "roll_number")}),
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
            ensure_user_has_role(obj)


@admin.register(Role)
class RoleAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "rank", "is_custom", "updated_at")
    list_filter = ("is_custom",)
    search_fields = ("name", "slug")


@admin.register(UserRole)
class UserRoleAdmin(admin.ModelAdmin):
    list_display = ("user", "role", "scope_type", "scope_id", "created_at")
    list_filter = ("scope_type", "role")
    search_fields = ("user__email", "user__full_name", "role__slug")


@admin.register(Community)
class CommunityAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "kind", "coordinator", "is_active", "updated_at")
    list_filter = ("kind", "is_active")
    search_fields = ("name", "slug")
    prepopulated_fields = {"slug": ("name",)}


@admin.register(Event)
class EventAdmin(admin.ModelAdmin):
    list_display = ("title", "slug", "community", "status", "start_at", "is_paid", "enable_waitlist", "created_by")
    list_filter = ("status", "event_mode", "is_paid", "enable_waitlist", "attendance_mode", "community")
    search_fields = ("title", "slug", "venue")
    prepopulated_fields = {"slug": ("title",)}


@admin.register(EventTicket)
class EventTicketAdmin(admin.ModelAdmin):
    list_display = ("name", "event", "price", "capacity", "team_size", "is_paid", "is_active")
    list_filter = ("is_paid", "is_active")
    search_fields = ("name", "event__title")


@admin.register(EventCollaborator)
class EventCollaboratorAdmin(admin.ModelAdmin):
    list_display = ("email", "user", "event", "event_role", "added_by", "created_at")
    list_filter = ("event_role",)
    search_fields = ("email", "event__title", "event__slug")


@admin.register(EventUpiAccount)
class EventUpiAccountAdmin(admin.ModelAdmin):
    list_display = ("label", "upi_id", "event", "daily_limit", "today_count", "is_active", "last_assigned_at")
    list_filter = ("is_active",)
    search_fields = ("label", "upi_id", "event__title")


@admin.register(Registration)
class RegistrationAdmin(admin.ModelAdmin):
    list_display = ("student", "event", "ticket", "status", "utr_number", "morning_scanned_at", "afternoon_scanned_at")
    list_filter = ("status", "event")
    search_fields = ("student__email", "student__full_name", "utr_number", "qr_token")


@admin.register(EventReport)
class EventReportAdmin(admin.ModelAdmin):
    list_display = ("event", "created_by", "generated_pdf_url", "updated_at")
    search_fields = ("event__title",)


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


@admin.register(BugReport)
class BugReportAdmin(admin.ModelAdmin):
    list_display = ("title", "category", "status", "reporter", "reporter_email", "created_at")
    list_filter = ("status", "category")
    search_fields = ("title", "description", "reporter_email", "reporter__email")
    readonly_fields = ("id", "created_at", "updated_at")
