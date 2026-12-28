"""Idempotent seed helpers for built-in roles, Permission catalog, and starter campus communities."""
from django.db import transaction
from django.db.models import Q
from django.utils.text import slugify

from config.permissions import (
    ADMIN_ROLE_SLUGS,
    ALL_PERMISSIONS,
    BUILTIN_PERMISSIONS,
    BUILTIN_ROLES,
    _resolve_user_department_community_id,
)
from core.models import (
    BaseRole,
    Community,
    CommunityKind,
    Permission,
    Profile,
    Role,
    ScopeType,
    StaffDesignation,
    UserRole,
)

STARTER_DEPARTMENTS: list[dict[str, str]] = [
    {"name": "Computer Science", "slug": "computer-science", "description": "Department of Computer Science"},
    {"name": "Commerce", "slug": "commerce", "description": "Department of Commerce"},
    {"name": "English", "slug": "english", "description": "Department of English"},
    {"name": "Physics", "slug": "physics", "description": "Department of Physics"},
]

STARTER_CLUBS: list[dict[str, str]] = [
    {"name": "μLearn", "slug": "mulearn", "description": "Student peer-learning and tech community"},
    {"name": "IEDC", "slug": "iedc", "description": "Innovation and Entrepreneurship Development Centre"},
    {"name": "NSS", "slug": "nss", "description": "National Service Scheme campus unit"},
]


def seed_permission_catalog() -> None:
    """Idempotently ensure all built-in Permission rows exist."""
    for key, desc in BUILTIN_PERMISSIONS.items():
        Permission.objects.update_or_create(key=key, defaults={"description": desc})


def seed_builtin_roles() -> list[Role]:
    """Create or sync the 7 built-in RBAC roles with normalized RolePermission rows."""
    roles: list[Role] = []
    with transaction.atomic():
        seed_permission_catalog()
        legacy_super = Role.objects.filter(slug="super_admin").first()
        canonical_admin = Role.objects.filter(slug="admin").first()
        if legacy_super is not None:
            if canonical_admin is not None:
                for assignment in UserRole.objects.filter(role=legacy_super):
                    UserRole.objects.get_or_create(
                        user_id=assignment.user_id,
                        role=canonical_admin,
                        scope_type=assignment.scope_type,
                        scope_community_id=assignment.scope_community_id,
                    )
                    assignment.delete()
                legacy_super.delete()
            else:
                legacy_super.slug = "admin"
                legacy_super.name = BUILTIN_ROLES["admin"]["name"]
                legacy_super.save(update_fields=["slug", "name", "updated_at"])

        for slug, meta in BUILTIN_ROLES.items():
            role, _ = Role.objects.update_or_create(
                slug=slug,
                defaults={
                    "name": meta["name"],
                    "rank": meta["rank"],
                    "is_custom": False,
                },
            )
            role.set_permissions(meta["permissions"])
            roles.append(role)
    return roles


def seed_starter_communities() -> list[Community]:
    communities: list[Community] = []
    for item in STARTER_DEPARTMENTS:
        comm, _ = Community.objects.get_or_create(
            slug=item["slug"],
            defaults={
                "name": item["name"],
                "kind": CommunityKind.DEPARTMENT,
                "description": item["description"],
                "is_active": True,
            },
        )
        communities.append(comm)

    for item in STARTER_CLUBS:
        slug = item["slug"] or slugify(item["name"])
        comm, _ = Community.objects.get_or_create(
            slug=slug,
            defaults={
                "name": item["name"],
                "kind": CommunityKind.CLUB,
                "description": item["description"],
                "is_active": True,
            },
        )
        communities.append(comm)

    return communities


def ensure_builtin_role(slug: str) -> Role:
    """Return a built-in Role by slug, creating it and its RolePermission rows if missing."""
    existing = Role.objects.filter(slug=slug).first()
    if existing is not None:
        return existing
    seed_permission_catalog()
    meta = BUILTIN_ROLES[slug]
    role, _ = Role.objects.get_or_create(
        slug=slug,
        defaults={
            "name": meta["name"],
            "rank": meta["rank"],
            "is_custom": False,
        },
    )
    role.set_permissions(meta["permissions"])
    return role


SIGNUP_ALLOWED_ROLE_SLUGS: frozenset[str] = frozenset(
    {"student", "teacher", "hod", "principal"}
)


def assign_signup_role(
    user: Profile,
    role_slug: str | None = None,
    *,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    normalized_slug = (role_slug or "").strip().lower() or "student"
    if normalized_slug not in SIGNUP_ALLOWED_ROLE_SLUGS:
        raise ValueError(f"Role '{normalized_slug}' is not permitted for self-registration.")
    role = ensure_builtin_role(normalized_slug)
    if normalized_slug == "principal":
        scope_type = ScopeType.GLOBAL
        scope_community_id = None
    else:
        dept_id = (
            department.id
            if department is not None
            else _resolve_user_department_community_id(user)
        )
        if dept_id is not None:
            scope_type = ScopeType.COMMUNITY
            scope_community_id = dept_id
        else:
            scope_type = ScopeType.GLOBAL
            scope_community_id = None
    return UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=scope_type,
        scope_community_id=scope_community_id,
    )


def resolve_default_role_slug(user: Profile) -> str:
    """Resolve the default built-in role slug from authoritative account role metadata."""
    if user.is_superuser or user.base_role in ADMIN_ROLE_SLUGS:
        return "admin"
    if user.base_role == BaseRole.PRINCIPAL:
        return "principal"
    if user.base_role == BaseRole.HOD:
        return "hod"
    if user.base_role == BaseRole.TEACHER:
        return "teacher"
    return "student"


def ensure_default_user_role(
    user: Profile,
    *,
    role_slug: str | None = None,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    resolved_slug = (role_slug or "").strip().lower() or resolve_default_role_slug(user)
    if resolved_slug in ADMIN_ROLE_SLUGS:
        admin_role = ensure_builtin_role("admin")
        return UserRole.objects.get_or_create(
            user=user,
            role=admin_role,
            scope_type=ScopeType.GLOBAL,
            scope_community_id=None,
        )
    if resolved_slug not in SIGNUP_ALLOWED_ROLE_SLUGS:
        resolved_slug = "student"
    return assign_signup_role(user, resolved_slug, department=department)


def ensure_user_has_role(
    user: Profile,
    *,
    role_slug: str | None = None,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    existing = UserRole.objects.filter(user=user).first()
    if existing is not None:
        return existing, False
    return ensure_default_user_role(user, role_slug=role_slug, department=department)


def backfill_missing_user_roles(*, dry_run: bool = False) -> dict:
    missing_profiles = list(
        Profile.objects.filter(role_assignments__isnull=True)
        .select_related("department")
        .order_by("email")
    )
    assigned_count = 0
    by_role: dict[str, int] = {}
    emails: list[str] = []

    if dry_run:
        for user in missing_profiles:
            slug = resolve_default_role_slug(user)
            by_role[slug] = by_role.get(slug, 0) + 1
            emails.append(user.email)
    else:
        with transaction.atomic():
            for user in missing_profiles:
                slug = resolve_default_role_slug(user)
                _, created = ensure_default_user_role(user, role_slug=slug)
                if created:
                    assigned_count += 1
                    by_role[slug] = by_role.get(slug, 0) + 1
                    emails.append(user.email)

    return {
        "missing_count": len(missing_profiles),
        "assigned_count": assigned_count,
        "by_role": by_role,
        "emails": emails,
        "dry_run": dry_run,
    }


def assign_default_student_role(
    user: Profile,
    *,
    student_role: Role | None = None,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    role = student_role or ensure_builtin_role("student")
    dept_id = (
        department.id
        if department is not None
        else _resolve_user_department_community_id(user)
    )
    if dept_id is not None:
        scope_type = ScopeType.COMMUNITY
        scope_community_id = dept_id
    else:
        scope_type = ScopeType.GLOBAL
        scope_community_id = None
    return UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=scope_type,
        scope_community_id=scope_community_id,
    )


def backfill_user_roles() -> dict[str, int]:
    admins_created = 0
    students_created = 0
    with transaction.atomic():
        admin_role = ensure_builtin_role("admin")
        student_role = ensure_builtin_role("student")

        admin_users = (
            Profile.objects.filter(
                Q(is_superuser=True)
                | Q(base_role__in=ADMIN_ROLE_SLUGS)
                | Q(role_assignments__role__slug__in=ADMIN_ROLE_SLUGS)
            )
            .distinct()
        )
        for user in admin_users:
            _, created = UserRole.objects.get_or_create(
                user=user,
                role=admin_role,
                scope_type=ScopeType.GLOBAL,
                scope_community_id=None,
            )
            if created:
                admins_created += 1

        existing_student_user_ids = set(
            UserRole.objects.filter(role=student_role).values_list("user_id", flat=True)
        )
        for user in Profile.objects.select_related("department").all():
            if user.is_superuser:
                continue
            if user.id in existing_student_user_ids:
                continue
            _, created = assign_default_student_role(user, student_role=student_role)
            if created:
                students_created += 1
                existing_student_user_ids.add(user.id)

    return {
        "admin_assignments_created": admins_created,
        "student_assignments_created": students_created,
    }
