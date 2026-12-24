# Generated migration to rename Profile.register_no to roll_number and remove global uniqueness

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0008_community_uniq_community_name_ci_and_more"),
    ]

    operations = [
        migrations.RenameField(
            model_name="profile",
            old_name="register_no",
            new_name="roll_number",
        ),
        migrations.AlterField(
            model_name="profile",
            name="roll_number",
            field=models.CharField(
                blank=True,
                db_index=True,
                max_length=40,
                null=True,
            ),
        ),
    ]
