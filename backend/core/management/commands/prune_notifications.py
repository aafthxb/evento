"""Management command to prune old read notifications."""
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from core.models import Notification


class Command(BaseCommand):
    help = (
        "Delete read notifications older than the given number of days "
        "(default: 30). Unread notifications are never deleted."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=30,
            help="Retention period in days for read notifications (default: 30).",
        )

    def handle(self, *args, **options):
        days = options["days"]
        if days < 0:
            raise CommandError("--days must be a non-negative integer.")
        cutoff = timezone.now() - timedelta(days=days)
        deleted_count, _ = Notification.objects.filter(
            is_read=True,
            created_at__lt=cutoff,
        ).delete()
        self.stdout.write(
            self.style.SUCCESS(
                f"Deleted {deleted_count} read notification(s) older than {days} day(s)."
            )
        )
