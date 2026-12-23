"""Idempotent management command to create an initial Super Admin from env vars."""
import os

from django.core.management.base import BaseCommand
from django.db import transaction

from core.models import Profile, Role, ScopeType, UserRole
from core.services.bootstrap import seed_builtin_roles


class Command(BaseCommand):
    help = (
        "Idempotently create an initial Super Admin from DJANGO_SUPERUSER_EMAIL, "
        "DJANGO_SUPERUSER_PASSWORD, and optional DJANGO_SUPERUSER_NAME."
    )

    def handle(self, *args, **options):
        email = os.getenv("DJANGO_SUPERUSER_EMAIL", "").strip().lower()
        password = os.getenv("DJANGO_SUPERUSER_PASSWORD", "")
        full_name = os.getenv("DJANGO_SUPERUSER_NAME", "").strip() or "Super Admin"

        if not email or not password:
            self.stdout.write(
                "DJANGO_SUPERUSER_EMAIL or DJANGO_SUPERUSER_PASSWORD not set; "
                "skipping initial superuser creation."
            )
            return

        if Profile.objects.filter(email=email).exists():
            self.stdout.write(
                f"Superuser '{email}' already exists; skipping."
            )
            return

        with transaction.atomic():
            user = Profile.objects.create_superuser(
                email=email,
                password=password,
                full_name=full_name,
            )
            admin_role = Role.objects.filter(slug="admin").first()
            if admin_role is None:
                seed_builtin_roles()
                admin_role = Role.objects.filter(slug="admin").first()

            if admin_role is not None:
                UserRole.objects.get_or_create(
                    user=user,
                    role=admin_role,
                    scope_type=ScopeType.GLOBAL,
                    scope_id=None,
                )

        self.stdout.write(
            self.style.SUCCESS(f"Created initial Super Admin '{email}'.")
        )
