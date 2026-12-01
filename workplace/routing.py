from django.urls import re_path

from .consumers import StaffChatConsumer
from .meeting_consumer import MeetingConsumer

websocket_urlpatterns = [
    re_path(r"ws/management/messages/(?P<peer_id>\d+)/$", StaffChatConsumer.as_asgi()),
    re_path(r"ws/meetings/(?P<room_code>[0-9a-f-]{36})/$", MeetingConsumer.as_asgi()),
]
