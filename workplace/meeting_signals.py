from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer


def meeting_group(meeting_id):
    return f"meeting_{meeting_id}"


def announce_meeting_ended(meeting, by):
    """Tell everyone connected to a meeting room that it is over."""
    layer = get_channel_layer()
    if layer is None:
        return
    async_to_sync(layer.group_send)(meeting_group(meeting.pk), {
        "type": "meeting.closed", "data": {"type": "ended", "by": by},
    })
