# Idempotently restore Principal (rank 80) to its intended 19-permission default set
# and remove the deprecated unused BCA department without touching Computer Science.

from django.db import migrations

PRINCIPAL_ENABLED_PERMISSIONS = (
    "accounts.create",
    "attendance.scan",
    "attendance.view_all_past",
    "certificate.manage",
    "event.approve_community",
    "event.create_community",
    "event.create_proposal",
    "event.delete",
    "event.edit",
    "event.manage_collaborators",
    "event.publish_direct",
    "event.view_manage",
    "od_letter.generate",
    "payment.verify",
    "registration.approve",
    "report.create",
    "roles.manage",
    "ticket.customize",
    "users.view_all",
)

PRINCIPAL_DISABLED_PERMISSIONS = (
    "accounts.delete",
    "accounts.edit",
    "communities.manage",
    "logs.view",
    "users.view_department",
)


def _canonical_principal_permissions():
    perms = {key: True for key in PRINCIPAL_ENABLED_PERMISSIONS}
    for key in PRINCIPAL_DISABLED_PERMISSIONS:
        perms[key] = False
    return dict(sorted(perms.items()))


def restore_principal_permissions_and_remove_bca(apps, schema_editor):
    Role = apps.get_model("core", "Role")
    Community = apps.get_model("core", "Community")
    Event = apps.get_model("core", "Event")
    Profile = apps.get_model("core", "Profile")
    UserRole = apps.get_model("core", "UserRole")

    expected_perms = _canonical_principal_permissions()
    for role in Role.objects.filter(slug="principal"):
        update_fields = []
        if role.permissions_json != expected_perms:
            role.permissions_json = dict(expected_perms)
            update_fields.append("permissions_json")
        if role.rank != 80:
            role.rank = 80
            update_fields.append("rank")
        if update_fields:
            role.save(update_fields=update_fields)

    # Remove deprecated BCA department only when completely unreferenced by Events/Profiles.
    # Computer Science ("computer-science") is intentionally left untouched.
    for bca in Community.objects.filter(slug="bca", kind="department"):
        has_events = Event.objects.filter(community_id=bca.id).exists()
        has_profiles = Profile.objects.filter(department_id=bca.id).exists()
        if not has_events and not has_profiles:
            UserRole.objects.filter(scope_type="community", scope_id=bca.id).delete()
            bca.delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0015_enable_principal_hod_accounts_create"),
    ]

    operations = [
        migrations.RunPython(
            restore_principal_permissions_and_remove_bca,
            migrations.RunPython.noop,
        ),
    ]
