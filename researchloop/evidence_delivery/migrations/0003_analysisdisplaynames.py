import uuid
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('evidence_delivery', '0002_downloadgrant')]
    operations = [migrations.CreateModel(
        name='AnalysisDisplayNames',
        fields=[
            ('id', models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False, serialize=False)),
            ('workspace_id', models.PositiveBigIntegerField()),
            ('study_id', models.UUIDField()),
            ('version_id', models.UUIDField()),
            ('job_id', models.UUIDField(unique=True)),
            ('cohort_id', models.UUIDField()),
            ('analysis_id', models.UUIDField()),
            ('revision', models.PositiveBigIntegerField(default=0)),
            ('names', models.JSONField(default=dict)),
        ],
    )]
