from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("studies", "0003_method_owner_references")]

    operations = [
        migrations.AddField(
            model_name="studydraft",
            name="source_ia",
            field=models.JSONField(editable=False, null=True),
        ),
    ]