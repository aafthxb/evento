"""Management command to idempotently backfill default roles for unassigned profiles."""
from django.core.management.base import BaseCommand

from core.services.bootstrap import backfill_missing_user_roles


class Command(BaseCommand):
    help = (
        "Idempotently assign default built-in UserRole rows to existing profiles "
        "that currently have zero role assignments."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Report which profiles would receive default roles without modifying the database.",
        )

    def handle(self, *args, **options):
        dry_run = bool(options["dry_run"])
        summary = backfill_missing_user_roles(dry_run=dry_run)
        missing_count = summary["missing_count"]
        assigned_count = summary["assigned_count"]
        by_role = summary["by_role"]

        if missing_count == 0:
            self.stdout.write(
                self.style.SUCCESS("All profiles already have at least one role assignment.")
            )
            return

        breakdown = ", ".join(
            f"{slug}: {count}" for slug, count in sorted(by_role.items())
        )
        if dry_run:
            self.stdout.write(
                self.style.WARNING(
                    f"[DRY RUN] Found {missing_count} profile(s) with no role assignments. "
                    f"Would assign default roles ({breakdown})."
                )
            )
        else:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Found {missing_count} profile(s) with no role assignments; "
                    f"assigned {assigned_count} default role(s) ({breakdown})."
                )
            )
