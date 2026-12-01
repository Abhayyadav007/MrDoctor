from django import forms
from django.utils import timezone

from accounts.models import User
from .models import EmployeeRemark, StaffMeeting


class EmployeeRemarkForm(forms.ModelForm):
    class Meta:
        model = EmployeeRemark
        fields = ("body",)
        widgets = {
            "body": forms.Textarea(attrs={
                "class": "form-control", "rows": 3, "maxlength": 2400,
                "placeholder": "Write clear, constructive feedback…",
            }),
        }


class StaffMessageForm(forms.Form):
    body = forms.CharField(
        max_length=4000,
        widget=forms.Textarea(attrs={
            "class": "form-control", "rows": 2, "maxlength": 4000,
            "placeholder": "Write a message…",
        }),
    )


class StaffMeetingForm(forms.ModelForm):
    attendees = forms.ModelMultipleChoiceField(
        queryset=User.objects.none(),
        widget=forms.SelectMultiple(attrs={"class": "form-select", "size": 5}),
        help_text="Select one or more employees. The organizer is included automatically.",
    )

    class Meta:
        model = StaffMeeting
        fields = ("title", "details", "scheduled_at", "tag", "attendees")
        widgets = {
            "title": forms.TextInput(attrs={"class": "form-control", "maxlength": 180}),
            "details": forms.Textarea(attrs={"class": "form-control", "rows": 3, "maxlength": 3000}),
            "scheduled_at": forms.DateTimeInput(
                attrs={"class": "form-control", "type": "datetime-local"},
                format="%Y-%m-%dT%H:%M",
            ),
            "tag": forms.Select(attrs={"class": "form-select"}),
        }

    def __init__(self, *args, employee_queryset=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["attendees"].queryset = (
            employee_queryset if employee_queryset is not None else User.objects.none()
        )
        self.fields["scheduled_at"].input_formats = ["%Y-%m-%dT%H:%M"]

    def clean_scheduled_at(self):
        scheduled_at = self.cleaned_data["scheduled_at"]
        if scheduled_at <= timezone.now():
            raise forms.ValidationError("Choose a meeting time in the future.")
        return scheduled_at


class MeetingScheduleForm(forms.ModelForm):
    DURATION_CHOICES = [(15, "15 minutes"), (30, "30 minutes"), (45, "45 minutes"), (60, "1 hour"),
                        (90, "1.5 hours"), (120, "2 hours")]

    start_now = forms.BooleanField(required=False, label="Start now instead of scheduling")
    attendees = forms.ModelMultipleChoiceField(
        queryset=User.objects.none(),
        widget=forms.SelectMultiple(attrs={"class": "form-select", "size": 6}),
        help_text="Hold Cmd (Mac) or Ctrl (Windows) to choose several people. You are included automatically.",
        label="Invite",
    )
    duration_minutes = forms.TypedChoiceField(
        choices=DURATION_CHOICES, coerce=int, initial=30, label="Length",
        widget=forms.Select(attrs={"class": "form-select"}),
    )

    class Meta:
        model = StaffMeeting
        fields = ("title", "scheduled_at", "duration_minutes", "tag", "attendees", "details")
        labels = {"scheduled_at": "Date and time", "tag": "Priority", "details": "Agenda (optional)"}
        widgets = {
            "title": forms.TextInput(attrs={"class": "form-control", "maxlength": 180,
                                            "placeholder": "e.g. Follow-up on your test results"}),
            "details": forms.Textarea(attrs={"class": "form-control", "rows": 3, "maxlength": 3000}),
            "scheduled_at": forms.DateTimeInput(
                attrs={"class": "form-control", "type": "datetime-local"}, format="%Y-%m-%dT%H:%M",
            ),
            "tag": forms.Select(attrs={"class": "form-select"}),
        }

    def __init__(self, *args, invitee_queryset=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["attendees"].queryset = invitee_queryset if invitee_queryset is not None else User.objects.none()
        self.fields["attendees"].label_from_instance = lambda u: (
            f"{u.get_full_name() or u.username} · {'Superadmin' if u.is_superuser else u.get_role_display()}"
        )
        self.fields["scheduled_at"].input_formats = ["%Y-%m-%dT%H:%M"]
        self.fields["scheduled_at"].required = False

    def clean(self):
        cleaned = super().clean()
        if cleaned.get("start_now"):
            cleaned["scheduled_at"] = timezone.now()
        else:
            scheduled_at = cleaned.get("scheduled_at")
            if not scheduled_at:
                self.add_error("scheduled_at", "Choose a date and time, or tick “Start now”.")
            elif scheduled_at <= timezone.now():
                self.add_error("scheduled_at", "Choose a time in the future, or tick “Start now”.")
        return cleaned
