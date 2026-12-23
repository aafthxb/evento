# Generated migration for Profile account_type, designation, and staff_id

from django.db import migrations, models


def backfill_staff_account_types(apps, schema_editor):
    Profile = apps.get_model("core", "Profile")
    for role in ("teacher", "hod", "principal"):
        Profile.objects.filter(base_role=role).update(
            account_type="staff",
            designation=role,
        )
    Profile.objects.filter(base_role="admin").update(account_type="staff")


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0005_alter_profile_avatar_url"),
    ]

    operations = [
        migrations.AddField(
            model_name="profile",
            name="account_type",
            field=models.CharField(
                choices=[("student", "Student"), ("staff", "Staff")],
                db_index=True,
                default="student",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="profile",
            name="designation",
            field=models.CharField(
                blank=True,
                choices=[
                    ("teacher", "Teacher / Faculty"),
                    ("hod", "HOD"),
                    ("principal", "Principal"),
                ],
                db_index=True,
                max_length=20,
                null=True,
            ),
        ),
        migrations.AddField(
            model_name="profile",
            name="staff_id",
            field=models.CharField(
                blank=True,
                db_index=True,
                max_length=40,
                null=True,
                unique=True,
            ),
        ),
        migrations.RunPython(backfill_staff_account_types, noop_reverse),
    ]
