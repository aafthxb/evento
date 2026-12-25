# Idempotently enable roles.manage on Principal and HOD so they can assign existing roles
# within their hierarchy while keeping role definition CRUD strictly Admin-only.

from django.db import migrations

ROLE_OVERRIDES = {
    "principal": {
        "roles.manage": True,
        "users.view_all": True,
        "users.view_department": False,
        "communities.manage": False,
    },
    "hod": {
        "roles.manage": True,
        "users.view_department": True,
        "users.view_all": False,
    },
}


def _as_dict(raw):
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, list):
        return {str(item): True for item in raw}
    return {}


def enable_principal_hod_role_assignment(apps, schema_editor):
    Role = apps.get_model("core", "Role")

    for slug, overrides in ROLE_OVERRIDES.items():
        for role in Role.objects.filter(slug=slug):
            if not role.permissions_json:
                continue  # empty maps fall back to BUILTIN_ROLES defaults in code
            perms = _as_dict(role.permissions_json)
            changed = False
            for key, value in overrides.items():
                if perms.get(key) is not value:
                    perms[key] = value
                    changed = True
            if changed:
                role.permissions_json = perms
                role.save(update_fields=["permissions_json"])


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0013_users_directory_permissions_principal_hod"),
    ]

    operations = [
        migrations.RunPython(
            enable_principal_hod_role_assignment,
            migrations.RunPython.noop,
        ),
    ]
