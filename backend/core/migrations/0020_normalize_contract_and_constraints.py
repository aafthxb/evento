# Non-destructive Step 3 (Contract & Enforce): drop legacy denormalized columns,
# switch FK on_delete policies to PROTECT/CASCADE, and add all 3NF constraints & indexes.

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models
from django.db.models import F, Q
from django.db.models.functions import Lower


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0019_normalize_backfill"),
    ]

    operations = [
        # Swap UserRole constraints off scope_id -> scope_community
        migrations.RemoveConstraint(model_name="userrole", name="uniq_user_role_scoped"),
        migrations.RemoveConstraint(model_name="userrole", name="uniq_user_role_unscoped"),
        migrations.RemoveField(model_name="userrole", name="scope_id"),
        migrations.AddConstraint(
            model_name="userrole",
            constraint=models.UniqueConstraint(
                condition=Q(scope_community__isnull=False),
                fields=("user", "role", "scope_type", "scope_community"),
                name="uniq_user_role_scoped",
            ),
        ),
        migrations.AddConstraint(
            model_name="userrole",
            constraint=models.UniqueConstraint(
                condition=Q(scope_community__isnull=True),
                fields=("user", "role", "scope_type"),
                name="uniq_user_role_unscoped",
            ),
        ),
        migrations.AddConstraint(
            model_name="userrole",
            constraint=models.CheckConstraint(
                condition=(
                    Q(scope_type="global", scope_community__isnull=True)
                    | Q(scope_type="community", scope_community__isnull=False)
                ),
                name="chk_user_role_scope_consistency",
            ),
        ),
        migrations.AddIndex(
            model_name="userrole",
            index=models.Index(
                fields=["user", "scope_type", "scope_community"],
                name="idx_user_role_user_scope",
            ),
        ),
        migrations.AddIndex(
            model_name="userrole",
            index=models.Index(
                fields=["scope_type", "scope_community"],
                name="idx_user_role_scope_comm",
            ),
        ),
        migrations.AddIndex(
            model_name="userrole",
            index=models.Index(
                fields=["role", "scope_type", "scope_community"],
                name="idx_user_role_role_scope",
            ),
        ),

        # Drop legacy denormalized / JSON columns
        migrations.RemoveField(model_name="community", name="lead_user_ids"),
        migrations.RemoveField(model_name="profile", name="department_name"),
        migrations.RemoveField(model_name="role", name="permissions_json"),
        migrations.RemoveField(model_name="event", name="social_links_json"),
        migrations.RemoveField(model_name="event", name="media_links_json"),
        migrations.RemoveField(model_name="eventreport", name="photo_urls"),

        # Community indexes
        migrations.AddIndex(
            model_name="community",
            index=models.Index(fields=["kind", "is_active"], name="idx_comm_kind_active"),
        ),
        migrations.AddIndex(
            model_name="community",
            index=models.Index(fields=["coordinator", "kind"], name="idx_comm_coord_kind"),
        ),

        # Profile constraints, indexes & redundant db_index cleanup
        migrations.AlterField(
            model_name="profile",
            name="email",
            field=models.EmailField(max_length=254, unique=True),
        ),
        migrations.AlterField(
            model_name="profile",
            name="staff_id",
            field=models.CharField(blank=True, max_length=40, null=True, unique=True),
        ),
        migrations.AlterField(
            model_name="profile",
            name="is_active",
            field=models.BooleanField(db_index=True, default=True),
        ),
        migrations.AddConstraint(
            model_name="profile",
            constraint=models.UniqueConstraint(
                Lower("staff_id"),
                condition=Q(staff_id__isnull=False),
                name="uniq_profile_staff_id_ci",
            ),
        ),
        migrations.AddConstraint(
            model_name="profile",
            constraint=models.CheckConstraint(
                condition=(
                    Q(program_level__isnull=True)
                    | Q(year_of_study__isnull=True)
                    | Q(program_level="UG", year_of_study__gte=1, year_of_study__lte=4)
                    | Q(program_level="PG", year_of_study__gte=1, year_of_study__lte=2)
                ),
                name="chk_profile_program_year_bounds",
            ),
        ),
        migrations.AddIndex(
            model_name="profile",
            index=models.Index(fields=["department", "is_active"], name="idx_profile_dept_active"),
        ),
        migrations.AddIndex(
            model_name="profile",
            index=models.Index(
                fields=["department", "program_level", "year_of_study"],
                name="idx_profile_dept_cohort",
            ),
        ),

        # Role constraints
        migrations.AddConstraint(
            model_name="role",
            constraint=models.UniqueConstraint(Lower("name"), name="uniq_role_name_ci"),
        ),
        migrations.AddConstraint(
            model_name="role",
            constraint=models.UniqueConstraint(Lower("slug"), name="uniq_role_slug_ci"),
        ),
        migrations.AddConstraint(
            model_name="role",
            constraint=models.CheckConstraint(
                condition=Q(rank__gte=1, rank__lte=100),
                name="chk_role_rank_bounds",
            ),
        ),

        # Event constraints & indexes
        migrations.AlterField(
            model_name="event",
            name="end_at",
            field=models.DateTimeField(db_index=True),
        ),
        migrations.AlterField(
            model_name="event",
            name="updated_at",
            field=models.DateTimeField(auto_now=True, db_index=True),
        ),
        migrations.AddConstraint(
            model_name="event",
            constraint=models.UniqueConstraint(Lower("slug"), name="uniq_event_slug_ci"),
        ),
        migrations.AddConstraint(
            model_name="event",
            constraint=models.CheckConstraint(
                condition=Q(end_at__gt=F("start_at")),
                name="chk_event_end_after_start",
            ),
        ),
        migrations.AddConstraint(
            model_name="event",
            constraint=models.CheckConstraint(
                condition=Q(registration_fee__gte=0),
                name="chk_event_fee_non_negative",
            ),
        ),
        migrations.AddConstraint(
            model_name="event",
            constraint=models.CheckConstraint(
                condition=Q(max_seats__isnull=True) | Q(max_seats__gte=1),
                name="chk_event_max_seats_pos",
            ),
        ),
        migrations.AddConstraint(
            model_name="event",
            constraint=models.CheckConstraint(
                condition=(
                    Q(reg_open_at__isnull=True)
                    | Q(reg_close_at__isnull=True)
                    | Q(reg_close_at__gte=F("reg_open_at"))
                ),
                name="chk_event_reg_window_valid",
            ),
        ),
        migrations.AddIndex(
            model_name="event",
            index=models.Index(fields=["status", "-start_at"], name="idx_event_status_start"),
        ),
        migrations.AddIndex(
            model_name="event",
            index=models.Index(
                fields=["community", "status", "-start_at"],
                name="idx_event_comm_status_start",
            ),
        ),

        # EventTicket constraints & indexes
        migrations.AddConstraint(
            model_name="eventticket",
            constraint=models.UniqueConstraint(
                "event",
                Lower("name"),
                name="uniq_event_ticket_name_ci",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventticket",
            constraint=models.CheckConstraint(
                condition=Q(price__gte=0),
                name="chk_ticket_price_non_negative",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventticket",
            constraint=models.CheckConstraint(
                condition=Q(capacity__isnull=True) | Q(capacity__gte=1),
                name="chk_ticket_capacity_pos",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventticket",
            constraint=models.CheckConstraint(
                condition=Q(team_size__gte=1),
                name="chk_ticket_team_size_pos",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventticket",
            constraint=models.CheckConstraint(
                condition=Q(price__gt=0, is_paid=True) | Q(price=0, is_paid=False),
                name="chk_ticket_is_paid_matches_price",
            ),
        ),
        migrations.AddIndex(
            model_name="eventticket",
            index=models.Index(fields=["event", "is_active"], name="idx_ticket_event_active"),
        ),

        # EventCollaborator CASCADE on user & CI unique constraints
        migrations.RemoveConstraint(
            model_name="eventcollaborator",
            name="uniq_event_collaborator_email",
        ),
        migrations.AlterField(
            model_name="eventcollaborator",
            name="user",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="event_collaborations",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddConstraint(
            model_name="eventcollaborator",
            constraint=models.UniqueConstraint(
                "event",
                Lower("email"),
                name="uniq_event_collaborator_email_ci",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventcollaborator",
            constraint=models.UniqueConstraint(
                condition=Q(user__isnull=False),
                fields=("event", "user"),
                name="uniq_event_collaborator_user",
            ),
        ),
        migrations.AddIndex(
            model_name="eventcollaborator",
            index=models.Index(fields=["email", "user"], name="idx_collab_email_user"),
        ),

        # EventUpiAccount constraints & indexes
        migrations.AddConstraint(
            model_name="eventupiaccount",
            constraint=models.UniqueConstraint(
                "event",
                Lower("upi_id"),
                name="uniq_event_upi_vpa_ci",
            ),
        ),
        migrations.AddConstraint(
            model_name="eventupiaccount",
            constraint=models.CheckConstraint(
                condition=Q(daily_limit__gte=1),
                name="chk_upi_daily_limit_pos",
            ),
        ),
        migrations.AddIndex(
            model_name="eventupiaccount",
            index=models.Index(
                fields=["event", "is_active", "last_assigned_at"],
                name="idx_upi_event_active_assign",
            ),
        ),

        # Registration PROTECT FKs, constraints & indexes
        migrations.AlterField(
            model_name="registration",
            name="ticket",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="registrations",
                to="core.eventticket",
            ),
        ),
        migrations.AlterField(
            model_name="registration",
            name="assigned_upi",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.PROTECT,
                related_name="assigned_registrations",
                to="core.eventupiaccount",
            ),
        ),
        migrations.AddConstraint(
            model_name="registration",
            constraint=models.CheckConstraint(
                condition=Q(amount_snapshot__gte=0),
                name="chk_reg_amount_non_negative",
            ),
        ),
        migrations.AddConstraint(
            model_name="registration",
            constraint=models.CheckConstraint(
                condition=Q(utr_number__isnull=True) | ~Q(utr_number=""),
                name="chk_reg_utr_not_blank",
            ),
        ),
        migrations.AddConstraint(
            model_name="registration",
            constraint=models.CheckConstraint(
                condition=Q(qr_token__isnull=True) | ~Q(qr_token=""),
                name="chk_reg_qr_not_blank",
            ),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(fields=["event", "status"], name="idx_reg_event_status"),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(
                fields=["event", "ticket", "status"],
                name="idx_reg_event_ticket_status",
            ),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(fields=["student", "-created_at"], name="idx_reg_student_created"),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(fields=["student", "status"], name="idx_reg_student_status"),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(fields=["event", "-updated_at"], name="idx_reg_event_updated"),
        ),
        migrations.AddIndex(
            model_name="registration",
            index=models.Index(fields=["event", "assigned_upi"], name="idx_reg_event_upi"),
        ),

        # AuditLog, Notification & BugReport composite indexes
        migrations.AddIndex(
            model_name="auditlog",
            index=models.Index(fields=["action", "-created_at"], name="idx_audit_action_created"),
        ),
        migrations.AddIndex(
            model_name="auditlog",
            index=models.Index(fields=["actor", "-created_at"], name="idx_audit_actor_created"),
        ),
        migrations.AddIndex(
            model_name="notification",
            index=models.Index(fields=["is_read", "created_at"], name="idx_notif_read_created"),
        ),
        migrations.AddIndex(
            model_name="bugreport",
            index=models.Index(
                fields=["status", "-created_at"],
                name="idx_bug_report_status_created",
            ),
        ),
        migrations.AddIndex(
            model_name="bugreport",
            index=models.Index(
                fields=["category", "-created_at"],
                name="idx_bug_report_cat_created",
            ),
        ),
    ]
