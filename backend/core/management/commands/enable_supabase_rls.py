"""Management command to enable Row-Level Security on all public PostgreSQL tables."""
from django.core.management.base import BaseCommand
from django.db import connections

from core.services.rls import enable_rls_on_public_tables


class Command(BaseCommand):
    help = (
        "Idempotently enable Row-Level Security (RLS) on all public schema tables "
        "in Supabase PostgreSQL (no-op on SQLite)."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--database",
            default="default",
            help="Database alias to target (defaults to 'default').",
        )

    def handle(self, *args, **options):
        alias = options["database"]
        vendor = connections[alias].vendor
        if vendor != "postgresql":
            self.stdout.write(
                self.style.WARNING(
                    f"Skipping RLS enforcement: database '{alias}' uses '{vendor}', not PostgreSQL."
                )
            )
            return

        updated = enable_rls_on_public_tables(using=alias)
        if updated:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Enabled RLS on {len(updated)} public table(s): {', '.join(updated)}"
                )
            )
        else:
            self.stdout.write(
                self.style.SUCCESS("All public schema tables already have RLS enabled.")
            )
