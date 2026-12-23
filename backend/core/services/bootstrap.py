"""Idempotent seed helpers for built-in roles and starter campus communities."""
from django.utils.text import slugify

from config.permissions import ALL_PERMISSIONS, BUILTIN_ROLES
from core.models import Community, CommunityKind, Role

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
    """Create or sync the 7 built-in RBAC roles with rank and explicit permission flag maps."""
    roles: list[Role] = []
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
