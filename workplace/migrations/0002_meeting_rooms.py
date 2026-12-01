import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def give_each_meeting_a_room(apps, schema_editor):
    StaffMeeting = apps.get_model("workplace", "StaffMeeting")
    for meeting in StaffMeeting.objects.filter(room_code__isnull=True):
        meeting.room_code = uuid.uuid4()
        meeting.save(update_fields=["room_code"])


class Migration(migrations.Migration):

    dependencies = [
        ("workplace", "0001_initial"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AlterField(
            model_name="staffmeeting",
            name="status",
            field=models.CharField(
                choices=[("SCHEDULED", "Scheduled"), ("ENDED", "Ended"), ("CANCELLED", "Cancelled")],
                default="SCHEDULED", max_length=12,
            ),
        ),
        migrations.AddField(
            model_name="staffmeeting",
            name="duration_minutes",
            field=models.PositiveSmallIntegerField(default=30),
        ),
        migrations.AddField(
            model_name="staffmeeting",
            name="started_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="staffmeeting",
            name="ended_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="staffmeeting",
            name="room_code",
            field=models.UUIDField(null=True, editable=False),
        ),
        migrations.RunPython(give_each_meeting_a_room, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="staffmeeting",
            name="room_code",
            field=models.UUIDField(default=uuid.uuid4, editable=False, unique=True),
        ),
        migrations.CreateModel(
            name="MeetingMessage",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("body", models.CharField(max_length=2000)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("meeting", models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE, related_name="chat_messages",
                    to="workplace.staffmeeting",
                )),
                ("sender", models.ForeignKey(
                    null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="meeting_messages",
                    to=settings.AUTH_USER_MODEL,
                )),
            ],
            options={
                "ordering": ["created_at"],
                "indexes": [models.Index(fields=["meeting", "created_at"], name="workplace_m_meeting_afc00b_idx")],
            },
        ),
    ]
