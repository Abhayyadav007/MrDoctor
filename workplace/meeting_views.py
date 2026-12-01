import json
from datetime import timedelta

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.mixins import LoginRequiredMixin
from django.http import HttpResponseForbidden
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views import View

from notifications.models import Notification
from .forms import MeetingScheduleForm
from .meeting_signals import announce_meeting_ended
from .models import StaffMeeting
from .permissions import (
    can_join_meeting,
    can_schedule_meetings,
    is_meeting_host,
    meeting_invitees,
    visible_meetings,
)

DEFAULT_ICE_SERVERS = [{"urls": "stun:stun.l.google.com:19302"}]


def _display_name(user):
    return user.get_full_name() or user.username


def _initials(user):
    parts = [p for p in [user.first_name, user.last_name] if p]
    if parts:
        return "".join(p[0] for p in parts[:2]).upper()
    return (user.username[:2] or "?").upper()


def _role_label(user):
    return "Superadmin" if user.is_superuser else user.get_role_display()


def _list_context(user, form=None):
    now = timezone.now()
    meetings = visible_meetings(user).select_related("organizer").prefetch_related("attendees")
    upcoming = list(
        meetings.filter(status=StaffMeeting.Status.SCHEDULED, scheduled_at__gte=now - timedelta(hours=12))
        .order_by("scheduled_at")[:50]
    )
    for meeting in upcoming:
        meeting.joinable = meeting.is_open(now)
        meeting.live = meeting.started_at is not None
        meeting.can_manage = is_meeting_host(user, meeting)
    past = meetings.exclude(pk__in=[m.pk for m in upcoming]).order_by("-scheduled_at")[:20]
    context = {"upcoming": upcoming, "past": past, "can_schedule": can_schedule_meetings(user),
               "join_early": StaffMeeting.JOIN_EARLY_MINUTES}
    if context["can_schedule"]:
        context["form"] = form or MeetingScheduleForm(invitee_queryset=meeting_invitees(user))
    return context


class MeetingListView(LoginRequiredMixin, View):
    def get(self, request):
        return render(request, "meetings/list.html", _list_context(request.user))


class MeetingCreateView(LoginRequiredMixin, View):
    def post(self, request):
        if not can_schedule_meetings(request.user):
            return HttpResponseForbidden("You cannot schedule meetings.")
        form = MeetingScheduleForm(request.POST, invitee_queryset=meeting_invitees(request.user))
        if not form.is_valid():
            messages.error(request, "Please check the meeting details.")
            return render(request, "meetings/list.html", _list_context(request.user, form=form), status=400)
        meeting = form.save(commit=False)
        meeting.organizer = request.user
        meeting.save()
        invitees = list(form.cleaned_data["attendees"])
        meeting.attendees.add(request.user, *invitees)
        room_url = reverse("meeting_room", args=[meeting.room_code])
        when = "now" if form.cleaned_data.get("start_now") else timezone.localtime(meeting.scheduled_at).strftime(
            "%b %-d, %-I:%M %p")
        Notification.objects.bulk_create([
            Notification(
                recipient=person,
                message=f"{_display_name(request.user)} invited you to “{meeting.title}” ({when}).",
                url=room_url,
            )
            for person in invitees
        ])
        if form.cleaned_data.get("start_now"):
            return redirect(room_url)
        messages.success(request, "Meeting scheduled. Everyone you invited has been notified.")
        return redirect("meeting_list")


class MeetingCancelView(LoginRequiredMixin, View):
    def post(self, request, room_code):
        meeting = get_object_or_404(StaffMeeting, room_code=room_code)
        if not is_meeting_host(request.user, meeting) or meeting.status != StaffMeeting.Status.SCHEDULED:
            return HttpResponseForbidden("Only the host can cancel a scheduled meeting.")
        meeting.status = StaffMeeting.Status.CANCELLED
        meeting.save(update_fields=["status"])
        announce_meeting_ended(meeting, by=_display_name(request.user))
        Notification.objects.bulk_create([
            Notification(recipient=person, message=f"“{meeting.title}” was cancelled.", url=reverse("meeting_list"))
            for person in meeting.attendees.exclude(pk=request.user.pk)
        ])
        messages.success(request, "Meeting cancelled.")
        return redirect("meeting_list")


class MeetingEndView(LoginRequiredMixin, View):
    def post(self, request, room_code):
        meeting = get_object_or_404(StaffMeeting, room_code=room_code)
        if not is_meeting_host(request.user, meeting) or meeting.status != StaffMeeting.Status.SCHEDULED:
            return HttpResponseForbidden("Only the host can end this meeting.")
        meeting.status = StaffMeeting.Status.ENDED
        meeting.ended_at = timezone.now()
        meeting.save(update_fields=["status", "ended_at"])
        announce_meeting_ended(meeting, by=_display_name(request.user))
        messages.success(request, "Meeting ended for everyone.")
        return redirect("meeting_list")


class MeetingRoomView(LoginRequiredMixin, View):
    def get(self, request, room_code):
        meeting = get_object_or_404(StaffMeeting.objects.select_related("organizer"), room_code=room_code)
        if not can_join_meeting(request.user, meeting):
            return HttpResponseForbidden("You are not invited to this meeting.")
        if meeting.status == StaffMeeting.Status.CANCELLED:
            messages.info(request, f"“{meeting.title}” was cancelled.")
            return redirect("meeting_list")
        if meeting.status == StaffMeeting.Status.ENDED:
            messages.info(request, f"“{meeting.title}” has ended.")
            return redirect("meeting_list")
        if not meeting.is_open():
            opens = timezone.localtime(meeting.opens_at()).strftime("%b %-d at %-I:%M %p")
            messages.info(request, f"“{meeting.title}” opens for joining on {opens}.")
            return redirect("meeting_list")
        scheme = "wss" if request.is_secure() else "ws"
        user = request.user
        return render(request, "meetings/room.html", {
            "meeting": meeting,
            "is_host": is_meeting_host(user, meeting),
            "ws_url": f"{scheme}://{request.get_host()}/ws/meetings/{meeting.room_code}/",
            "leave_url": reverse("meeting_list"),
            "self_name": _display_name(user),
            "self_initials": _initials(user),
            "self_role": _role_label(user),
            "ice_servers_json": json.dumps(getattr(settings, "MEETING_ICE_SERVERS", DEFAULT_ICE_SERVERS)),
        })
