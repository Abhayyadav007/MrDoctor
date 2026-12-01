# Meeting room UI — summary

Owner: meeting-ui agent. Files: `templates/meetings/room.html`, `static/js/meeting_room.js`,
`static/css/meeting_room.css`. No backend files were edited. Nothing committed.

## What's built
- **Lobby**: mirrored camera preview, mic/camera round toggles, live mic-level meter, camera / microphone /
  speaker pickers (the speaker picker only shows when `setSinkId` is supported and a device can be selected),
  meeting tag, title, date/time range, details, organiser, "Joining as" identity and "Join meeting".
  Blocked or missing devices show a clear notice with "Try again", and the user can still join with only an
  initials avatar (receive-only).
- **Room**: top bar (title, connection-quality dot from `getStats` RTT/loss + socket state, live elapsed timer,
  participant count, "Reconnecting…" pill). The best-fit grid for 1–9+ tiles picks the column count that gives
  the largest tiles (aspect ratio clamped to 4:3–16:9 on desktop and 0.62–16:9 on phones, so tiles stack on
  mobile). Each tile shows the name, a red muted-mic badge, a ✋ badge, an initials avatar when the camera is off,
  an active-speaker ring (Web Audio RMS, 450 ms hold), floating reactions, and "Connecting…" until ICE connects.
  Your own tile is mirrored, except while you share your screen. While anyone shares a screen, the room switches
  to a speaker layout: the shared screen fills the stage (`object-fit: contain`) and the other tiles go in a
  filmstrip (on the right on desktop, along the bottom on phones).
- **Control bar**: Mute/Unmute, Start/Stop video (stopping the camera releases the device, so the camera light
  goes off), Share/Stop sharing, Participants (count), Chat (unread badge), Reactions menu (👍 👏 ❤️ 😂 🎉), Raise/Lower
  hand, and a red Leave button. For the host, Leave opens a menu with "Leave meeting" and "End meeting for all".
  The host also gets "Mute all" in the participants panel.
- **Side panel**: People / Chat tabs (arrow keys switch tabs). Chat loads history from `welcome.messages`
  (de-duplicated by id), groups consecutive messages from the same sender, sends on Enter (Shift+Enter adds a
  new line), auto-scrolls only when you are near the bottom, counts unread messages while the panel is closed,
  and shows a toast with a "Reply" action. Opening chat clears those toasts. All user text goes through
  `textContent`.
- **Keyboard / a11y**: ⌘/Ctrl+D toggles the mic and ⌘/Ctrl+E the camera (both shown in tooltips and in
  `aria-keyshortcuts`). Escape closes menus and the panel, and focus returns to the button that opened them.
  Toggle buttons carry `aria-pressed`, panel buttons carry `aria-expanded`, and menus use `role="menu"` with
  arrow-key navigation. On phones the panel becomes a full-screen dialog with a focus trap. Toasts use an
  `aria-live` region (errors use `role="alert"`). `prefers-reduced-motion` is respected.
- **End states**: "Meeting ended" (with who ended it, or "You ended…" for the host, plus a 10 s countdown back to
  `leave_url`), "You left" (with Rejoin), and screens for close codes 4401/4403/4404/4410, connection lost after
  6 reconnect attempts, and a page loaded for an already ENDED or CANCELLED meeting.
- **Resilience**: if the socket drops mid-meeting, the client tears down its peers and reconnects with backoff,
  then rebuilds from the new `welcome`. Signalling for each peer is handled in order, one step at a time. An
  offer that arrives before `participant_joined` gets a placeholder tile. A failed ICE connection is restarted
  by the side that made the offer. A camera or mic that is unplugged mid-call is handled.

## Deviations / notes for the backend owner
1. **Transceivers use `sendrecv` instead of `recvonly` when there is no local track.** The contract says to use
   `addTransceiver(kind, {direction:"recvonly"})`. I create `sendrecv` transceivers with a null track instead
   (`addTransceiver('video', {direction:'sendrecv'})`), and the side answering the offer sets `sendrecv` on
   every transceiver. This way, someone who joins without a camera can later turn it on or share their screen
   using only `replaceTrack`, with no renegotiation. The contract only defines one offer per pair, so
   `recvonly` would make a later camera/screen invisible. The behaviour is otherwise the same: they still only
   receive until a track exists.
2. `media` is not echoed to the sender, but `hand` and `reaction` are. The client ignores its own echoes
   (reactions are shown locally at once). Chat relies on the echo, so a message only appears once the server
   has saved it.
3. The `ended` event goes to the host too. The client uses a local flag so the host sees "You ended the meeting
   for everyone" instead of their own name.
4. The favicon request returns 404 on the standalone room page (harmless console error). The view or template
   could add a `<link rel="icon">` if the app has one. I left `<head>` icon-free.
5. `window.__meeting.snapshot()` is a read-only debug hook used by the automated test. It's safe to keep, and
   easy to remove.

## Verification (real backend, 2026-12-01)
Setup: `.venv` Django + channels `runserver` on 127.0.0.1:8770 with DEBUG=True and a scratch SQLite DB. Users
Asha Shah (doctor, host), Ravi Kumar and Meera Iyer (patients) were logged in with `force_login` session
cookies. Three headless system-Chrome contexts (Playwright, `--use-fake-ui-for-media-stream
--use-fake-device-for-media-stream`); Meera ran at a 390×844 mobile viewport.

Run 1, the 3-person meeting: **23/23 checks passed** (re-run after the polish fixes: 23/23 again)
- All 3 clients reached `connected` with both peers, with live remote video (frames decoding) and an audio track.
- A chat message containing `<b>` reached all 3 as literal text. The host's unread badge was 1.
- ⌘D mute reached the host (muted badge on the tile). ⌘E camera off showed the avatar on the host; turning the
  camera back on brought the video back.
- The raised hand showed as a badge on the host. The 🎉 reaction floated on Meera's tile in the host's view.
- Screen share worked headless (Chrome's fake capture). The host switched to the speaker layout with Ravi on
  stage, and stopping the share returned to the grid.
- The host's "Mute all" muted Meera and showed her a toast.
- The host chose "End meeting for all": the host saw "You ended…", and the other two saw "Asha Shah ended the
  meeting…" with the countdown.

Run 2, edge cases: **7/7 passed**
- The host's browser denied camera and mic: the lobby showed the blocked notice, and the host joined with
  avatar only. Ravi connected to the host, the host received Ravi's video, and Ravi saw the host's avatar tile.
- Ravi used Leave: Ravi saw "You left" with Rejoin, and the host received `participant_left`.
- 9-tile grid layout checked visually (tiles cloned into the host's grid).

Screenshots (`.playwright-mcp/`): `meet-lobby-desktop`, `meet-lobby-mobile`, `meet-lobby-denied`,
`meet-room-desktop`, `meet-room-mobile`, `meet-room-hand-reaction`, `meet-chat-panel-desktop`,
`meet-participants-desktop`, `meet-chat-mobile`, `meet-screenshare-desktop`, `meet-screenshare-mobile`,
`meet-muted-toast-mobile`, `meet-leave-menu-desktop`, `meet-ended-desktop`, `meet-ended-mobile`,
`meet-room-avatar-peer`, `meet-grid-9-desktop`, `meet-left-desktop`.

Not verified: TURN or relay through real NATs (all peers were on localhost), Safari and Firefox, audio output
switching on real hardware, and meetings larger than 3 real peers (the mesh is meant for about 8).
