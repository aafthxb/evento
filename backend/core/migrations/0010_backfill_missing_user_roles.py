# Generated migration to idempotently backfill default UserRole rows for unassigned profiles

from django.db import migrations
from django.utils.text import slugify


def _compact(value: str) -> str:
    return "".join(ch for ch in value.lower() if ch.isalnum())


def _resolve_dept_id(user, dept_list):
    if user.department_id:
        return user.department_id
    raw_dept = (user.department_name or "").strip()
    if not raw_dept:
        return None
    raw_lower = raw_dept.lower()
    raw_slug = slugify(raw_dept)
    raw_compact = _compact(raw_dept)
    for dept in dept_list:
        name_lower = (dept.name or "").strip().lower()
        slug_lower = (dept.slug or "").strip().lower()
        if raw_lower in {name_lower, slug_lower}:
            return dept.id
        if raw_slug and raw_slug == slug_lower:
            return dept.id
        if raw_compact and raw_compact in {_compact(dept.name or ""), _compact(dept.slug or "")}:
            return dept.id
    return None


def _resolve_default_slug(user, admin_slugs):
    if user.is_superuser or user.base_role in admin_slugs:
        return "admin"
    if user.base_role == "principal" or user.designation == "principal":
        return "principal"
    if user.base_role == "hod" or user.designation == "hod":
        return "hod"
    if user.base_role == "teacher" or user.designation == "teacher":
        return "teacher"
    return "student"


def backfill_missing_roles(apps, schema_editor):
    from config.permissions import ADMIN_ROLE_SLUGS, ALL_PERMISSIONS, BUILTIN_ROLES

    Profile = apps.get_model("core", "Profile")
    Role = apps.get_model("core", "Role")
    UserRole = apps.get_model("core", "UserRole")
    Community = apps.get_model("core", "Community")

    missing_profiles = list(
        Profile.objects.filter(role_assignments__isnull=True).select_related("department")
    )
    if not missing_profiles:
        return

    dept_list = list(
        Community.objects.filter(kind="department", is_active=True).only("id", "name", "slug")
    )
    role_cache = {}

    def get_role(slug: str):
        if slug not in role_cache:
            role = Role.objects.filter(slug=slug).first()
            if role is None:
                meta = BUILTIN_ROLES[slug]
                flags = {perm: (perm in meta["permissions"]) for perm in sorted(ALL_PERMISSIONS)}
                role, _ = Role.objects.get_or_create(
                    slug=slug,
                    defaults={
                        "name": meta["name"],
                        "rank": meta["rank"],
                        "is_custom": False,
                        "permissions_json": flags,
                    },
                )
            role_cache[slug] = role
        return role_cache[slug]

    for user in missing_profiles:
        slug = _resolve_default_slug(user, ADMIN_ROLE_SLUGS)
        role = get_role(slug)
        if slug in {"admin", "principal"}:
            scope_type = "global"
            scope_id = None
        else:
            dept_id = _resolve_dept_id(user, dept_list)
            if dept_id is not None:
                scope_type = "community"
                scope_id = dept_id
            else:
                scope_type = "global"
                scope_id = None
        UserRole.objects.get_or_create(
            user=user,
            role=role,
            scope_type=scope_type,
            scope_id=scope_id,
        )


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0009_rename_profile_register_no_to_roll_number"),
    ]

    operations = [
        migrations.RunPython(backfill_missing_roles, migrations.RunPython.noop),
    ]
