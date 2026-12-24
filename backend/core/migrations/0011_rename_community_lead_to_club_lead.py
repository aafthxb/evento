# Idempotently rename built-in role display name from "Community Lead" to "Club Lead"

from django.db import migrations


def rename_community_lead_to_club_lead(apps, schema_editor):
    Role = apps.get_model("core", "Role")
    role = Role.objects.filter(slug="community_lead").first()
    if role is None or role.name == "Club Lead":
        return
    if Role.objects.filter(name__iexact="Club Lead").exclude(pk=role.pk).exists():
        return
    Role.objects.filter(pk=role.pk).update(name="Club Lead")


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0010_backfill_missing_user_roles"),
    ]

    operations = [
        migrations.RunPython(rename_community_lead_to_club_lead, migrations.RunPython.noop),
    ]
