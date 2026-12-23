"""Management command to seed the 7 built-in roles (with Admin rename) and starter communities."""
from django.core.management.base import BaseCommand

from core.services.bootstrap import seed_builtin_roles, seed_starter_communities


class Command(BaseCommand):
    help = "Idempotently seed the 7 built-in RBAC roles (renaming legacy Super Admin to Admin) and starter departments/clubs."

    def handle(self, *args, **options):
        roles = seed_builtin_roles()
        communities = seed_starter_communities()
        self.stdout.write(
            self.style.SUCCESS(
                f"Seeded {len(roles)} roles and {len(communities)} communities."
            )
        )
