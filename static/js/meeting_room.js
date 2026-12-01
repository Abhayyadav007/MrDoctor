/* CareTrack meeting room — lobby, mesh WebRTC, chat, reactions.
   Contract: reports/meeting-contract.md. No build step, no dependencies.
   All user-supplied text is written with textContent, never innerHTML. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#meeting-app');
  if (!app) return;

  // ── Config ────────────────────────────────────────────────────
  const cfg = {
    wsUrl: app.dataset.wsUrl || '',
    leaveUrl: app.dataset.leaveUrl || '/meetings/',
    isHost: app.dataset.isHost === '1',
    selfName: app.dataset.selfName || 'You',
    selfInitials: app.dataset.selfInitials || '?',
    selfRole: app.dataset.selfRole || '',
    status: app.dataset.status || 'SCHEDULED',
    title: app.dataset.title || 'Meeting',
  };
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  try {
    const parsed = JSON.parse(($('#meeting-config') || {}).textContent || 'null');
    if (Array.isArray(parsed)) iceServers = parsed;
    else if (parsed && Array.isArray(parsed.iceServers)) iceServers = parsed.iceServers;
  } catch (_) { /* keep default */ }

  const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
  const MOD = IS_MAC ? '⌘' : 'Ctrl+';
  const EMOJIS = ['👍', '👏', '❤️', '😂', '🎉'];
  const CAN_SHARE = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  const CAN_SINK = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  const RECONNECT_DELAYS = [800, 1500, 3000, 5000, 8000, 8000];
  const mobileQuery = window.matchMedia('(max-width: 640px)');

  const AUDIO_C = (id) => ({
    echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    ...(id ? { deviceId: { exact: id } } : {}),
  });
  const VIDEO_C = (id) => ({
    width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 },
    ...(id ? { deviceId: { exact: id } } : {}),
  });

  // ── State ─────────────────────────────────────────────────────
  const state = {
    phase: 'lobby',            // lobby | joining | room | ended
    selfId: null,
    selfUserId: null,
    audio: false, video: false, screen: false, hand: false,
    hasMic: false, hasCam: false,
    micErr: null, camErr: null,
    micTrack: null, camTrack: null, screenTrack: null,
    devices: { audioinput: '', videoinput: '', audiooutput: '' },
    ws: null, wsGen: 0, everWelcomed: false, reconnectTry: 0, reconnectTimer: null,
    joinedAt: 0,
    unread: 0, panelOpen: false, panelTab: 'participants', panelTrigger: null,
    seenMsg: new Set(), lastMsg: null,
    screenOrder: [],           // participant keys, most recent sharer last
    lastReactionAt: 0,
    quality: 'good',
  };
  /** key → participant. Self is always under key 'self'; remote under their peer_id. */
  const parts = new Map();
  const key = (peerId) => (peerId && peerId === state.selfId ? 'self' : peerId);

  // ── DOM refs ──────────────────────────────────────────────────
  const el = {
    lobby: $('#lobby'), room: $('#room'), end: $('#endscreen'),
    previewVideo: $('#preview-video'), previewAvatar: $('#preview-avatar'), previewNote: $('#preview-avatar-note'),
    previewLevel: $('#preview-level'), lobbyMic: $('#lobby-mic'), lobbyCam: $('#lobby-cam'),
    notice: $('#device-notice'), joinBtn: $('#join-btn'), joinError: $('#join-error'),
    selVideo: $('#select-videoinput'), selAudio: $('#select-audioinput'), selOut: $('#select-audiooutput'),
    fieldOut: $('#field-audiooutput'),
    stage: $('#stage'), grid: $('#grid'), speaker: $('#speaker'), speakerMain: $('#speaker-main'), filmstrip: $('#filmstrip'),
    elapsed: $('#elapsed'), quality: $('#quality'), reconnect: $('#reconnect-pill'), roomTitle: $('#room-title'),
    countNum: $('#topbar-count-num'), countChip: $('#topbar-count'),
    btnMic: $('#btn-mic'), btnCam: $('#btn-cam'), btnShare: $('#btn-share'), btnPeople: $('#btn-people'),
    btnChat: $('#btn-chat'), btnReact: $('#btn-react'), btnHand: $('#btn-hand'), btnLeave: $('#btn-leave'),
    ctlPeopleCount: $('#ctl-people-count'), chatBadge: $('#ctl-chat-badge'),
    reactMenu: $('#react-menu'), leaveMenu: $('#leave-menu'), menuLeave: $('#menu-leave'), menuEnd: $('#menu-end'),
    panel: $('#panel'), panelHeading: $('#panel-heading'), panelClose: $('#panel-close'),
    tabPeople: $('#tab-participants'), tabChat: $('#tab-chat'), tabPeopleCount: $('#tab-people-count'), tabChatUnread: $('#tab-chat-unread'),
    panePeople: $('#pane-participants'), paneChat: $('#pane-chat'), people: $('#people-list'),
    hostActions: $('#host-actions'), muteAll: $('#mute-all-btn'),
    chatLog: $('#chat-log'), chatEmpty: $('#chat-empty'), chatForm: $('#chat-form'), chatInput: $('#chat-input'), chatSend: $('#chat-send'),
    endTitle: $('#end-title'), endText: $('#end-text'), endBack: $('#end-back'), endRejoin: $('#end-rejoin'), endCountdown: $('#end-countdown'),
    audioSink: $('#audio-sink'), toasts: $('#toasts'),
  };

  // ── Small helpers ─────────────────────────────────────────────
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(name, cls = 'icon') {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVGNS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }
  function setIcon(button, name) {
    const use = button.querySelector('use');
    if (use) use.setAttribute('href', '#i-' + name);
  }
  function initialsOf(name) {
    const bits = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!bits.length) return '?';
    return (bits[0][0] + (bits.length > 1 ? bits[bits.length - 1][0] : '')).toUpperCase();
  }
  const pad = (n) => String(n).padStart(2, '0');
  function fmtElapsed(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return hh ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`;
  }
  function fmtTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function playSafe(media) {
    if (!media) return;
    const p = media.play();
    if (p && p.catch) p.catch(() => {});
  }

  // ── Toasts ────────────────────────────────────────────────────
  function toast(text, kind = 'info', opts = {}) {
    const node = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' });
    if (opts.title) node.append(h('strong', { class: 'toast-title', text: opts.title }));
    node.append(h('span', { class: 'toast-text', text }));
    if (opts.action) {
      node.append(h('button', {
        type: 'button', class: 'toast-action', text: opts.action.label,
        onclick: () => { opts.action.run(); dismiss(); },
      }));
    }
    el.toasts.append(node);
    while (el.toasts.children.length > 4) el.toasts.firstElementChild.remove();
    requestAnimationFrame(() => node.classList.add('in'));
    let timer = setTimeout(dismiss, opts.timeout || (kind === 'error' ? 6000 : 3800));
    node.addEventListener('mouseenter', () => clearTimeout(timer));
    node.addEventListener('mouseleave', () => { timer = setTimeout(dismiss, 1800); });
    function dismiss() {
      clearTimeout(timer);
      node.classList.remove('in');
      setTimeout(() => node.remove(), 220);
    }
    return dismiss;
  }

  // ── Websocket ─────────────────────────────────────────────────
  function send(obj) {
    const ws = state.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }
  function sendMedia() {
    send({ type: 'media', audio: !!(state.audio && state.micTrack), video: !!(state.video && state.camTrack), screen: !!state.screen });
  }

  function connect() {
    clearTimeout(state.reconnectTimer);
    const gen = ++state.wsGen;
    let ws;
    try {
      ws = new WebSocket(cfg.wsUrl);
    } catch (err) {
      onSocketClosed({ code: 1006 }, gen);
      return;
    }
    state.ws = ws;
    ws.addEventListener('open', () => { if (gen === state.wsGen) sendMedia(); });
    ws.addEventListener('message', (ev) => {
      if (gen !== state.wsGen) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg && typeof msg.type === 'string') handleMessage(msg);
    });
    ws.addEventListener('close', (ev) => onSocketClosed(ev, gen));
  }

  function onSocketClosed(ev, gen) {
    if (gen !== state.wsGen || state.phase === 'ended') return;
    const code = ev.code;
    if (code === 4401) return endMeeting('auth');
    if (code === 4403) return endMeeting('forbidden');
    if (code === 4404) return endMeeting('missing');
    if (code === 4410) return endMeeting('closed');

    if (state.phase === 'joining' && !state.everWelcomed) {
      if (state.reconnectTry < 2) {
        state.reconnectTimer = setTimeout(connect, RECONNECT_DELAYS[state.reconnectTry++]);
        return;
      }
      state.reconnectTry = 0;
      state.phase = 'lobby';
      el.joinBtn.disabled = false;
      el.joinBtn.textContent = 'Join meeting';
      el.joinError.textContent = "Couldn't reach the meeting server. Check your connection and try again.";
      el.joinError.hidden = false;
      return;
    }
    if (state.phase !== 'room') return;

    // Lost the signalling channel mid-meeting: peers will get a new peer_id from us, so drop them.
    for (const k of [...parts.keys()]) if (k !== 'self') removeParticipant(k, { quiet: true });
    state.selfId = null;
    el.reconnect.hidden = false;
    setQuality('poor');
    if (state.reconnectTry >= RECONNECT_DELAYS.length) return endMeeting('lost');
    state.reconnectTimer = setTimeout(connect, RECONNECT_DELAYS[state.reconnectTry++]);
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'welcome': return onWelcome(msg);
      case 'participant_joined': return onJoined(msg.participant);
      case 'participant_left': return onLeft(msg.peer_id);
      case 'signal': return onSignal(msg);
      case 'media': return onMedia(msg);
      case 'hand': return onHand(msg);
      case 'chat': return addChat(msg, false);
      case 'reaction': return onReaction(msg);
      case 'mute_request': return onMuteRequest(msg);
      case 'ended': return endMeeting(state.endRequested ? 'endedByMe' : 'ended', msg.by);
      case 'error': return toast(String(msg.message || 'Something went wrong'), 'error');
      default: return undefined;
    }
  }

  function onWelcome(msg) {
    const reconnected = state.everWelcomed;
    state.everWelcomed = true;
    state.reconnectTry = 0;
    el.reconnect.hidden = true;
    const me = msg.self || {};
    state.selfId = me.peer_id || null;
    state.selfUserId = me.user_id != null ? me.user_id : state.selfUserId;
    const self = parts.get('self') || createParticipant('self', {}, true);
    Object.assign(self.info, {
      peer_id: me.peer_id, user_id: me.user_id,
      name: me.name || cfg.selfName, initials: me.initials || cfg.selfInitials,
      role: me.role || cfg.selfRole, is_host: me.is_host != null ? !!me.is_host : cfg.isHost,
    });
    if (msg.meeting && msg.meeting.title) {
      el.roomTitle.textContent = msg.meeting.title;
    }
    if (state.phase !== 'room') enterRoom();

    for (const p of msg.participants || []) {
      if (!p || !p.peer_id || p.peer_id === state.selfId) continue;
      const part = upsertRemote(p);
      startOffer(part);
    }
    for (const m of msg.messages || []) addChat(m, true);
    sendMedia();
    if (state.hand) send({ type: 'hand', raised: true });
    if (reconnected) toast('Reconnected', 'success');
    refreshAll();
  }

  function onJoined(info) {
    if (!info || !info.peer_id || info.peer_id === state.selfId) return;
    const existed = parts.has(info.peer_id);
    upsertRemote(info);
    if (!existed || parts.get(info.peer_id).placeholder) toast(`${info.name || 'Someone'} joined`, 'info');
    parts.get(info.peer_id).placeholder = false;
    refreshAll();
  }

  function onLeft(peerId) {
    const p = parts.get(peerId);
    if (!p || p.isSelf) return;
    const name = p.info.name;
    removeParticipant(peerId);
    toast(`${name || 'Someone'} left`, 'info');
  }

  function onMedia(msg) {
    const p = parts.get(key(msg.peer_id));
    if (!p || p.isSelf) return;
    const wasScreen = p.info.screen;
    p.info.audio = !!msg.audio;
    p.info.video = !!msg.video;
    p.info.screen = !!msg.screen;
    if (p.info.screen && !wasScreen) {
      noteSharer(p.key);
      toast(`${p.info.name} is presenting`, 'info');
    }
    refreshAll();
  }

  function onHand(msg) {
    const p = parts.get(key(msg.peer_id));
    if (!p || p.isSelf) return;
    const was = p.info.hand;
    p.info.hand = !!msg.raised;
    if (p.info.hand && !was) toast(`${p.info.name} raised their hand`, 'info', { title: '✋' });
    refreshAll();
  }

  function onReaction(msg) {
    if (!EMOJIS.includes(msg.emoji)) return;
    const k = key(msg.peer_id);
    if (k === 'self') return; // shown locally when sent
    floatReaction(k, msg.emoji);
  }

  function onMuteRequest(msg) {
    if (state.audio && state.micTrack) {
      setMic(false);
    }
    toast(`${msg.by || 'The host'} muted everyone. Unmute when you need to speak.`, 'info', { title: 'You were muted' });
  }

  // ── Participants & tiles ──────────────────────────────────────
  function createParticipant(k, info, isSelf = false) {
    const p = {
      key: k, isSelf,
      info: {
        peer_id: info.peer_id, user_id: info.user_id,
        name: info.name || (isSelf ? cfg.selfName : 'Guest'),
        initials: info.initials || initialsOf(info.name),
        role: info.role || '', is_host: !!info.is_host,
        audio: !!info.audio, video: !!info.video, screen: !!info.screen, hand: !!info.hand,
      },
      joinedSeq: performance.now(),
      pc: null, pendingIce: [], chain: Promise.resolve(), offerer: false,
      audioTx: null, videoTx: null, videoTrack: null, audioTrack: null, audioEl: null,
      meter: null, lastSpoke: 0, connected: isSelf, statsPrev: null, quality: 'good',
      placeholder: false,
    };
    p.tile = buildTile(p);
    parts.set(k, p);
    if (p.info.screen) noteSharer(k);
    return p;
  }

  function upsertRemote(info) {
    let p = parts.get(info.peer_id);
    if (!p) return createParticipant(info.peer_id, info);
    Object.assign(p.info, {
      user_id: info.user_id, name: info.name || p.info.name,
      initials: info.initials || initialsOf(info.name), role: info.role || p.info.role,
      is_host: !!info.is_host, audio: !!info.audio, video: !!info.video,
      screen: !!info.screen, hand: !!info.hand,
    });
    if (p.info.screen) noteSharer(p.key);
    return p;
  }

  function buildTile(p) {
    const video = h('video', { playsinline: true, autoplay: true, muted: true });
    video.muted = true;
    const avatar = h('div', { class: 'tile-avatar' }, h('span', { class: 'avatar avatar-lg' }));
    const name = h('span', { class: 'tile-name-text' });
    const mic = h('span', { class: 'tile-mic', title: 'Muted' }, icon('mic-off', 'icon icon-xs'));
    const hand = h('span', { class: 'tile-hand', 'aria-label': 'Hand raised' }, '✋');
    const reactions = h('div', { class: 'tile-reactions', 'aria-hidden': 'true' });
    const status = h('div', { class: 'tile-status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', { text: 'Connecting…' }));
    const root = h('div', { class: 'tile' + (p.isSelf ? ' is-self' : ''), 'data-key': p.key, role: 'group' },
      video, avatar, status, reactions, hand,
      h('div', { class: 'tile-label' }, mic, name));
    return { root, video, avatar, avatarText: avatar.firstChild, name, mic, hand, reactions, status };
  }

  function removeParticipant(k, { quiet = false } = {}) {
    const p = parts.get(k);
    if (!p) return;
    if (p.pc) { try { p.pc.close(); } catch (_) { /* closed */ } }
    detachMeter(p);
    if (p.audioEl) { p.audioEl.srcObject = null; p.audioEl.remove(); }
    p.tile.video.srcObject = null;
    p.tile.root.remove();
    parts.delete(k);
    state.screenOrder = state.screenOrder.filter((x) => x !== k);
    if (!quiet) refreshAll(); else layout();
  }

  function noteSharer(k) {
    state.screenOrder = state.screenOrder.filter((x) => x !== k);
    state.screenOrder.push(k);
  }

  function selfVideoTrack() {
    if (state.screen && state.screenTrack) return state.screenTrack;
    if (state.video && state.camTrack) return state.camTrack;
    return null;
  }

  function renderTile(p) {
    const t = p.tile;
    const info = p.info;
    let showVideo;
    if (p.isSelf) {
      const track = selfVideoTrack();
      info.audio = !!(state.audio && state.micTrack);
      info.video = !!(state.video && state.camTrack);
      info.screen = !!state.screen;
      info.hand = state.hand;
      const current = t.video.srcObject && t.video.srcObject.getVideoTracks()[0];
      if (track && current !== track) { t.video.srcObject = new MediaStream([track]); playSafe(t.video); }
      if (!track && t.video.srcObject) t.video.srcObject = null;
      showVideo = !!track;
      t.video.classList.toggle('mirror', !state.screen);
    } else {
      const track = p.videoTrack;
      showVideo = !!(track && track.readyState === 'live' && !track.muted && (info.video || info.screen));
    }
    t.root.classList.toggle('video-off', !showVideo);
    t.root.classList.toggle('is-screen', !!info.screen);
    t.root.classList.toggle('hand-up', !!info.hand);
    t.root.classList.toggle('connecting', !p.isSelf && !p.connected);
    t.mic.hidden = !!info.audio;
    t.hand.hidden = !info.hand;
    t.avatarText.textContent = info.initials || initialsOf(info.name);
    let label = info.name + (p.isSelf ? ' (You)' : '');
    if (info.screen) label = p.isSelf ? 'You are presenting' : `${info.name} · presenting`;
    t.name.textContent = label;
    t.root.setAttribute('aria-label', `${info.name}${p.isSelf ? ', you' : ''}${info.audio ? '' : ', muted'}${info.hand ? ', hand raised' : ''}`);
  }

  function orderedParts() {
    return [...parts.values()].sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return a.joinedSeq - b.joinedSeq;
    });
  }

  function currentSharer() {
    for (let i = state.screenOrder.length - 1; i >= 0; i--) {
      const p = parts.get(state.screenOrder[i]);
      if (p && p.info.screen) return p;
    }
    return null;
  }

  function placeTile(p, container) {
    if (p.tile.root.parentNode !== container) {
      container.append(p.tile.root);
      playSafe(p.tile.video); // re-parenting pauses media elements
    }
  }

  function layout() {
    if (state.phase !== 'room') return;
    const list = orderedParts();
    const sharer = currentSharer();
    if (sharer) {
      el.grid.hidden = true;
      el.speaker.hidden = false;
      el.stage.classList.add('is-speaker');
      placeTile(sharer, el.speakerMain);
      for (const p of list) if (p !== sharer) placeTile(p, el.filmstrip);
      // keep filmstrip order stable
      for (const p of list) if (p !== sharer && p.tile.root.parentNode === el.filmstrip) el.filmstrip.append(p.tile.root);
      el.filmstrip.hidden = list.length < 2;
      sizeSpeaker();
    } else {
      el.speaker.hidden = true;
      el.grid.hidden = false;
      el.stage.classList.remove('is-speaker');
      for (const p of list) placeTile(p, el.grid);
      list.forEach((p, i) => { p.tile.root.style.order = String(i); });
      sizeGrid(list.length);
    }
  }

  /** Pick the column count that gives the biggest tiles, with aspect ratio clamped to a sensible range. */
  function sizeGrid(n) {
    const box = el.grid.getBoundingClientRect();
    const gap = mobileQuery.matches ? 6 : 10;
    const W = Math.max(0, box.width), H = Math.max(0, box.height);
    if (!n || !W || !H) return;
    const minA = mobileQuery.matches ? 0.62 : 4 / 3;
    const maxA = 16 / 9;
    let best = { w: 0, h: 0, cols: 1 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const cw = (W - gap * (cols - 1)) / cols;
      const ch = (H - gap * (rows - 1)) / rows;
      let w = cw, hh = ch;
      if (cw / ch > maxA) w = ch * maxA;
      else if (cw / ch < minA) hh = cw / minA;
      if (w * hh > best.w * best.h) best = { w, h: hh, cols };
    }
    el.grid.style.setProperty('--tile-w', `${Math.floor(best.w)}px`);
    el.grid.style.setProperty('--tile-h', `${Math.floor(best.h)}px`);
    el.grid.style.setProperty('--gap', `${gap}px`);
    el.grid.dataset.count = String(n);
  }
  function sizeSpeaker() { /* CSS handles the speaker layout; hook kept for symmetry */ }

  function refreshAll() {
    for (const p of parts.values()) renderTile(p);
    layout();
    renderPeople();
    renderControls();
    const n = parts.size;
    el.countNum.textContent = String(n);
    el.countChip.setAttribute('aria-label', `${n} participant${n === 1 ? '' : 's'}`);
    el.ctlPeopleCount.textContent = String(n);
    el.tabPeopleCount.textContent = String(n);
    el.btnPeople.setAttribute('aria-label', `Participants, ${n}`);
  }

  // ── WebRTC ────────────────────────────────────────────────────
  function createPC(p, offerer) {
    const pc = new RTCPeerConnection({ iceServers });
    p.pc = pc;
    p.offerer = offerer;
    p.pendingIce = [];
    p.connected = false;
    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate) send({ type: 'signal', to: p.key, kind: 'ice', payload: ev.candidate.toJSON() });
    });
    pc.addEventListener('track', (ev) => onRemoteTrack(p, ev.track));
    pc.addEventListener('connectionstatechange', () => {
      if (p.pc !== pc) return;
      const s = pc.connectionState;
      if (s === 'connected') { p.connected = true; p.failedAt = 0; }
      if (s === 'failed') {
        p.connected = false;
        if (p.offerer) {
          // ICE restart: newer browsers support restartIce(); fall back to an iceRestart offer.
          p.chain = p.chain.then(() => makeOffer(p, true)).catch(logErr);
        }
      }
      renderTile(p);
      layout();
    });
    if (offerer) {
      p.audioTx = pc.addTransceiver(state.micTrack || 'audio', { direction: 'sendrecv' });
      p.videoTx = pc.addTransceiver(selfVideoTrack() || 'video', { direction: 'sendrecv' });
    }
    return pc;
  }

  function onRemoteTrack(p, track) {
    if (track.kind === 'video') {
      p.videoTrack = track;
      p.tile.video.srcObject = new MediaStream([track]);
      playSafe(p.tile.video);
      track.addEventListener('mute', () => renderTile(p));
      track.addEventListener('unmute', () => { renderTile(p); playSafe(p.tile.video); });
      track.addEventListener('ended', () => renderTile(p));
    } else if (track.kind === 'audio') {
      p.audioTrack = track;
      if (!p.audioEl) {
        p.audioEl = h('audio', { autoplay: true });
        el.audioSink.append(p.audioEl);
        if (CAN_SINK && state.devices.audiooutput) p.audioEl.setSinkId(state.devices.audiooutput).catch(() => {});
      }
      p.audioEl.srcObject = new MediaStream([track]);
      const pr = p.audioEl.play();
      if (pr && pr.catch) pr.catch(() => offerAudioUnlock());
      attachMeter(p, track);
    }
    renderTile(p);
  }

  let audioUnlockShown = false;
  function offerAudioUnlock() {
    if (audioUnlockShown) return;
    audioUnlockShown = true;
    toast('Your browser paused incoming audio.', 'info', {
      timeout: 15000,
      action: { label: 'Enable audio', run: () => { audioUnlockShown = false; for (const p of parts.values()) if (p.audioEl) playSafe(p.audioEl); ensureAudioCtx(); } },
    });
  }

  function startOffer(p) {
    if (p.pc) { try { p.pc.close(); } catch (_) { /* ignore */ } }
    createPC(p, true);
    p.chain = p.chain.then(() => makeOffer(p, false)).catch(logErr);
  }

  async function makeOffer(p, iceRestart) {
    const pc = p.pc;
    if (!pc || pc.signalingState === 'closed') return;
    const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(offer);
    send({ type: 'signal', to: p.key, kind: 'offer', payload: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  }

  function onSignal(msg) {
    const from = msg.from;
    if (!from || from === state.selfId) return;
    let p = parts.get(from);
    if (!p) {
      // An offer can outrun participant_joined; keep a placeholder until the info arrives.
      p = createParticipant(from, { peer_id: from, name: 'Joining…', initials: '·' });
      p.placeholder = true;
      refreshAll();
    }
    const payload = msg.payload;
    p.chain = p.chain.then(async () => {
      if (msg.kind === 'offer') await handleOffer(p, payload);
      else if (msg.kind === 'answer') await handleAnswer(p, payload);
      else if (msg.kind === 'ice') await handleIce(p, payload);
    }).catch(logErr);
  }

  async function handleOffer(p, desc) {
    if (!p.pc || p.pc.signalingState === 'closed') createPC(p, false);
    const pc = p.pc;
    if (pc.signalingState !== 'stable') {
      // Shouldn't happen (only newcomers offer), but be polite on glare.
      await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
    }
    await pc.setRemoteDescription(desc);
    for (const t of pc.getTransceivers()) {
      const kind = t.receiver && t.receiver.track && t.receiver.track.kind;
      if (kind === 'audio' && !p.audioTx) p.audioTx = t;
      if (kind === 'video' && !p.videoTx) p.videoTx = t;
    }
    // Always sendrecv, even without a local track, so mic/camera/screen can be attached later
    // with replaceTrack and no renegotiation.
    if (p.audioTx) { p.audioTx.direction = 'sendrecv'; await p.audioTx.sender.replaceTrack(state.micTrack || null); }
    if (p.videoTx) { p.videoTx.direction = 'sendrecv'; await p.videoTx.sender.replaceTrack(selfVideoTrack()); }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: 'signal', to: p.key, kind: 'answer', payload: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    await flushIce(p);
  }

  async function handleAnswer(p, desc) {
    if (!p.pc || p.pc.signalingState !== 'have-local-offer') return;
    await p.pc.setRemoteDescription(desc);
    await flushIce(p);
  }

  async function handleIce(p, cand) {
    if (!cand) return;
    if (!p.pc || !p.pc.remoteDescription) { p.pendingIce.push(cand); return; }
    await p.pc.addIceCandidate(cand).catch(() => {});
  }

  async function flushIce(p) {
    const queued = p.pendingIce.splice(0);
    for (const c of queued) await p.pc.addIceCandidate(c).catch(() => {});
  }

  function replaceSenders(kind) {
    const track = kind === 'audio' ? (state.micTrack || null) : selfVideoTrack();
    const jobs = [];
    for (const p of parts.values()) {
      const tx = kind === 'audio' ? p.audioTx : p.videoTx;
      if (p.pc && tx && p.pc.signalingState !== 'closed') jobs.push(tx.sender.replaceTrack(track).catch(logErr));
    }
    return Promise.all(jobs);
  }

  function logErr(err) {
    // Keep the console useful without crashing the UI.
    if (window.console) console.warn('[meeting]', err);
  }

  // ── Local media ───────────────────────────────────────────────
  function classify(err) {
    const n = err && err.name;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'missing';
    if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
    return 'other';
  }

  async function getTrack(kind, deviceId) {
    const s = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: AUDIO_C(deviceId) } : { video: VIDEO_C(deviceId) });
    return kind === 'audio' ? s.getAudioTracks()[0] : s.getVideoTracks()[0];
  }

  async function initMedia() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      state.micErr = state.camErr = window.isSecureContext ? 'unsupported' : 'insecure';
    } else {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_C(), video: VIDEO_C() });
        state.micTrack = s.getAudioTracks()[0] || null;
        state.camTrack = s.getVideoTracks()[0] || null;
      } catch (_) {
        // One of the two failed; find out which so we can still use the other.
        await Promise.all(['audio', 'video'].map(async (kind) => {
          try {
            const t = await getTrack(kind);
            if (kind === 'audio') state.micTrack = t; else state.camTrack = t;
          } catch (err) {
            if (kind === 'audio') state.micErr = classify(err); else state.camErr = classify(err);
          }
        }));
      }
    }
    state.hasMic = !!state.micTrack;
    state.hasCam = !!state.camTrack;
    state.audio = state.hasMic;
    state.video = state.hasCam;
    if (state.micTrack) state.devices.audioinput = state.micTrack.getSettings().deviceId || '';
    if (state.camTrack) state.devices.videoinput = state.camTrack.getSettings().deviceId || '';
    watchTrackEnd(state.micTrack, 'audio');
    watchTrackEnd(state.camTrack, 'video');
    await refreshDevices();
    renderLobby();
    attachSelfMeter();
    el.joinBtn.disabled = false;
    el.joinBtn.textContent = 'Join meeting';
  }

  function watchTrackEnd(track, kind) {
    if (!track) return;
    track.addEventListener('ended', () => {
      // Device unplugged or revoked.
      if (kind === 'audio' && state.micTrack === track) {
        state.micTrack = null; state.audio = false; state.hasMic = false; state.micErr = 'missing';
        replaceSenders('audio'); detachMeter(parts.get('self'));
        if (state.phase === 'room') toast('Your microphone was disconnected.', 'error');
      }
      if (kind === 'video' && state.camTrack === track) {
        state.camTrack = null; state.video = false; state.hasCam = false; state.camErr = 'missing';
        replaceSenders('video');
        if (state.phase === 'room') toast('Your camera was disconnected.', 'error');
      }
      sendMedia(); renderLobby(); refreshAll(); refreshDevices();
    });
  }

  async function refreshDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    let list = [];
    try { list = await navigator.mediaDevices.enumerateDevices(); } catch (_) { return; }
    fillSelect(el.selVideo, list.filter((d) => d.kind === 'videoinput'), state.devices.videoinput, 'Camera', state.camErr);
    fillSelect(el.selAudio, list.filter((d) => d.kind === 'audioinput'), state.devices.audioinput, 'Microphone', state.micErr);
    const outs = list.filter((d) => d.kind === 'audiooutput');
    el.fieldOut.hidden = !(CAN_SINK && outs.some((d) => d.deviceId));
    if (CAN_SINK) fillSelect(el.selOut, outs, state.devices.audiooutput || 'default', 'Speaker', null);
  }

  function fillSelect(select, devices, current, noun, err) {
    select.replaceChildren();
    const usable = devices.filter((d) => d.deviceId);
    if (!usable.length) {
      const label = err === 'denied' ? `${noun} blocked` : `No ${noun.toLowerCase()} found`;
      select.append(h('option', { value: '', text: label }));
      select.disabled = true;
      return;
    }
    usable.forEach((d, i) => {
      select.append(h('option', { value: d.deviceId, text: d.label || `${noun} ${i + 1}` }));
    });
    select.disabled = false;
    if (current && usable.some((d) => d.deviceId === current)) select.value = current;
  }

  async function switchDevice(kind, deviceId) {
    if (kind === 'audiooutput') {
      state.devices.audiooutput = deviceId;
      for (const p of parts.values()) if (p.audioEl && p.audioEl.setSinkId) p.audioEl.setSinkId(deviceId).catch(() => {});
      return;
    }
    state.devices[kind] = deviceId;
    const isAudio = kind === 'audioinput';
    if (!isAudio && !state.video) return; // picked for next time the camera turns on
    try {
      const track = await getTrack(isAudio ? 'audio' : 'video', deviceId);
      if (isAudio) {
        const old = state.micTrack;
        track.enabled = state.audio;
        state.micTrack = track; state.hasMic = true; state.micErr = null;
        if (old) old.stop();
        watchTrackEnd(track, 'audio');
        attachSelfMeter();
        await replaceSenders('audio');
      } else {
        const old = state.camTrack;
        state.camTrack = track; state.hasCam = true; state.camErr = null;
        if (old) old.stop();
        watchTrackEnd(track, 'video');
        await replaceSenders('video');
      }
    } catch (err) {
      toast(`Couldn't switch ${isAudio ? 'microphone' : 'camera'}: ${describeErr(classify(err), isAudio ? 'microphone' : 'camera')}`, 'error');
    }
    renderLobby();
    refreshAll();
  }

  function describeErr(code, noun) {
    switch (code) {
      case 'denied': return `${noun} access is blocked. Allow it in your browser's site settings.`;
      case 'missing': return `no ${noun} was found.`;
      case 'busy': return `the ${noun} is in use by another app.`;
      case 'insecure': return 'camera and microphone need a secure (https) connection.';
      case 'unsupported': return "this browser can't use a camera or microphone.";
      default: return `the ${noun} couldn't be started.`;
    }
  }

  async function setMic(on) {
    if (on && !state.micTrack) {
      try {
        const t = await getTrack('audio', state.devices.audioinput);
        state.micTrack = t; state.hasMic = true; state.micErr = null;
        watchTrackEnd(t, 'audio');
        await replaceSenders('audio');
        attachSelfMeter();
        refreshDevices();
      } catch (err) {
        state.micErr = classify(err);
        toast(`Can't unmute: ${describeErr(state.micErr, 'microphone')}`, 'error');
        renderLobby(); renderControls();
        return;
      }
    }
    state.audio = !!on && !!state.micTrack;
    if (state.micTrack) state.micTrack.enabled = state.audio;
    sendMedia();
    renderLobby();
    refreshAll();
  }

  async function setCam(on) {
    if (on) {
      try {
        const t = await getTrack('video', state.devices.videoinput);
        if (state.camTrack) state.camTrack.stop();
        state.camTrack = t; state.hasCam = true; state.camErr = null;
        state.video = true;
        watchTrackEnd(t, 'video');
        if (!state.devices.videoinput) state.devices.videoinput = t.getSettings().deviceId || '';
        refreshDevices();
      } catch (err) {
        state.camErr = classify(err);
        toast(`Can't start video: ${describeErr(state.camErr, 'camera')}`, 'error');
        renderLobby(); renderControls();
        return;
      }
    } else {
      state.video = false;
      // Stop the track so the camera light goes off.
      if (state.camTrack) { const t = state.camTrack; state.camTrack = null; t.stop(); }
    }
    await replaceSenders('video');
    sendMedia();
    renderLobby();
    refreshAll();
  }

  async function toggleShare() {
    if (state.screen) return stopShare();
    if (!CAN_SHARE) return;
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch (err) {
      if (err && err.name !== 'NotAllowedError' && err.name !== 'AbortError') toast("Couldn't start screen sharing.", 'error');
      return;
    }
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    try { track.contentHint = 'detail'; } catch (_) { /* unsupported */ }
    track.addEventListener('ended', () => { if (state.screenTrack === track) stopShare(); });
    state.screenTrack = track;
    state.screen = true;
    noteSharer('self');
    await replaceSenders('video');
    sendMedia();
    refreshAll();
  }

  async function stopShare() {
    const t = state.screenTrack;
    state.screenTrack = null;
    state.screen = false;
    if (t) t.stop();
    await replaceSenders('video');
    sendMedia();
    refreshAll();
  }

  function toggleHand() {
    state.hand = !state.hand;
    send({ type: 'hand', raised: state.hand });
    refreshAll();
  }

  function sendReaction(emoji) {
    const now = Date.now();
    if (now - state.lastReactionAt < 500) return;
    state.lastReactionAt = now;
    send({ type: 'reaction', emoji });
    floatReaction('self', emoji);
  }

  function floatReaction(k, emoji) {
    const p = parts.get(k);
    if (!p) return;
    const bubble = h('span', { class: 'reaction', text: emoji });
    bubble.style.setProperty('--drift', `${Math.round(Math.random() * 40 - 20)}px`);
    p.tile.reactions.append(bubble);
    bubble.addEventListener('animationend', () => bubble.remove());
    setTimeout(() => bubble.remove(), 4000);
  }

  // ── Audio levels / active speaker ─────────────────────────────
  let audioCtx = null;
  function ensureAudioCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) { try { audioCtx = new AC(); } catch (_) { return null; } }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function attachMeter(p, track) {
    if (!p) return;
    detachMeter(p);
    const ctx = ensureAudioCtx();
    if (!ctx || !track) return;
    try {
      const src = ctx.createMediaStreamSource(new MediaStream([track]));
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      an.smoothingTimeConstant = 0.2;
      src.connect(an);
      p.meter = { src, an, buf: new Float32Array(an.fftSize), level: 0 };
    } catch (err) { logErr(err); }
  }
  function detachMeter(p) {
    if (!p || !p.meter) return;
    try { p.meter.src.disconnect(); } catch (_) { /* ignore */ }
    p.meter = null;
  }
  const lobbyMeter = { p: { meter: null } };
  function attachSelfMeter() {
    if (state.phase === 'lobby' || state.phase === 'joining') attachMeter(lobbyMeter.p, state.micTrack);
    const self = parts.get('self');
    if (self) attachMeter(self, state.micTrack);
  }
  function readLevel(meter) {
    meter.an.getFloatTimeDomainData(meter.buf);
    let sum = 0;
    for (let i = 0; i < meter.buf.length; i++) sum += meter.buf[i] * meter.buf[i];
    const rms = Math.sqrt(sum / meter.buf.length);
    meter.level = Math.max(rms, meter.level * 0.75);
    return rms;
  }
  setInterval(() => {
    const now = performance.now();
    if (state.phase === 'lobby' || state.phase === 'joining') {
      const m = lobbyMeter.p.meter;
      const lvl = m && state.audio ? Math.min(1, readLevel(m) * 9) : 0;
      el.previewLevel.style.setProperty('--level', lvl.toFixed(2));
      el.previewLevel.classList.toggle('active', lvl > 0.12);
      return;
    }
    if (state.phase !== 'room') return;
    for (const p of parts.values()) {
      let speaking = false;
      if (p.meter) {
        const rms = readLevel(p.meter);
        speaking = p.info.audio && rms > 0.015;
      }
      if (speaking) p.lastSpoke = now;
      p.tile.root.classList.toggle('speaking', now - p.lastSpoke < 450);
    }
  }, 90);

  // ── Connection quality ────────────────────────────────────────
  const QUALITY_TEXT = { good: 'Connection: good', fair: 'Connection: unstable', poor: 'Connection: poor' };
  function setQuality(q) {
    state.quality = q;
    el.quality.dataset.q = q;
    el.quality.setAttribute('aria-label', QUALITY_TEXT[q]);
    el.quality.dataset.tip = QUALITY_TEXT[q];
  }
  async function pollQuality() {
    if (state.phase !== 'room') return;
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) { setQuality('poor'); return; }
    let worst = 0;
    for (const p of parts.values()) {
      if (!p.pc || p.isSelf) continue;
      const cs = p.pc.connectionState;
      if (cs === 'failed' || cs === 'disconnected') { worst = Math.max(worst, 2); continue; }
      if (cs !== 'connected') continue;
      try {
        const stats = await p.pc.getStats();
        let rtt = null, lost = 0, recv = 0;
        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') rtt = r.currentRoundTripTime;
          if (r.type === 'inbound-rtp') { lost += r.packetsLost || 0; recv += r.packetsReceived || 0; }
        });
        const prev = p.statsPrev || { lost: 0, recv: 0 };
        const dl = Math.max(0, lost - prev.lost), dr = Math.max(0, recv - prev.recv);
        p.statsPrev = { lost, recv };
        const loss = dl + dr ? dl / (dl + dr) : 0;
        let q = 0;
        if ((rtt != null && rtt > 0.3) || loss > 0.03) q = 1;
        if ((rtt != null && rtt > 0.7) || loss > 0.1) q = 2;
        worst = Math.max(worst, q);
      } catch (_) { /* pc closed mid-poll */ }
    }
    setQuality(['good', 'fair', 'poor'][worst]);
  }
  setInterval(pollQuality, 3000);

  // ── Lobby rendering ───────────────────────────────────────────
  function renderLobby() {
    const camOn = !!(state.video && state.camTrack);
    if (camOn) {
      const cur = el.previewVideo.srcObject && el.previewVideo.srcObject.getVideoTracks()[0];
      if (cur !== state.camTrack) { el.previewVideo.srcObject = new MediaStream([state.camTrack]); playSafe(el.previewVideo); }
    } else {
      el.previewVideo.srcObject = null;
    }
    $('#preview-frame').classList.toggle('video-off', !camOn);
    el.previewNote.textContent = state.camErr && !state.camTrack ? (state.camErr === 'denied' ? 'Camera blocked' : 'No camera') : 'Camera is off';

    const micOn = !!(state.audio && state.micTrack);
    paintRoundToggle(el.lobbyMic, micOn, 'mic', 'Mute microphone', 'Unmute microphone', `${MOD}D`, !state.micTrack && state.micErr === 'denied');
    paintRoundToggle(el.lobbyCam, camOn, 'cam', 'Turn camera off', 'Turn camera on', `${MOD}E`, !state.camTrack && state.camErr === 'denied');

    // Device notice
    const msgs = [];
    const both = state.micErr && state.camErr && !state.micTrack && !state.camTrack;
    if (both && state.micErr === state.camErr) {
      if (state.micErr === 'denied') msgs.push("Camera and microphone are blocked. You can still join and listen — allow access in your browser's site settings, then try again.");
      else if (state.micErr === 'missing') msgs.push('No camera or microphone found. You can still join with your avatar and listen in.');
      else msgs.push(`${capitalize(describeErr(state.micErr, 'camera and microphone'))} You can still join with your avatar.`);
    } else {
      if (state.camErr && !state.camTrack) msgs.push(`Camera: ${describeErr(state.camErr, 'camera')}`);
      if (state.micErr && !state.micTrack) msgs.push(`Microphone: ${describeErr(state.micErr, 'microphone')}`);
    }
    el.notice.replaceChildren();
    if (msgs.length) {
      for (const m of msgs) el.notice.append(h('p', { text: m }));
      el.notice.append(h('button', { type: 'button', class: 'link-btn', text: 'Try again', onclick: retryDevices }));
    }
    el.notice.hidden = !msgs.length;
  }
  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  async function retryDevices() {
    state.micErr = state.camErr = null;
    if (!state.micTrack) {
      try { const t = await getTrack('audio', state.devices.audioinput); state.micTrack = t; state.hasMic = true; state.audio = true; watchTrackEnd(t, 'audio'); } catch (err) { state.micErr = classify(err); }
    }
    if (!state.camTrack) {
      try { const t = await getTrack('video', state.devices.videoinput); state.camTrack = t; state.hasCam = true; state.video = true; watchTrackEnd(t, 'video'); } catch (err) { state.camErr = classify(err); }
    }
    attachSelfMeter();
    await refreshDevices();
    renderLobby();
  }

  function paintRoundToggle(btn, on, iconBase, offLabel, onLabel, shortcut, blocked) {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('is-off', !on);
    btn.setAttribute('aria-label', on ? offLabel : onLabel);
    btn.dataset.tip = `${on ? offLabel : onLabel} (${shortcut})${blocked ? ' — access blocked' : ''}`;
    btn.setAttribute('aria-keyshortcuts', shortcut.replace('⌘', 'Meta+').replace('Ctrl+', 'Control+'));
    setIcon(btn, on ? iconBase : `${iconBase}-off`);
  }

  // ── Controls rendering ────────────────────────────────────────
  function paintCtl(btn, { pressed, label, iconName, tip, off, disabled }) {
    if (pressed != null) btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.querySelector('.ctl-label').textContent = label;
    if (iconName) setIcon(btn, iconName);
    btn.dataset.tip = tip || label;
    btn.classList.toggle('is-off', !!off);
    btn.disabled = !!disabled;
  }

  function renderControls() {
    const micOn = !!(state.audio && state.micTrack);
    paintCtl(el.btnMic, {
      pressed: !micOn, label: micOn ? 'Mute' : 'Unmute', iconName: micOn ? 'mic' : 'mic-off', off: !micOn,
      tip: (micOn ? 'Mute' : 'Unmute') + ` (${MOD}D)` + (!state.micTrack && state.micErr === 'denied' ? ' — microphone blocked' : ''),
    });
    el.btnMic.setAttribute('aria-keyshortcuts', IS_MAC ? 'Meta+D' : 'Control+D');
    const camOn = !!(state.video && state.camTrack);
    paintCtl(el.btnCam, {
      pressed: !camOn, label: camOn ? 'Stop video' : 'Start video', iconName: camOn ? 'cam' : 'cam-off', off: !camOn,
      tip: (camOn ? 'Stop video' : 'Start video') + ` (${MOD}E)` + (!state.camTrack && state.camErr === 'denied' ? ' — camera blocked' : ''),
    });
    el.btnCam.setAttribute('aria-keyshortcuts', IS_MAC ? 'Meta+E' : 'Control+E');
    paintCtl(el.btnShare, {
      pressed: state.screen, label: state.screen ? 'Stop sharing' : 'Share screen', iconName: state.screen ? 'screen-off' : 'screen',
      tip: CAN_SHARE ? (state.screen ? 'Stop sharing' : 'Share screen') : "Screen sharing isn't supported on this device",
      disabled: !CAN_SHARE,
    });
    el.btnShare.classList.toggle('is-active', state.screen);
    el.btnShare.hidden = !CAN_SHARE && mobileQuery.matches;
    paintCtl(el.btnHand, { pressed: state.hand, label: state.hand ? 'Lower hand' : 'Raise hand' });
    el.btnHand.classList.toggle('is-active', state.hand);
    el.btnPeople.classList.toggle('is-active', state.panelOpen && state.panelTab === 'participants');
    el.btnChat.classList.toggle('is-active', state.panelOpen && state.panelTab === 'chat');
    el.btnPeople.setAttribute('aria-expanded', String(state.panelOpen && state.panelTab === 'participants'));
    el.btnChat.setAttribute('aria-expanded', String(state.panelOpen && state.panelTab === 'chat'));
    el.chatBadge.hidden = !state.unread;
    el.chatBadge.textContent = state.unread > 9 ? '9+' : String(state.unread);
    el.tabChatUnread.hidden = !state.unread;
    el.tabChatUnread.textContent = el.chatBadge.textContent;
    el.btnChat.setAttribute('aria-label', state.unread ? `Chat, ${state.unread} unread` : 'Chat');
    el.hostActions.hidden = !cfg.isHost;
    el.muteAll.disabled = parts.size < 2;
  }

  function renderPeople() {
    const list = orderedParts().sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      if (a.info.hand !== b.info.hand) return a.info.hand ? -1 : 1;
      if (a.info.is_host !== b.info.is_host) return a.info.is_host ? -1 : 1;
      return String(a.info.name).localeCompare(String(b.info.name));
    });
    el.people.replaceChildren(...list.map((p) => {
      const i = p.info;
      const meta = [i.role, i.is_host ? 'Host' : ''].filter(Boolean).join(' · ');
      const statusIcons = h('span', { class: 'person-icons' });
      if (i.hand) statusIcons.append(h('span', { class: 'person-hand', title: 'Hand raised', 'aria-label': 'Hand raised' }, '✋'));
      if (i.screen) statusIcons.append(h('span', { class: 'person-icon on', title: 'Presenting', 'aria-label': 'Presenting' }, icon('screen', 'icon icon-sm')));
      statusIcons.append(h('span', { class: 'person-icon' + (i.video ? ' on' : ' off'), title: i.video ? 'Camera on' : 'Camera off', 'aria-label': i.video ? 'Camera on' : 'Camera off' }, icon(i.video ? 'cam' : 'cam-off', 'icon icon-sm')));
      statusIcons.append(h('span', { class: 'person-icon' + (i.audio ? ' on' : ' off'), title: i.audio ? 'Mic on' : 'Muted', 'aria-label': i.audio ? 'Mic on' : 'Muted' }, icon(i.audio ? 'mic' : 'mic-off', 'icon icon-sm')));
      return h('li', { class: 'person' },
        h('span', { class: 'avatar avatar-sm', text: i.initials || initialsOf(i.name), 'aria-hidden': 'true' }),
        h('span', { class: 'person-text' },
          h('span', { class: 'person-name', text: i.name + (p.isSelf ? ' (You)' : '') }),
          meta ? h('span', { class: 'person-meta', text: meta }) : null),
        statusIcons);
    }));
  }

  // ── Chat ──────────────────────────────────────────────────────
  function addChat(m, fromHistory) {
    if (!m || typeof m.text !== 'string') return;
    if (m.id != null) {
      if (state.seenMsg.has(m.id)) return;
      state.seenMsg.add(m.id);
    }
    const mine = (state.selfId && m.peer_id === state.selfId) || (state.selfUserId != null && m.sender_id === state.selfUserId);
    const nearBottom = el.chatLog.scrollHeight - el.chatLog.scrollTop - el.chatLog.clientHeight < 80;
    el.chatEmpty.hidden = true;
    const ts = m.created_at ? new Date(m.created_at).getTime() : Date.now();
    const prev = state.lastMsg;
    const grouped = prev && prev.sender_id === m.sender_id && prev.sender === m.sender && ts - prev.ts < 120000;
    const node = h('div', { class: 'msg' + (mine ? ' mine' : '') + (grouped ? ' grouped' : '') });
    if (!grouped) {
      node.append(h('div', { class: 'msg-meta' },
        h('span', { class: 'msg-name', text: mine ? 'You' : String(m.sender || 'Someone') }),
        h('time', { class: 'msg-time', datetime: m.created_at || '', text: fmtTime(m.created_at) })));
    }
    node.append(h('p', { class: 'msg-text', text: m.text }));
    el.chatLog.append(node);
    state.lastMsg = { sender_id: m.sender_id, sender: m.sender, ts };
    if (nearBottom || mine || fromHistory) el.chatLog.scrollTop = el.chatLog.scrollHeight;

    const viewing = state.panelOpen && state.panelTab === 'chat';
    if (!fromHistory && !mine && !viewing) {
      state.unread += 1;
      renderControls();
      toast(m.text.length > 120 ? `${m.text.slice(0, 117)}…` : m.text, 'chat', {
        title: String(m.sender || 'New message'),
        action: { label: 'Reply', run: () => openPanel('chat', el.btnChat) },
      });
    }
  }

  function sendChat() {
    const text = el.chatInput.value.trim();
    if (!text) return;
    if (text.length > 2000) { toast('Messages can be up to 2000 characters.', 'error'); return; }
    if (!send({ type: 'chat', text })) { toast('Not connected — message not sent.', 'error'); return; }
    el.chatInput.value = '';
    autoGrow();
    el.chatSend.disabled = true;
  }
  function autoGrow() {
    el.chatInput.style.height = 'auto';
    el.chatInput.style.height = `${Math.min(el.chatInput.scrollHeight, 140)}px`;
  }

  // ── Side panel ────────────────────────────────────────────────
  function openPanel(tab, trigger) {
    state.panelTab = tab;
    if (!state.panelOpen) state.panelTrigger = trigger || document.activeElement;
    state.panelOpen = true;
    el.panel.hidden = false;
    el.room.classList.add('panel-open');
    const chat = tab === 'chat';
    el.tabPeople.setAttribute('aria-selected', String(!chat));
    el.tabChat.setAttribute('aria-selected', String(chat));
    el.tabPeople.tabIndex = chat ? -1 : 0;
    el.tabChat.tabIndex = chat ? 0 : -1;
    el.panePeople.hidden = chat;
    el.paneChat.hidden = !chat;
    el.panelHeading.textContent = chat ? 'Chat' : 'Participants';
    el.panel.setAttribute('role', mobileQuery.matches ? 'dialog' : 'complementary');
    if (mobileQuery.matches) el.panel.setAttribute('aria-modal', 'true'); else el.panel.removeAttribute('aria-modal');
    if (chat) {
      state.unread = 0;
      for (const t of el.toasts.querySelectorAll('.toast-chat')) t.remove();
      el.chatLog.scrollTop = el.chatLog.scrollHeight;
      requestAnimationFrame(() => el.chatInput.focus());
    } else {
      requestAnimationFrame(() => el.panelHeading.focus());
    }
    renderControls();
    requestAnimationFrame(layout);
  }
  function closePanel() {
    if (!state.panelOpen) return;
    state.panelOpen = false;
    el.panel.hidden = true;
    el.room.classList.remove('panel-open');
    renderControls();
    const back = state.panelTrigger;
    state.panelTrigger = null;
    if (back && document.contains(back) && !back.disabled) back.focus();
    requestAnimationFrame(layout);
  }
  function togglePanel(tab, trigger) {
    if (state.panelOpen && state.panelTab === tab) closePanel();
    else openPanel(tab, trigger);
  }

  // ── Popover menus ─────────────────────────────────────────────
  let openMenu = null;
  function showMenu(menu, trigger) {
    if (openMenu) hideMenu(false);
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    openMenu = { menu, trigger };
    const first = menu.querySelector('[role="menuitem"]');
    if (first) first.focus();
  }
  function hideMenu(restoreFocus = true) {
    if (!openMenu) return;
    const { menu, trigger } = openMenu;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    openMenu = null;
    if (restoreFocus) trigger.focus();
  }
  function menuKeys(ev) {
    if (!openMenu) return;
    const items = [...openMenu.menu.querySelectorAll('[role="menuitem"]')];
    const idx = items.indexOf(document.activeElement);
    const next = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (next) {
      ev.preventDefault();
      items[(idx + next + items.length) % items.length].focus();
    } else if (ev.key === 'Home') { ev.preventDefault(); items[0].focus(); }
    else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1].focus(); }
    else if (ev.key === 'Tab') hideMenu(false);
  }

  // ── Room lifecycle ────────────────────────────────────────────
  function join() {
    if (state.phase !== 'lobby') return;
    if (!cfg.wsUrl) { el.joinError.textContent = 'This meeting has no connection address.'; el.joinError.hidden = false; return; }
    state.phase = 'joining';
    ensureAudioCtx(); // inside the click gesture so remote audio and meters can start
    el.joinBtn.disabled = true;
    el.joinBtn.textContent = 'Joining…';
    el.joinError.hidden = true;
    connect();
  }

  let timerId = null;
  function enterRoom() {
    state.phase = 'room';
    state.joinedAt = Date.now();
    detachMeter(lobbyMeter.p);
    el.previewVideo.srcObject = null;
    el.lobby.hidden = true;
    el.room.hidden = false;
    document.body.classList.add('in-room');
    const self = parts.get('self');
    attachMeter(self, state.micTrack);
    timerId = setInterval(() => { el.elapsed.textContent = fmtElapsed(Date.now() - state.joinedAt); }, 1000);
    setQuality('good');
    refreshAll();
    if (!state.micTrack && !state.camTrack) toast("You're in the meeting without a camera or microphone. Others will see your initials.", 'info', { timeout: 6000 });
    else if (!state.camTrack && state.camErr) toast("Joined without video — your camera isn't available.", 'info');
    else if (!state.micTrack && state.micErr) toast("Joined without audio — your microphone isn't available.", 'info');
    el.btnMic.focus({ preventScroll: true });
  }

  function stopAllMedia() {
    for (const t of [state.micTrack, state.camTrack, state.screenTrack]) if (t) t.stop();
    state.micTrack = state.camTrack = state.screenTrack = null;
    for (const k of [...parts.keys()]) removeParticipant(k, { quiet: true });
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  }

  const END_COPY = {
    left: ['You left the meeting', 'You can rejoin while the meeting is still running.'],
    ended: ['Meeting ended', 'The host ended this meeting for everyone.'],
    endedByMe: ['Meeting ended', 'You ended the meeting for everyone.'],
    closed: ['This meeting has ended', 'It is no longer open to join.'],
    cancelled: ['This meeting was cancelled', 'Check your meetings list for the new time.'],
    forbidden: ["You're not invited to this meeting", 'Ask the organiser to add you, then try again.'],
    missing: ["This meeting doesn't exist", 'The link may be wrong or the meeting was removed.'],
    auth: ['Your session expired', 'Sign in again to rejoin the meeting.'],
    lost: ['Connection lost', "We couldn't reconnect to the meeting. Check your internet connection and rejoin."],
  };

  let countdownId = null;
  function endMeeting(reason, by) {
    if (state.phase === 'ended') return;
    const wasInRoom = state.phase === 'room';
    state.phase = 'ended';
    clearTimeout(state.reconnectTimer);
    clearInterval(timerId);
    hideMenu(false);
    const ws = state.ws;
    state.wsGen += 1; // ignore any further events from this socket
    if (ws && ws.readyState <= WebSocket.OPEN) { try { ws.close(1000, 'bye'); } catch (_) { /* ignore */ } }
    stopAllMedia();
    el.toasts.replaceChildren();
    const [title, text] = END_COPY[reason] || END_COPY.left;
    el.endTitle.textContent = title;
    el.endText.textContent = reason === 'ended' && by ? `${by} ended the meeting for everyone.` : text;
    el.endRejoin.hidden = !(reason === 'left' || reason === 'lost');
    el.end.dataset.reason = reason;
    el.lobby.hidden = true;
    el.room.hidden = true;
    el.end.hidden = false;
    document.body.classList.remove('in-room');
    if (wasInRoom && state.joinedAt) {
      el.endText.textContent += ` You were in the call for ${fmtElapsed(Date.now() - state.joinedAt)}.`;
    }
    if (reason === 'ended' || reason === 'endedByMe') {
      let left = 10;
      el.endCountdown.hidden = false;
      const tick = () => {
        el.endCountdown.textContent = `Returning to meetings in ${left}s`;
        if (left-- <= 0) { clearInterval(countdownId); window.location.assign(cfg.leaveUrl); }
      };
      tick();
      countdownId = setInterval(tick, 1000);
    }
    requestAnimationFrame(() => el.endTitle.focus());
  }

  function leave() { endMeeting('left'); }
  function endForAll() {
    state.endRequested = true;
    send({ type: 'end' });
    // Give the frame a moment to flush before the socket closes.
    setTimeout(() => endMeeting('endedByMe'), 150);
  }

  // ── Events ────────────────────────────────────────────────────
  el.lobbyMic.addEventListener('click', () => setMic(!(state.audio && state.micTrack)));
  el.lobbyCam.addEventListener('click', () => setCam(!(state.video && state.camTrack)));
  el.selVideo.addEventListener('change', () => switchDevice('videoinput', el.selVideo.value));
  el.selAudio.addEventListener('change', () => switchDevice('audioinput', el.selAudio.value));
  el.selOut.addEventListener('change', () => switchDevice('audiooutput', el.selOut.value));
  el.joinBtn.addEventListener('click', join);

  el.btnMic.addEventListener('click', () => setMic(!(state.audio && state.micTrack)));
  el.btnCam.addEventListener('click', () => setCam(!(state.video && state.camTrack)));
  el.btnShare.addEventListener('click', toggleShare);
  el.btnHand.addEventListener('click', toggleHand);
  el.btnPeople.addEventListener('click', () => togglePanel('participants', el.btnPeople));
  el.btnChat.addEventListener('click', () => togglePanel('chat', el.btnChat));
  el.panelClose.addEventListener('click', closePanel);
  el.tabPeople.addEventListener('click', () => openPanel('participants'));
  el.tabChat.addEventListener('click', () => openPanel('chat'));
  for (const tab of [el.tabPeople, el.tabChat]) {
    tab.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        const other = tab === el.tabPeople ? el.tabChat : el.tabPeople;
        openPanel(other === el.tabChat ? 'chat' : 'participants');
        other.focus();
      }
    });
  }
  el.muteAll.addEventListener('click', () => {
    if (send({ type: 'mute_all' })) toast('Asked everyone to mute.', 'success');
  });

  for (const emoji of EMOJIS) {
    el.reactMenu.append(h('button', {
      type: 'button', role: 'menuitem', class: 'react-item', 'aria-label': `React ${emoji}`, text: emoji,
      onclick: () => { sendReaction(emoji); hideMenu(); },
    }));
  }
  el.btnReact.addEventListener('click', () => {
    if (openMenu && openMenu.menu === el.reactMenu) hideMenu(); else showMenu(el.reactMenu, el.btnReact);
  });
  el.btnLeave.addEventListener('click', () => {
    if (!cfg.isHost || !el.leaveMenu) return leave();
    if (openMenu && openMenu.menu === el.leaveMenu) hideMenu(); else showMenu(el.leaveMenu, el.btnLeave);
  });
  if (el.menuLeave) el.menuLeave.addEventListener('click', () => { hideMenu(false); leave(); });
  if (el.menuEnd) el.menuEnd.addEventListener('click', () => { hideMenu(false); endForAll(); });
  for (const menu of [el.reactMenu, el.leaveMenu]) if (menu) menu.addEventListener('keydown', menuKeys);

  document.addEventListener('pointerdown', (ev) => {
    if (openMenu && !openMenu.menu.contains(ev.target) && !openMenu.trigger.contains(ev.target)) hideMenu(false);
  });

  el.chatForm.addEventListener('submit', (ev) => { ev.preventDefault(); sendChat(); });
  el.chatInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sendChat(); }
  });
  el.chatInput.addEventListener('input', () => { el.chatSend.disabled = !el.chatInput.value.trim(); autoGrow(); });

  el.endRejoin.addEventListener('click', () => window.location.reload());

  document.addEventListener('keydown', (ev) => {
    const mod = IS_MAC ? ev.metaKey : ev.ctrlKey;
    if (mod && !ev.shiftKey && !ev.altKey && (state.phase === 'room' || state.phase === 'lobby')) {
      const k = ev.key.toLowerCase();
      if (k === 'd') { ev.preventDefault(); setMic(!(state.audio && state.micTrack)); return; }
      if (k === 'e') { ev.preventDefault(); setCam(!(state.video && state.camTrack)); return; }
    }
    if (ev.key === 'Escape') {
      if (openMenu) { ev.preventDefault(); hideMenu(); return; }
      if (state.panelOpen) { ev.preventDefault(); closePanel(); return; }
    }
    // Focus trap for the full-screen sheet on phones.
    if (ev.key === 'Tab' && state.panelOpen && mobileQuery.matches) {
      const focusables = [...el.panel.querySelectorAll('button:not([disabled]), textarea, [tabindex="0"], [tabindex="-1"]#panel-heading')]
        .filter((n) => n.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    }
  });

  const ro = new ResizeObserver(() => layout());
  ro.observe(el.stage);
  mobileQuery.addEventListener('change', () => { renderControls(); layout(); });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => refreshDevices());
  }
  window.addEventListener('pagehide', () => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) { try { state.ws.close(1000, 'pagehide'); } catch (_) { /* ignore */ } }
  });

  // ── Boot ──────────────────────────────────────────────────────
  if (cfg.status === 'ENDED') { endMeeting('closed'); return; }
  if (cfg.status === 'CANCELLED') { endMeeting('cancelled'); return; }
  createParticipant('self', { name: cfg.selfName, initials: cfg.selfInitials, role: cfg.selfRole, is_host: cfg.isHost }, true);
  renderLobby();
  renderControls();
  initMedia().catch((err) => {
    logErr(err);
    el.joinBtn.disabled = false;
    el.joinBtn.textContent = 'Join meeting';
    renderLobby();
  });

  // Exposed for automated checks only; read-only snapshot.
  window.__meeting = {
    snapshot: () => ({
      phase: state.phase, selfId: state.selfId, audio: state.audio, video: state.video, screen: state.screen, hand: state.hand,
      unread: state.unread, quality: state.quality,
      peers: [...parts.values()].filter((p) => !p.isSelf).map((p) => ({
        id: p.key, name: p.info.name, audio: p.info.audio, video: p.info.video, screen: p.info.screen, hand: p.info.hand,
        pc: p.pc ? p.pc.connectionState : null,
        videoLive: !!(p.videoTrack && p.videoTrack.readyState === 'live' && !p.videoTrack.muted),
        videoSize: p.tile.video.videoWidth ? `${p.tile.video.videoWidth}x${p.tile.video.videoHeight}` : '',
        hasAudio: !!p.audioTrack,
      })),
    }),
  };
})();
