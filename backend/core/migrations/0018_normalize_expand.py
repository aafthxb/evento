# Non-destructive Step 1 (Expand): add normalized tables and transitional columns.

import django.db.models.deletion
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0017_bugreport"),
    ]

    operations = [
        migrations.CreateModel(
            name="Permission",
            fields=[
                ("key", models.CharField(max_length=64, primary_key=True, serialize=False)),
                ("description", models.CharField(blank=True, default="", max_length=255)),
            ],
            options={
                "db_table": "permissions",
                "ordering": ["key"],
            },
        ),
        migrations.CreateModel(
            name="RolePermission",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "permission",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="role_links",
                        to="core.permission",
                    ),
                ),
                (
                    "role",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="role_permissions",
                        to="core.role",
                    ),
                ),
            ],
            options={
                "db_table": "role_permissions",
                "constraints": [
                    models.UniqueConstraint(fields=("role", "permission"), name="uniq_role_permission"),
                ],
                "indexes": [
                    models.Index(fields=["role", "permission"], name="idx_role_perm_role_perm"),
                ],
            },
        ),
        migrations.CreateModel(
            name="EventLink",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "category",
                    models.CharField(
                        choices=[("social", "Social"), ("media", "Media")],
                        db_index=True,
                        max_length=16,
                    ),
                ),
                ("key_or_type", models.CharField(blank=True, default="", max_length=64)),
                ("label", models.CharField(blank=True, default="", max_length=160)),
                ("value", models.CharField(max_length=500)),
                ("sort_order", models.PositiveSmallIntegerField(default=0)),
                (
                    "event",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="links",
                        to="core.event",
                    ),
                ),
            ],
            options={
                "db_table": "event_links",
                "ordering": ["category", "sort_order"],
                "indexes": [
                    models.Index(
                        fields=["event", "category", "sort_order"],
                        name="idx_event_links_cat_order",
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="EventReportPhoto",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("url", models.URLField(max_length=500)),
                ("sort_order", models.PositiveSmallIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "report",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="photos",
                        to="core.eventreport",
                    ),
                ),
            ],
            options={
                "db_table": "event_report_photos",
                "ordering": ["sort_order"],
                "indexes": [
                    models.Index(fields=["report", "sort_order"], name="idx_report_photos_order"),
                ],
            },
        ),
        migrations.AddField(
            model_name="profile",
            name="token_version",
            field=models.PositiveIntegerField(default=1),
        ),
        migrations.AddField(
            model_name="userrole",
            name="scope_community",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="scoped_user_roles",
                to="core.community",
            ),
        ),
        migrations.AddField(
            model_name="registration",
            name="payment_batch_parent",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="batch_children",
                to="core.registration",
            ),
        ),
        migrations.AddField(
            model_name="registration",
            name="amount_snapshot",
            field=models.DecimalField(decimal_places=2, default=0, max_digits=10),
        ),
    ]
