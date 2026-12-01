# Meeting room contract (backend ⇄ room UI)

Owner of backend: team lead (workplace app: models, permissions, views, consumer).
Owner of room UI: `meeting-ui` agent — files listed under "UI files".

## Page

URL: `/meetings/<room_code>/` (room_code is a UUID). Django view renders
`templates/meetings/room.html` **standalone** (does NOT extend base.html — full-screen dark UI).

Template context:
- `meeting` — StaffMeeting: `.title`, `.details`, `.room_code`, `.scheduled_at`, `.ends_at` (property),
  `.organizer` (User), `.get_tag_display`, `.status` ("SCHEDULED" | "ENDED" | "CANCELLED").
- `is_host` — bool (organizer or superadmin).
- `ws_url` — full websocket URL string, e.g. `ws://127.0.0.1:8000/ws/meetings/<room_code>/`.
- `leave_url` — where to go after leaving / when the meeting ends (`/meetings/`).
- `self_name` — display name string; `self_initials` — 1–2 letters; `self_role` — "Doctor" etc.
- `ice_servers_json` — JSON string, e.g. `[{"urls": "stun:stun.l.google.com:19302"}]`. Use with `|safe` inside a
  `<script type="application/json" id="meeting-config">` block (prefer json_script-style embedding).
- `csrf_token` available as usual.

Static: `/static/js/meeting_room.js`, `/static/css/meeting_room.css` (plain files, no build step;
add `?v=1` cache-busters). Fonts: same as the app (Bricolage Grotesque + Geist from Google Fonts).

## Websocket protocol (JSON text frames)

Every connection gets a server-generated `peer_id` (short string). One user may have several peers
(two tabs) — always key UI tiles by `peer_id`, never by user id.

Participant object:
```json
{"peer_id": "a1b2c3d4", "user_id": 7, "name": "Asha Shah", "initials": "AS", "role": "Doctor",
 "is_host": false, "audio": true, "video": true, "screen": false, "hand": false}
```

### Server → client
| type | fields | meaning |
|---|---|---|
| `welcome` | `self` (participant), `participants` (list, excludes self), `messages` (last 50 chat msgs), `meeting` {`title`, `ends_at` ISO, `host_user_id`} | sent right after connect |
| `participant_joined` | `participant` | someone joined. **Existing clients do NOT send offers**; the newcomer will. |
| `participant_left` | `peer_id` | close their RTCPeerConnection and remove tile |
| `signal` | `from` (peer_id), `kind` ("offer"/"answer"/"ice"), `payload` | WebRTC signalling addressed to you |
| `media` | `peer_id`, `audio`, `video`, `screen` | someone toggled mic/cam/screen |
| `hand` | `peer_id`, `raised` | raise/lower hand |
| `chat` | `id`, `peer_id`, `sender_id`, `sender`, `text`, `created_at` ISO | in-meeting chat message (also echoed to the sender) |
| `reaction` | `peer_id`, `emoji` | short-lived emoji reaction (one of 👍 👏 ❤️ 😂 🎉) |
| `mute_request` | `by` (name) | host asked everyone to mute → client mutes its mic and shows a toast |
| `ended` | `by` (name) | host ended the meeting for all → stop media, show "Meeting ended", go to `leave_url` |
| `error` | `message` | show a toast |

Close codes: 4401 not logged in, 4403 not invited, 4404 no such meeting, 4410 meeting ended/cancelled.

### Client → server
| type | fields | notes |
|---|---|---|
| `media` | `audio`, `video`, `screen` (bools) | send on join and every toggle |
| `signal` | `to` (peer_id), `kind`, `payload` | relayed only to that peer |
| `hand` | `raised` | |
| `chat` | `text` (1–2000 chars) | persisted server-side |
| `reaction` | `emoji` | |
| `mute_all` | — | host only (ignored otherwise) |
| `end` | — | host only: ends the meeting for everyone |

## WebRTC rules (mesh, small meetings ≤ ~8)
- On `welcome`: for each participant, create RTCPeerConnection, add local tracks, create offer, send
  `signal{to, kind:"offer"}`.
- On `signal kind=offer` from X: create PC for X (if none), setRemoteDescription, add local tracks, answer.
- ICE via `signal kind=ice`. Queue ICE candidates that arrive before the remote description.
- Screen share: replace the outgoing video track with the screen track via `RTCRtpSender.replaceTrack`
  (no renegotiation); restore the camera track when sharing stops (also when the browser's own
  "Stop sharing" bar is used — listen for `track.onended`).
- If the user has no camera/mic or denies permission, still join (receive-only, avatar tile) and show a
  clear message. Use `addTransceiver(kind, {direction:"recvonly"})` when there is no local track for that kind.

## UI files (meeting-ui agent owns these)
- `templates/meetings/room.html`
- `static/js/meeting_room.js`
- `static/css/meeting_room.css`
