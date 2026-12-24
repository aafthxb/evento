# Idempotently seed accounts.create, accounts.edit, accounts.delete, and logs.view permissions on built-in roles.

from django.db import migrations

NEW_PERMISSIONS = (
    "accounts.create",
    "accounts.edit",
    "accounts.delete",
    "logs.view",
)


def seed_admin_account_and_log_permissions(apps, schema_editor):
    Role = apps.get_model("core", "Role")

    for role in Role.objects.filter(slug__in=("admin", "super_admin")):
        raw = role.permissions_json
        if isinstance(raw, dict):
            perms = dict(raw)
        elif isinstance(raw, list):
            perms = {str(item): True for item in raw}
        else:
            perms = {}
        changed = False
        for key in NEW_PERMISSIONS:
            if perms.get(key) is not True:
                perms[key] = True
                changed = True
        if changed:
            role.permissions_json = perms
            role.save(update_fields=["permissions_json"])

    for role in Role.objects.filter(
        slug__in=(
            "student",
            "community_lead",
            "teacher",
            "community_coordinator",
            "hod",
            "principal",
        )
    ):
        raw = role.permissions_json
        if isinstance(raw, dict) and raw:
            perms = dict(raw)
            changed = False
            for key in NEW_PERMISSIONS:
                if key not in perms:
                    perms[key] = False
                    changed = True
            if changed:
                role.permissions_json = perms
                role.save(update_fields=["permissions_json"])


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0011_rename_community_lead_to_club_lead"),
    ]

    operations = [
        migrations.RunPython(
            seed_admin_account_and_log_permissions,
            migrations.RunPython.noop,
        ),
    ]
