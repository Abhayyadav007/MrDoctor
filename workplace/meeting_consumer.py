"""Websocket for video meetings: presence, WebRTC signalling (mesh), chat and host controls.

The protocol is documented in reports/meeting-contract.md.
"""
import json
import secrets
from threading import Lock

from asgiref.sync import async_to_sync
from channels.generic.websocket import WebsocketConsumer
from django.utils import timezone

from .meeting_signals import meeting_group
from .models import MeetingMessage, StaffMeeting
from .permissions import can_join_meeting, is_meeting_host

REACTIONS = {"👍", "👏", "❤️", "😂", "🎉"}
MAX_CHAT_LENGTH = 2000
SIGNAL_KINDS = {"offer", "answer", "ice"}

_rooms_lock = Lock()
_rooms = {}  # meeting_id -> {peer_id: participant dict (+ "channel")}


def _public(participant):
    return {k: v for k, v in participant.items() if k != "channel"}


class MeetingConsumer(WebsocketConsumer):
    def connect(self):
        user = self.scope["user"]
        if not user.is_authenticated:
            self.close(code=4401)
            return
        try:
            meeting = StaffMeeting.objects.select_related("organizer").get(
                room_code=self.scope["url_route"]["kwargs"]["room_code"],
            )
        except (StaffMeeting.DoesNotExist, ValueError):
            self.close(code=4404)
            return
        if not can_join_meeting(user, meeting):
            self.close(code=4403)
            return
        if not meeting.is_open():
            self.close(code=4410)
            return

        self.user = user
        self.meeting = meeting
        self.group_name = meeting_group(meeting.pk)
        self.peer_id = secrets.token_hex(4)
        self.is_host = is_meeting_host(user, meeting)
        name = user.get_full_name() or user.username
        initials = "".join(p[0] for p in [user.first_name, user.last_name] if p)[:2].upper() or user.username[:2].upper()
        self.participant = {
            "peer_id": self.peer_id, "user_id": user.pk, "name": name, "initials": initials,
            "role": "Superadmin" if user.is_superuser else user.get_role_display(),
            "is_host": self.is_host, "audio": False, "video": False, "screen": False, "hand": False,
            "channel": self.channel_name,
        }
        with _rooms_lock:
            room = _rooms.setdefault(meeting.pk, {})
            others = [_public(p) for p in room.values()]
            room[self.peer_id] = self.participant

        async_to_sync(self.channel_layer.group_add)(self.group_name, self.channel_name)
        self.accept()
        if meeting.started_at is None:
            StaffMeeting.objects.filter(pk=meeting.pk, started_at__isnull=True).update(started_at=timezone.now())

        history = list(
            MeetingMessage.objects.filter(meeting=meeting).select_related("sender").order_by("-created_at")[:50]
        )
        history.reverse()
        self.send_json({
            "type": "welcome",
            "self": _public(self.participant),
            "participants": others,
            "messages": [self._message_payload(m) for m in history],
            "meeting": {
                "title": meeting.title,
                "ends_at": meeting.ends_at.isoformat(),
                "host_user_id": meeting.organizer_id,
            },
        })
        self.broadcast({"type": "participant_joined", "participant": _public(self.participant)}, exclude_self=True)

    def disconnect(self, close_code):
        if not hasattr(self, "peer_id"):
            return
        with _rooms_lock:
            room = _rooms.get(self.meeting.pk, {})
            room.pop(self.peer_id, None)
            if not room:
                _rooms.pop(self.meeting.pk, None)
        self.broadcast({"type": "participant_left", "peer_id": self.peer_id}, exclude_self=True)
        async_to_sync(self.channel_layer.group_discard)(self.group_name, self.channel_name)

    # ---- incoming ----
    def receive(self, text_data=None, bytes_data=None):
        try:
            data = json.loads(text_data or "{}")
        except json.JSONDecodeError:
            self.send_json({"type": "error", "message": "Invalid message format."})
            return
        if not isinstance(data, dict):
            return
        handler = {
            "media": self.on_media, "signal": self.on_signal, "hand": self.on_hand, "chat": self.on_chat,
            "reaction": self.on_reaction, "mute_all": self.on_mute_all, "end": self.on_end,
        }.get(data.get("type"))
        if handler is None:
            self.send_json({"type": "error", "message": "Unsupported event."})
            return
        handler(data)

    def on_media(self, data):
        state = {key: bool(data.get(key)) for key in ("audio", "video", "screen")}
        with _rooms_lock:
            self.participant.update(state)
        self.broadcast({"type": "media", "peer_id": self.peer_id, **state}, exclude_self=True)

    def on_signal(self, data):
        kind, target = data.get("kind"), data.get("to")
        if kind not in SIGNAL_KINDS or not isinstance(target, str):
            return
        with _rooms_lock:
            peer = _rooms.get(self.meeting.pk, {}).get(target)
            channel = peer["channel"] if peer else None
        if channel:
            async_to_sync(self.channel_layer.send)(channel, {
                "type": "relay",
                "data": {"type": "signal", "from": self.peer_id, "kind": kind, "payload": data.get("payload")},
            })

    def on_hand(self, data):
        raised = bool(data.get("raised"))
        with _rooms_lock:
            self.participant["hand"] = raised
        self.broadcast({"type": "hand", "peer_id": self.peer_id, "raised": raised})

    def on_chat(self, data):
        text = str(data.get("text", "")).strip()
        if not text or len(text) > MAX_CHAT_LENGTH:
            self.send_json({"type": "error", "message": f"Messages must be 1–{MAX_CHAT_LENGTH} characters."})
            return
        message = MeetingMessage.objects.create(meeting=self.meeting, sender=self.user, body=text)
        message.sender = self.user
        self.broadcast({**self._message_payload(message), "peer_id": self.peer_id})

    def on_reaction(self, data):
        emoji = data.get("emoji")
        if emoji in REACTIONS:
            self.broadcast({"type": "reaction", "peer_id": self.peer_id, "emoji": emoji})

    def on_mute_all(self, data):
        if self.is_host:
            self.broadcast({"type": "mute_request", "by": self.participant["name"]}, exclude_self=True)

    def on_end(self, data):
        if not self.is_host:
            return
        updated = StaffMeeting.objects.filter(pk=self.meeting.pk, status=StaffMeeting.Status.SCHEDULED).update(
            status=StaffMeeting.Status.ENDED, ended_at=timezone.now(),
        )
        if updated:
            async_to_sync(self.channel_layer.group_send)(self.group_name, {
                "type": "meeting.closed", "data": {"type": "ended", "by": self.participant["name"]},
            })

    # ---- outgoing ----
    @staticmethod
    def _message_payload(message):
        sender = message.sender
        return {
            "type": "chat", "id": message.pk,
            "sender_id": sender.pk if sender else None,
            "sender": (sender.get_full_name() or sender.username) if sender else "Former member",
            "text": message.body, "created_at": message.created_at.isoformat(),
        }

    def broadcast(self, data, exclude_self=False):
        async_to_sync(self.channel_layer.group_send)(self.group_name, {
            "type": "relay", "data": data, "exclude": self.channel_name if exclude_self else None,
        })

    def relay(self, event):
        if event.get("exclude") == self.channel_name:
            return
        self.send_json(event["data"])

    def meeting_closed(self, event):
        self.send_json(event["data"])
        self.close(code=4410)

    def send_json(self, data):
        self.send(text_data=json.dumps(data))
