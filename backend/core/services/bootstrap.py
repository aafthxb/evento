"""Idempotent seed helpers for built-in roles and starter campus communities."""
from django.db import transaction
from django.db.models import Q
from django.utils.text import slugify

from config.permissions import (
    ADMIN_ROLE_SLUGS,
    ALL_PERMISSIONS,
    BUILTIN_ROLES,
    _resolve_user_department_community_id,
)
from core.models import Community, CommunityKind, Profile, Role, ScopeType, UserRole

STARTER_DEPARTMENTS: list[dict[str, str]] = [
    {"name": "BCA", "slug": "bca", "description": "Department of Computer Applications"},
    {"name": "Commerce", "slug": "commerce", "description": "Department of Commerce"},
    {"name": "English", "slug": "english", "description": "Department of English"},
    {"name": "Computer Science", "slug": "computer-science", "description": "Department of Computer Science"},
    {"name": "Physics", "slug": "physics", "description": "Department of Physics"},
]

STARTER_CLUBS: list[dict[str, str]] = [
    {"name": "μLearn", "slug": "mulearn", "description": "Student peer-learning and tech community"},
    {"name": "IEDC", "slug": "iedc", "description": "Innovation and Entrepreneurship Development Centre"},
    {"name": "NSS", "slug": "nss", "description": "National Service Scheme campus unit"},
]


def seed_builtin_roles() -> list[Role]:
    """Create or sync the 7 built-in RBAC roles with rank and explicit permission flag maps.

    Automatically migrates any legacy `super_admin` Role record to canonical `admin` ("Admin").
    """
    roles: list[Role] = []
    with transaction.atomic():
        legacy_super = Role.objects.filter(slug="super_admin").first()
        canonical_admin = Role.objects.filter(slug="admin").first()
        if legacy_super is not None:
            if canonical_admin is not None:
                for assignment in UserRole.objects.filter(role=legacy_super):
                    exists = UserRole.objects.filter(
                        user_id=assignment.user_id,
                        role=canonical_admin,
                        scope_type=assignment.scope_type,
                        scope_id=assignment.scope_id,
                    ).exists()
                    if not exists:
                        UserRole.objects.create(
                            user_id=assignment.user_id,
                            role=canonical_admin,
                            scope_type=assignment.scope_type,
                            scope_id=assignment.scope_id,
                        )
                    assignment.delete()
                legacy_super.delete()
            else:
                legacy_super.slug = "admin"
                legacy_super.name = BUILTIN_ROLES["admin"]["name"]
                legacy_super.save(update_fields=["slug", "name", "updated_at"])

        for slug, meta in BUILTIN_ROLES.items():
            flags = {perm: (perm in meta["permissions"]) for perm in sorted(ALL_PERMISSIONS)}
            role, _ = Role.objects.update_or_create(
                slug=slug,
                defaults={
                    "name": meta["name"],
                    "rank": meta["rank"],
                    "is_custom": False,
                    "permissions_json": flags,
                },
            )
            roles.append(role)
    return roles


def seed_starter_communities() -> list[Community]:
    """Idempotently create default department and club communities."""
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
    """Return a built-in Role by slug, creating it with explicit flags if missing."""
    existing = Role.objects.filter(slug=slug).first()
    if existing is not None:
        return existing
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
    return role


SIGNUP_ALLOWED_ROLE_SLUGS: frozenset[str] = frozenset(
    {"student", "teacher", "hod", "principal"}
)


def assign_signup_role(
    user: Profile,
    role_slug: str,
    *,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    """Assign an explicit built-in UserRole on signup from the strict allowlist."""
    if role_slug not in SIGNUP_ALLOWED_ROLE_SLUGS:
        raise ValueError(f"Role '{role_slug}' is not permitted for self-registration.")
    role = ensure_builtin_role(role_slug)
    if role_slug == "principal":
        scope_type = ScopeType.GLOBAL
        scope_id = None
    else:
        dept_id = (
            department.id
            if department is not None
            else _resolve_user_department_community_id(user)
        )
        if dept_id is not None:
            scope_type = ScopeType.COMMUNITY
            scope_id = dept_id
        else:
            scope_type = ScopeType.GLOBAL
            scope_id = None
    return UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=scope_type,
        scope_id=scope_id,
    )


def assign_default_student_role(
    user: Profile,
    *,
    student_role: Role | None = None,
    department: Community | None = None,
) -> tuple[UserRole, bool]:
    """Ensure `user` has an explicit `student` UserRole (department-scoped if matched)."""
    role = student_role or ensure_builtin_role("student")
    dept_id = (
        department.id
        if department is not None
        else _resolve_user_department_community_id(user)
    )
    if dept_id is not None:
        scope_type = ScopeType.COMMUNITY
        scope_id = dept_id
    else:
        scope_type = ScopeType.GLOBAL
        scope_id = None
    return UserRole.objects.get_or_create(
        user=user,
        role=role,
        scope_type=scope_type,
        scope_id=scope_id,
    )


def backfill_user_roles() -> dict[str, int]:
    """Idempotently ensure explicit Admin and Student UserRole rows exist."""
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
                scope_id=None,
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
