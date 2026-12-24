# Idempotently seed users.view_all / users.view_department and re-baseline Principal/HOD defaults.

from django.db import migrations

NEW_PERMISSIONS = (
    "accounts.create",
    "accounts.edit",
    "accounts.delete",
    "logs.view",
    "users.view_all",
    "users.view_department",
)

# slug -> explicit overrides applied to existing built-in role flag maps
ROLE_OVERRIDES = {
    "principal": {
        "users.view_all": True,
        "users.view_department": False,
        "roles.manage": False,
        "communities.manage": False,
    },
    "hod": {
        "users.view_all": False,
        "users.view_department": True,
        "roles.manage": False,
    },
}

OTHER_BUILTIN_SLUGS = (
    "student",
    "community_lead",
    "teacher",
    "community_coordinator",
)


def _as_dict(raw):
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, list):
        return {str(item): True for item in raw}
    return {}


def seed_users_directory_permissions(apps, schema_editor):
    Role = apps.get_model("core", "Role")

    for role in Role.objects.filter(slug__in=("admin", "super_admin")):
        perms = _as_dict(role.permissions_json)
        changed = False
        for key in NEW_PERMISSIONS:
            if perms.get(key) is not True:
                perms[key] = True
                changed = True
        if changed:
            role.permissions_json = perms
            role.save(update_fields=["permissions_json"])

    for slug, overrides in ROLE_OVERRIDES.items():
        for role in Role.objects.filter(slug=slug):
            if not role.permissions_json:
                continue  # empty maps fall back to BUILTIN_ROLES defaults in code
            perms = _as_dict(role.permissions_json)
            changed = False
            for key in NEW_PERMISSIONS:
                if key not in perms:
                    perms[key] = False
                    changed = True
            for key, value in overrides.items():
                if perms.get(key) is not value:
                    perms[key] = value
                    changed = True
            if changed:
                role.permissions_json = perms
                role.save(update_fields=["permissions_json"])

    for role in Role.objects.filter(slug__in=OTHER_BUILTIN_SLUGS):
        if not isinstance(role.permissions_json, dict) or not role.permissions_json:
            continue
        perms = dict(role.permissions_json)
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
        ("core", "0012_seed_admin_account_and_log_permissions"),
    ]

    operations = [
        migrations.RunPython(
            seed_users_directory_permissions,
            migrations.RunPython.noop,
        ),
    ]
