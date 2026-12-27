from django.apps import AppConfig
from django.db.models.signals import post_delete, post_migrate, post_save


def _enable_rls_after_migrate(sender, using="default", **kwargs):
    if getattr(sender, "name", None) != "core":
        return
    from core.services.rls import enable_rls_on_public_tables

    enable_rls_on_public_tables(using=using)


def _invalidate_events_catalog(sender, **kwargs):
    from core.services.cache import invalidate_public_events_cache

    invalidate_public_events_cache()


def _invalidate_communities_catalog(sender, **kwargs):
    from core.services.cache import invalidate_public_communities_cache

    invalidate_public_communities_cache()


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"
    verbose_name = "Passiffy Core"

    def ready(self):
        from core.models import Community, Event

        post_migrate.connect(
            _enable_rls_after_migrate,
            sender=self,
            dispatch_uid="core.enable_supabase_rls_post_migrate",
        )
        post_save.connect(
            _invalidate_events_catalog,
            sender=Event,
            dispatch_uid="core.invalidate_public_events_on_save",
        )
        post_delete.connect(
            _invalidate_events_catalog,
            sender=Event,
            dispatch_uid="core.invalidate_public_events_on_delete",
        )
        post_save.connect(
            _invalidate_communities_catalog,
            sender=Community,
            dispatch_uid="core.invalidate_public_communities_on_save",
        )
        post_delete.connect(
            _invalidate_communities_catalog,
            sender=Community,
            dispatch_uid="core.invalidate_public_communities_on_delete",
        )
