from django.apps import AppConfig
from django.db.models.signals import post_migrate


def _enable_rls_after_migrate(sender, using="default", **kwargs):
    if getattr(sender, "name", None) != "core":
        return
    from core.services.rls import enable_rls_on_public_tables

    enable_rls_on_public_tables(using=using)


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"
    verbose_name = "Evento Core"

    def ready(self):
        post_migrate.connect(
            _enable_rls_after_migrate,
            sender=self,
            dispatch_uid="core.enable_supabase_rls_post_migrate",
        )
