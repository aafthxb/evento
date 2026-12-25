# Idempotently enable accounts.create on Principal and HOD while keeping
# accounts.edit, accounts.delete, communities.manage, and logs.view Admin-only.

from django.db import migrations

ROLE_OVERRIDES = {
    "principal": {
        "accounts.create": True,
        "accounts.edit": False,
        "accounts.delete": False,
        "communities.manage": False,
        "logs.view": False,
    },
    "hod": {
        "accounts.create": True,
        "accounts.edit": False,
        "accounts.delete": False,
        "communities.manage": False,
        "logs.view": False,
    },
}


def _as_dict(raw):
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, list):
        return {str(item): True for item in raw}
    return {}


def enable_principal_hod_accounts_create(apps, schema_editor):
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
        ("core", "0014_enable_principal_hod_role_assignment"),
    ]

    operations = [
        migrations.RunPython(
            enable_principal_hod_accounts_create,
            migrations.RunPython.noop,
        ),
    ]
