from django.urls import path

from .meeting_views import MeetingCancelView, MeetingCreateView, MeetingEndView, MeetingListView, MeetingRoomView

urlpatterns = [
    path("", MeetingListView.as_view(), name="meeting_list"),
    path("new/", MeetingCreateView.as_view(), name="meeting_create"),
    path("<uuid:room_code>/", MeetingRoomView.as_view(), name="meeting_room"),
    path("<uuid:room_code>/cancel/", MeetingCancelView.as_view(), name="meeting_cancel"),
    path("<uuid:room_code>/end/", MeetingEndView.as_view(), name="meeting_end"),
]
