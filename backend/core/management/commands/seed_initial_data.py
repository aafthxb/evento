"""Management command to seed built-in roles, starter communities, and default UserRole assignments."""
from django.core.management.base import BaseCommand

from core.services.bootstrap import (
    backfill_user_roles,
    seed_builtin_roles,
    seed_starter_communities,
)


class Command(BaseCommand):
    help = (
        "Idempotently seed the 7 built-in RBAC roles (renaming legacy Super Admin to Admin), "
        "starter departments/clubs, and explicit Admin/Student UserRole rows."
    )

    def handle(self, *args, **options):
        roles = seed_builtin_roles()
        communities = seed_starter_communities()
        backfill = backfill_user_roles()
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(roles)} roles and {len(communities)} communities; "
                f"backfilled {backfill['admin_assignments_created']} admin and "
                f"{backfill['student_assignments_created']} student role assignments."
            )
        )
