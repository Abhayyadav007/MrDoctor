from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.routing import URLRouter
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase
from django.urls import reverse
from django.utils import timezone

from accounts.models import User
from appointments.models import Appointment
from cases.models import Case
from notifications.models import Notification
from workplace.models import MeetingMessage, StaffMeeting
from workplace.permissions import meeting_invitees
from workplace.routing import websocket_urlpatterns

PASSWORD = "Secure-Test-Password-984!"


def make_people():
    people = {
        "super": User.objects.create_superuser(username="12303289", email="abhaykumar@example.test", password=PASSWORD),
        "admin": User.objects.create_user(username="admin1", email="a1@example.test", password=PASSWORD,
                                          role=User.Role.ADMIN, first_name="Ada", last_name="Min"),
        "doctor": User.objects.create_user(username="doc1", email="d1@example.test", password=PASSWORD,
                                           role=User.Role.DOCTOR, first_name="Asha", last_name="Shah"),
        "other_doctor": User.objects.create_user(username="doc2", email="d2@example.test", password=PASSWORD,
                                                 role=User.Role.DOCTOR),
        "patient": User.objects.create_user(username="pat1", email="p1@example.test", password=PASSWORD,
                                            role=User.Role.PATIENT, first_name="Maya", last_name="Patel"),
        "appt_patient": User.objects.create_user(username="pat2", email="p2@example.test", password=PASSWORD,
                                                 role=User.Role.PATIENT),
        "stranger": User.objects.create_user(username="pat3", email="p3@example.test", password=PASSWORD,
                                             role=User.Role.PATIENT),
    }
    Case.objects.create(patient=people["patient"], doctor=people["doctor"], title="Allergies")
    Appointment.objects.create(patient=people["appt_patient"], doctor=people["doctor"],
                               date=timezone.localdate(), time="10:00")
    return people


def schedule(organizer, attendees, minutes_from_now=60, **extra):
    meeting = StaffMeeting.objects.create(
        organizer=organizer, title=extra.pop("title", "Check-in"),
        scheduled_at=timezone.now() + timedelta(minutes=minutes_from_now), **extra,
    )
    meeting.attendees.add(organizer, *attendees)
    return meeting


class MeetingPermissionTests(TestCase):
    def setUp(self):
        self.p = make_people()

    def ids(self, user):
        return set(meeting_invitees(user).values_list("username", flat=True))

    def test_who_can_invite_whom(self):
        self.assertEqual(self.ids(self.p["super"]),
                         {"admin1", "doc1", "doc2", "pat1", "pat2", "pat3"})
        self.assertEqual(self.ids(self.p["admin"]), {"doc1", "doc2"})
        self.assertEqual(self.ids(self.p["doctor"]), {"pat1", "pat2"})
        self.assertEqual(self.ids(self.p["patient"]), set())

    def test_doctor_schedules_with_own_patient_and_they_are_notified(self):
        self.client.force_login(self.p["doctor"])
        when = (timezone.localtime() + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
        response = self.client.post(reverse("meeting_create"), {
            "title": "Results review", "scheduled_at": when, "duration_minutes": 30,
            "tag": "STANDARD", "attendees": [self.p["patient"].pk],
        })
        self.assertRedirects(response, reverse("meeting_list"))
        meeting = StaffMeeting.objects.get(title="Results review")
        self.assertEqual(set(meeting.attendees.values_list("username", flat=True)), {"doc1", "pat1"})
        notice = Notification.objects.get(recipient=self.p["patient"])
        self.assertIn("Results review", notice.message)
        self.assertEqual(notice.url, reverse("meeting_room", args=[meeting.room_code]))

    def test_doctor_cannot_invite_a_patient_who_is_not_theirs(self):
        self.client.force_login(self.p["doctor"])
        when = (timezone.localtime() + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M")
        response = self.client.post(reverse("meeting_create"), {
            "title": "Nope", "scheduled_at": when, "duration_minutes": 30, "tag": "STANDARD",
            "attendees": [self.p["stranger"].pk],
        })
        self.assertEqual(response.status_code, 400)
        self.assertFalse(StaffMeeting.objects.filter(title="Nope").exists())

    def test_admin_cannot_invite_patients_and_patients_cannot_schedule(self):
        self.client.force_login(self.p["admin"])
        response = self.client.post(reverse("meeting_create"), {
            "title": "Nope", "start_now": "on", "duration_minutes": 30, "tag": "STANDARD",
            "attendees": [self.p["patient"].pk],
        })
        self.assertEqual(response.status_code, 400)
        self.client.force_login(self.p["patient"])
        response = self.client.post(reverse("meeting_create"), {
            "title": "Nope", "start_now": "on", "duration_minutes": 30, "tag": "STANDARD",
            "attendees": [self.p["doctor"].pk],
        })
        self.assertEqual(response.status_code, 403)
        self.assertFalse(StaffMeeting.objects.filter(title="Nope").exists())

    def test_superadmin_can_start_an_instant_meeting_with_a_patient(self):
        self.client.force_login(self.p["super"])
        response = self.client.post(reverse("meeting_create"), {
            "title": "Quick call", "start_now": "on", "duration_minutes": 15, "tag": "URGENT",
            "attendees": [self.p["stranger"].pk, self.p["admin"].pk],
        })
        meeting = StaffMeeting.objects.get(title="Quick call")
        self.assertRedirects(response, reverse("meeting_room", args=[meeting.room_code]))

    def test_room_access(self):
        meeting = schedule(self.p["doctor"], [self.p["patient"]], minutes_from_now=5)
        room = reverse("meeting_room", args=[meeting.room_code])
        for name in ("doctor", "patient", "super"):
            self.client.force_login(self.p[name])
            self.assertEqual(self.client.get(room).status_code, 200, name)
        for name in ("stranger", "admin", "other_doctor"):
            self.client.force_login(self.p[name])
            self.assertEqual(self.client.get(room).status_code, 403, name)

    def test_room_is_closed_until_shortly_before_start_and_after_it_ends(self):
        later = schedule(self.p["doctor"], [self.p["patient"]], minutes_from_now=60)
        self.client.force_login(self.p["patient"])
        self.assertRedirects(self.client.get(reverse("meeting_room", args=[later.room_code])), reverse("meeting_list"))
        later.status = StaffMeeting.Status.ENDED
        later.save()
        self.assertRedirects(self.client.get(reverse("meeting_room", args=[later.room_code])), reverse("meeting_list"))

    def test_list_shows_join_only_when_open_and_cancel_is_host_only(self):
        soon = schedule(self.p["doctor"], [self.p["patient"]], minutes_from_now=5, title="Soon")
        later = schedule(self.p["doctor"], [self.p["patient"]], minutes_from_now=120, title="Later")
        self.client.force_login(self.p["patient"])
        page = self.client.get(reverse("meeting_list")).content.decode()
        self.assertIn(reverse("meeting_room", args=[soon.room_code]), page)
        self.assertNotIn(reverse("meeting_room", args=[later.room_code]), page)
        self.assertEqual(self.client.post(reverse("meeting_cancel", args=[later.room_code])).status_code, 403)
        self.client.force_login(self.p["doctor"])
        self.client.post(reverse("meeting_cancel", args=[later.room_code]))
        later.refresh_from_db()
        self.assertEqual(later.status, StaffMeeting.Status.CANCELLED)


class MeetingSocketTests(TransactionTestCase):
    def setUp(self):
        self.p = make_people()
        self.meeting = schedule(self.p["doctor"], [self.p["patient"]], minutes_from_now=2)
        self.path = f"/ws/meetings/{self.meeting.room_code}/"

    def connect(self, user):
        from accounts.tests import UserScopeMiddleware
        return WebsocketCommunicator(UserScopeMiddleware(URLRouter(websocket_urlpatterns), user), self.path)

    def test_uninvited_users_are_refused(self):
        async def run():
            for name in ("stranger", "admin"):
                comm = self.connect(self.p[name])
                connected, code = await comm.connect()
                self.assertFalse(connected)
                self.assertEqual(code, 4403)
                await comm.disconnect()
        async_to_sync(run)()

    def test_presence_signalling_chat_and_host_end(self):
        async def run():
            doctor = self.connect(self.p["doctor"])
            self.assertTrue((await doctor.connect())[0])
            welcome = await doctor.receive_json_from()
            self.assertEqual(welcome["type"], "welcome")
            self.assertTrue(welcome["self"]["is_host"])
            self.assertEqual(welcome["participants"], [])
            doctor_peer = welcome["self"]["peer_id"]

            patient = self.connect(self.p["patient"])
            self.assertTrue((await patient.connect())[0])
            pwelcome = await patient.receive_json_from()
            self.assertFalse(pwelcome["self"]["is_host"])
            self.assertEqual([p["peer_id"] for p in pwelcome["participants"]], [doctor_peer])
            patient_peer = pwelcome["self"]["peer_id"]
            joined = await doctor.receive_json_from()
            self.assertEqual(joined["type"], "participant_joined")
            self.assertEqual(joined["participant"]["name"], "Maya Patel")

            # Signalling goes only to the addressed peer.
            await patient.send_json_to({"type": "signal", "to": doctor_peer, "kind": "offer", "payload": {"sdp": "x"}})
            signal = await doctor.receive_json_from()
            self.assertEqual(signal, {"type": "signal", "from": patient_peer, "kind": "offer", "payload": {"sdp": "x"}})
            self.assertTrue(await patient.receive_nothing(timeout=0.2))

            # Media state is shared with others.
            await patient.send_json_to({"type": "media", "audio": False, "video": True, "screen": False})
            media = await doctor.receive_json_from()
            self.assertEqual((media["peer_id"], media["audio"], media["video"]), (patient_peer, False, True))

            # Chat reaches everyone (sender included) and is stored.
            await patient.send_json_to({"type": "chat", "text": "Hello doctor"})
            for comm in (doctor, patient):
                msg = await comm.receive_json_from()
                self.assertEqual((msg["type"], msg["text"], msg["sender"]), ("chat", "Hello doctor", "Maya Patel"))
            self.assertEqual(await database_sync_to_async(MeetingMessage.objects.count)(), 1)

            # Non-hosts cannot end the meeting or mute everyone.
            await patient.send_json_to({"type": "end"})
            await patient.send_json_to({"type": "mute_all"})
            self.assertTrue(await doctor.receive_nothing(timeout=0.2))

            # The host can.
            await doctor.send_json_to({"type": "mute_all"})
            self.assertEqual((await patient.receive_json_from())["type"], "mute_request")
            await doctor.send_json_to({"type": "end"})
            for comm in (doctor, patient):
                self.assertEqual((await comm.receive_json_from())["type"], "ended")
            await doctor.disconnect()
            await patient.disconnect()

        async_to_sync(run)()
        self.meeting.refresh_from_db()
        self.assertEqual(self.meeting.status, StaffMeeting.Status.ENDED)
        self.assertIsNotNone(self.meeting.started_at)

        async def rejoin():
            comm = self.connect(self.p["patient"])
            connected, code = await comm.connect()
            self.assertFalse(connected)
            self.assertEqual(code, 4410)
            await comm.disconnect()
        async_to_sync(rejoin)()

    def test_history_is_sent_on_join(self):
        MeetingMessage.objects.create(meeting=self.meeting, sender=self.p["doctor"], body="Welcome")

        async def run():
            comm = self.connect(self.p["patient"])
            await comm.connect()
            welcome = await comm.receive_json_from()
            self.assertEqual([m["text"] for m in welcome["messages"]], ["Welcome"])
            await comm.disconnect()
        async_to_sync(run)()
