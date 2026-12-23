/* =========================================================================
 * Dota 2 Lobby — Live Match Sessions (session.js)
 * Real-time host-authoritative star-topology sync over PeerJS WebRTC.
 * Exposes window.LIVE_SESSION for integration with app.js and draft-modes.js.
 * ========================================================================= */
(() => {
  'use strict';

  const MATCH_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const ADMIN_TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const PEER_PREFIX = 'd2ko-v1-';
  const PUBLIC_CLIENT_ROLES = ['radiant', 'dire', 'spectator'];
  const VALID_CLIENT_ROLES = ['radiant', 'dire', 'spectator', 'admin'];
  const VALID_HOST_ROLES = ['host', 'host_radiant', 'host_dire'];
  const JOIN_TIMEOUT_MS = 22000;
  const PEER_OPTIONS = {
    debug: 0,
    pingInterval: 5000,
    config: {
      iceCandidatePoolSize: 10,
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
    },
  };
  const HOST_DEFAULT_JOIN_NOTE =
    "In Captain's Mode & Reverse CM, captains can only lock heroes on their own turn. In Auction Mode, captains can only bid for their own team.";

  const ROLE_LABELS = {
    host: 'Host / Admin',
    host_radiant: 'Host + Radiant',
    host_dire: 'Host + Dire',
    admin: 'Co-Admin',
    radiant: 'Radiant Captain',
    dire: 'Dire Captain',
    spectator: 'Spectator',
  };

  const ROLE_SHORT = {
    host: 'Host',
    host_radiant: 'Host • Rad',
    host_dire: 'Host • Dire',
    admin: 'Admin',
    radiant: 'Radiant',
    dire: 'Dire',
    spectator: 'Spectator',
  };

  // -------------------------------------------------------------------------
  // Pure Helpers
  // -------------------------------------------------------------------------

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function deepClone(obj) {
    if (obj === undefined || obj === null) return obj;
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeMatchId(raw) {
    return String(raw ?? '')
      .toUpperCase()
      .replace(/\s+/g, '-')
      .replace(/[^A-Z0-9-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20);
  }

  function generateMatchId() {
    let suffix = '';
    const cryptoObj = typeof window !== 'undefined' ? window.crypto : null;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const buf = new Uint8Array(4);
      cryptoObj.getRandomValues(buf);
      for (let i = 0; i < 4; i++) {
        suffix += MATCH_ID_ALPHABET[buf[i] % MATCH_ID_ALPHABET.length];
      }
    } else {
      for (let i = 0; i < 4; i++) {
        suffix += MATCH_ID_ALPHABET[Math.floor(Math.random() * MATCH_ID_ALPHABET.length)];
      }
    }
    return `DOTA-${suffix}`;
  }

  function generateAdminToken() {
    let token = '';
    const len = 14;
    const cryptoObj = typeof window !== 'undefined' ? window.crypto : null;
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      const buf = new Uint8Array(len);
      cryptoObj.getRandomValues(buf);
      for (let i = 0; i < len; i++) {
        token += ADMIN_TOKEN_ALPHABET[buf[i] % ADMIN_TOKEN_ALPHABET.length];
      }
    } else {
      for (let i = 0; i < len; i++) {
        token += ADMIN_TOKEN_ALPHABET[Math.floor(Math.random() * ADMIN_TOKEN_ALPHABET.length)];
      }
    }
    return token;
  }

  function matchIdToPeerId(matchId) {
    const clean = normalizeMatchId(matchId).toLowerCase().replace(/[^a-z0-9-]/g, '');
    return clean ? `${PEER_PREFIX}${clean}` : '';
  }

  function buildInviteUrl(matchId, role) {
    const normId = normalizeMatchId(matchId);
    const safeRole = VALID_CLIENT_ROLES.includes(role) ? role : 'spectator';
    const loc = window.location;
    const base =
      loc && loc.origin && loc.origin !== 'null'
        ? `${loc.origin}${loc.pathname}`
        : String(loc?.href || '').split('?')[0].split('#')[0];
    let url = `${base}?match=${encodeURIComponent(normId)}&role=${encodeURIComponent(safeRole)}`;
    if (safeRole === 'admin' && state.adminToken) {
      url += `&key=${encodeURIComponent(state.adminToken)}`;
    }
    return url;
  }

  function normalizePublicClientRole(role) {
    return PUBLIC_CLIENT_ROLES.includes(role) ? role : 'spectator';
  }

  function normalizeClientRole(role) {
    return VALID_CLIENT_ROLES.includes(role) ? role : 'spectator';
  }

  function normalizeHostRole(role) {
    return VALID_HOST_ROLES.includes(role) ? role : 'host';
  }

  function roleLabel(role) {
    return ROLE_LABELS[role] || 'Spectator';
  }

  function roleShort(role) {
    return ROLE_SHORT[role] || 'Spec';
  }

  function roleCanControlAdmin(role) {
    return role === 'host' || role === 'host_radiant' || role === 'host_dire' || role === 'admin';
  }

  function roleCanToggleTimer(role) {
    return role !== 'spectator';
  }

  function roleCaptainTeam(role) {
    if (role === 'radiant' || role === 'host_radiant') return 'radiant';
    if (role === 'dire' || role === 'host_dire') return 'dire';
    return null;
  }

  function roleCanActForTeam(role, team) {
    if (role === 'host' || role === 'admin') return true;
    const cap = roleCaptainTeam(role);
    if (cap) return cap === team;
    return false;
  }

  function roleBadgeClass(role) {
    if (role === 'radiant' || role === 'host_radiant') return 'role-radiant';
    if (role === 'dire' || role === 'host_dire') return 'role-dire';
    if (role === 'spectator') return 'role-spectator';
    return 'role-admin';
  }

  function humanPeerError(err, isHostMode, matchId) {
    const type = err && typeof err === 'object' ? err.type || '' : '';
    if (type === 'unavailable-id') {
      return `Match ID "${matchId}" is already in use. Click "New ID" and try again.`;
    }
    if (type === 'peer-unavailable') {
      return `Match "${matchId}" not found. Make sure the host has started the Live Session and the Match ID is exact.`;
    }
    if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
      return isHostMode
        ? 'Could not reach PeerJS signaling server. Check your internet connection and try again.'
        : 'Connection to the live match server failed. Check your connection and try again.';
    }
    if (type === 'browser-incompatible' || type === 'webrtc') {
      return 'WebRTC is not supported in this browser.';
    }
    if (type === 'ssl-unavailable') {
      return 'Secure connection (HTTPS) is required for live sessions.';
    }
    return err && err.message ? err.message : 'Unable to connect to live session.';
  }

  // -------------------------------------------------------------------------
  // Session State
  // -------------------------------------------------------------------------

  const state = {
    initialized: false,
    active: false,
    isHost: false,
    connecting: false,
    matchId: '',
    role: 'host',
    adminToken: '',
    pendingAdminKey: '',
    pendingAdminMatchId: '',
    peer: null,
    hostConn: null, // client -> host DataConnection
    connections: new Map(), // host: Map<DataConnection, { peerId, role, joinedAt }>
    participants: [], // synced list: [{ peerId, role, isHost, joinedAt }]
    applyingRemote: false,
    activeTab: 'host', // 'host' | 'join'
    joinTimeoutId: null,
  };

  let callbacks = {
    getActiveSeries: () => null,
    onRemoteState: () => {},
    onRemoteTimer: () => {},
    getTimerSnap: () => null,
    applyRemoteHeroClick: () => false,
    applyRemoteAuctionNominate: () => false,
    applyRemoteAuctionRandom: () => false,
    applyRemoteAuctionBid: () => false,
    applyRemoteAuctionAction: () => false,
    applyRemoteCMAction: () => false,
    applyRemoteSeriesAction: () => false,
    showToast: () => {},
    copyText: null,
    onSessionChange: () => {},
  };

  let el = {};

  function cacheDom() {
    const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    el = {
      liveSessionBtn: $('liveSessionBtn'),
      sessionBtnDot: $('sessionBtnDot'),
      liveSessionBtnLabel: $('liveSessionBtnLabel'),

      sessionBanner: $('sessionBanner'),
      sessionMatchIdDisplay: $('sessionMatchIdDisplay'),
      sessionRoleBadge: $('sessionRoleBadge'),
      sessionConnText: $('sessionConnText'),
      sessionPeers: $('sessionPeers'),
      sessionManageBtn: $('sessionManageBtn'),
      sessionLeaveBtn: $('sessionLeaveBtn'),

      sessionModal: $('sessionModal'),
      sessionModalClose: $('sessionModalClose'),
      sessionSetupView: $('sessionSetupView'),
      sessionModeTabs: $('sessionModeTabs'),
      sessionHostPane: $('sessionHostPane'),
      sessionJoinPane: $('sessionJoinPane'),

      hostMatchIdInput: $('hostMatchIdInput'),
      regenMatchIdBtn: $('regenMatchIdBtn'),
      hostSeatSelect: $('hostSeatSelect'),
      sessionCancelHostBtn: $('sessionCancelHostBtn'),
      startHostSessionBtn: $('startHostSessionBtn'),

      joinMatchIdInput: $('joinMatchIdInput'),
      joinRoleSelect: $('joinRoleSelect'),
      joinAdminInviteBadge: $('joinAdminInviteBadge'),
      joinStatusNote: $('joinStatusNote'),
      sessionCancelJoinBtn: $('sessionCancelJoinBtn'),
      connectSessionBtn: $('connectSessionBtn'),

      sessionActiveView: $('sessionActiveView'),
      activeModalMatchId: $('activeModalMatchId'),
      activeModalRole: $('activeModalRole'),
      adminInviteRow: $('adminInviteRow'),
      modalPeerList: $('modalPeerList'),
      modalLeaveSessionBtn: $('modalLeaveSessionBtn'),
      modalDoneSessionBtn: $('modalDoneSessionBtn'),
    };
  }

  function toast(msg, type = 'info') {
    if (typeof callbacks.showToast === 'function') {
      callbacks.showToast(msg, type);
    }
  }

  function copyLink(text, label) {
    if (typeof callbacks.copyText === 'function') {
      callbacks.copyText(text, label);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        () => toast(label, 'success'),
        () => toast('Copy failed — please copy manually.', 'error')
      );
      return;
    }
    toast('Copy unavailable in this browser context.', 'error');
  }

  function getTeamName(team) {
    const series = callbacks.getActiveSeries();
    if (series) {
      return team === 'dire' ? series.teamB || 'Dire' : series.teamA || 'Radiant';
    }
    return team === 'dire' ? 'Dire' : 'Radiant';
  }

  // -------------------------------------------------------------------------
  // Public Permission & Role Queries
  // -------------------------------------------------------------------------

  function isActive() {
    return state.active;
  }

  function isHost() {
    return state.active && state.isHost;
  }

  function isClient() {
    return state.active && !state.isHost;
  }

  function isSpectator() {
    return state.active && state.role === 'spectator';
  }

  function getRole() {
    return state.active ? state.role : null;
  }

  function getMatchId() {
    return state.active ? state.matchId : '';
  }

  function getCaptainTeam() {
    return state.active ? roleCaptainTeam(state.role) : null;
  }

  function canActForTeam(team) {
    if (!state.active) return true;
    return roleCanActForTeam(state.role, team);
  }

  function canControlAdmin() {
    if (!state.active) return true;
    return roleCanControlAdmin(state.role);
  }

  function notifyAdminOnly(actionLabel = 'That control') {
    if (isSpectator()) {
      toast('Spectator mode — read-only live view', 'error');
    } else {
      toast(`${actionLabel} is restricted to Host / Admin.`, 'error');
    }
  }

  // -------------------------------------------------------------------------
  // Participant Presence Helpers
  // -------------------------------------------------------------------------

  function buildParticipants() {
    if (!state.isHost) return [...state.participants];
    const list = [
      {
        peerId: state.peer && state.peer.id ? state.peer.id : 'host',
        role: state.role,
        isHost: true,
        joinedAt: 0,
      },
    ];
    for (const meta of state.connections.values()) {
      list.push({
        peerId: meta.peerId,
        role: meta.role,
        isHost: false,
        joinedAt: meta.joinedAt,
      });
    }
    return list;
  }

  function summarizePresence(participants) {
    const hasRadiant = participants.some((p) => p.role === 'radiant' || p.role === 'host_radiant');
    const hasDire = participants.some((p) => p.role === 'dire' || p.role === 'host_dire');
    const adminCount = participants.filter((p) => p.role === 'admin').length;
    const specCount = participants.filter((p) => p.role === 'spectator').length;
    return { hasRadiant, hasDire, adminCount, specCount, total: participants.length };
  }

  // -------------------------------------------------------------------------
  // Networking: Host Star Topology
  // -------------------------------------------------------------------------

  function safeSend(conn, payload) {
    if (!conn || !payload) return;
    try {
      if (conn.open === false) return;
      conn.send(payload);
    } catch (err) {
      console.warn('LIVE_SESSION send failed:', err);
    }
  }

  function broadcast(payload, excludeConn = null) {
    if (!state.isHost) return;
    for (const conn of state.connections.keys()) {
      if (conn === excludeConn) continue;
      safeSend(conn, payload);
    }
  }

  function buildStateSyncPayload(type = 'STATE_SYNC') {
    const series = callbacks.getActiveSeries();
    return {
      type,
      matchId: state.matchId,
      series: series ? deepClone(series) : null,
      participants: buildParticipants(),
      timerSnap: typeof callbacks.getTimerSnap === 'function' ? callbacks.getTimerSnap() : null,
      sentAt: Date.now(),
    };
  }

  function broadcastState() {
    if (!state.active || !state.isHost) return;
    state.participants = buildParticipants();
    broadcast(buildStateSyncPayload('STATE_SYNC'));
    renderSessionUI();
  }

  function broadcastParticipants() {
    if (!state.active || !state.isHost) return;
    state.participants = buildParticipants();
    broadcast({
      type: 'PARTICIPANTS',
      matchId: state.matchId,
      participants: state.participants,
      sentAt: Date.now(),
    });
    renderSessionUI();
  }

  function broadcastTimer() {
    if (!state.active || !state.isHost || state.applyingRemote) return;
    const timerSnap = typeof callbacks.getTimerSnap === 'function' ? callbacks.getTimerSnap() : null;
    if (!timerSnap) return;
    broadcast({
      type: 'TIMER_SYNC',
      matchId: state.matchId,
      timerSnap,
      sentAt: Date.now(),
    });
  }

  function notifyStateChanged() {
    if (!state.active || !state.isHost || state.applyingRemote) return;
    broadcastState();
  }

  function rejectIntent(conn, reason) {
    safeSend(conn, { type: 'ACTION_REJECTED', reason });
  }

  function handleHostIncomingMessage(conn, msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    let meta = state.connections.get(conn);
    if (!meta) {
      meta = {
        peerId: conn.peer || `peer_${Date.now()}`,
        role: 'spectator',
        joinedAt: Date.now(),
      };
      state.connections.set(conn, meta);
    }

    switch (msg.type) {
      case 'HELLO': {
        let nextRole;
        let roleAssignedPayload = null;
        if (msg.role === 'admin') {
          if (
            typeof msg.adminKey === 'string' &&
            msg.adminKey &&
            state.adminToken &&
            msg.adminKey === state.adminToken
          ) {
            nextRole = 'admin';
            roleAssignedPayload = {
              type: 'ROLE_ASSIGNED',
              role: 'admin',
            };
          } else {
            nextRole = 'spectator';
            roleAssignedPayload = {
              type: 'ROLE_ASSIGNED',
              role: 'spectator',
              reason: 'Invalid or missing Co-Admin invite key — joined as Spectator.',
            };
          }
        } else {
          nextRole = normalizePublicClientRole(msg.role);
        }
        const changed = meta.role !== nextRole;
        meta.role = nextRole;
        state.participants = buildParticipants();
        safeSend(conn, buildStateSyncPayload('WELCOME'));
        if (roleAssignedPayload) {
          safeSend(conn, roleAssignedPayload);
        }
        if (changed) {
          broadcastParticipants();
          toast(`${roleLabel(nextRole)} joined match ${state.matchId}`, 'success');
        } else {
          broadcastParticipants();
        }
        return;
      }

      case 'REQUEST_SYNC': {
        safeSend(conn, buildStateSyncPayload('STATE_SYNC'));
        return;
      }

      case 'HERO_CLICK': {
        const senderRole = meta.role;
        if (senderRole === 'spectator') {
          rejectIntent(conn, 'Spectator mode — read-only live view');
          return;
        }
        const ok = callbacks.applyRemoteHeroClick({
          heroId: Number(msg.heroId),
          shiftKey: Boolean(msg.shiftKey),
          role: senderRole,
          generalBrush: msg.generalBrush,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) broadcastState();
        return;
      }

      case 'AUCTION_NOMINATE': {
        const senderRole = meta.role;
        if (senderRole === 'spectator') {
          rejectIntent(conn, 'Spectator mode — read-only live view');
          return;
        }
        const ok = callbacks.applyRemoteAuctionNominate({
          heroId: Number(msg.heroId),
          role: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) broadcastState();
        return;
      }

      case 'AUCTION_RANDOM': {
        const senderRole = meta.role;
        if (senderRole === 'spectator') {
          rejectIntent(conn, 'Spectator mode — read-only live view');
          return;
        }
        const ok = callbacks.applyRemoteAuctionRandom({
          role: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) broadcastState();
        return;
      }

      case 'AUCTION_BID': {
        const senderRole = meta.role;
        const team = msg.team === 'dire' ? 'dire' : 'radiant';
        if (senderRole === 'spectator') {
          rejectIntent(conn, 'Spectator mode — read-only live view');
          return;
        }
        if (!roleCanActForTeam(senderRole, team)) {
          const cap = roleCaptainTeam(senderRole);
          rejectIntent(conn, `You can only bid for ${getTeamName(cap || 'radiant')}!`);
          return;
        }
        const amount = Math.max(0, Math.floor(Number(msg.amount) || 0));
        const ok = callbacks.applyRemoteAuctionBid({
          team,
          amount,
          role: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) broadcastState();
        return;
      }

      case 'AUCTION_ACTION': {
        const senderRole = meta.role;
        const isTimerToggle = msg.action === 'timer_toggle';
        if (isTimerToggle ? !roleCanToggleTimer(senderRole) : !roleCanControlAdmin(senderRole)) {
          rejectIntent(
            conn,
            isTimerToggle
              ? 'Spectators cannot pause or resume the timer.'
              : 'Only Host / Admin can control auction resolution.'
          );
          return;
        }
        const ok = callbacks.applyRemoteAuctionAction({
          action: msg.action,
          heroId: msg.heroId !== undefined ? Number(msg.heroId) : undefined,
          payload: msg.payload,
          role: senderRole,
          byRole: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) {
          if (msg.action === 'timer_toggle' || msg.action === 'timer_reset') {
            broadcastTimer();
          } else {
            broadcastState();
          }
        }
        return;
      }

      case 'CM_ACTION': {
        const senderRole = meta.role;
        const isTimerToggle = msg.action === 'timer_toggle';
        if (isTimerToggle ? !roleCanToggleTimer(senderRole) : !roleCanControlAdmin(senderRole)) {
          rejectIntent(
            conn,
            isTimerToggle
              ? 'Spectators cannot pause or resume the timer.'
              : "Only Host / Admin can use Captain's Mode controls."
          );
          return;
        }
        const ok = callbacks.applyRemoteCMAction({
          action: msg.action,
          payload: msg.payload,
          role: senderRole,
          byRole: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) {
          if (msg.action === 'timer_toggle' || msg.action === 'timer_reset') {
            broadcastTimer();
          } else {
            broadcastState();
          }
        }
        return;
      }

      case 'SERIES_ACTION': {
        const senderRole = meta.role;
        if (!roleCanControlAdmin(senderRole)) {
          rejectIntent(conn, 'Only Host / Admin can change series settings.');
          return;
        }
        const ok = callbacks.applyRemoteSeriesAction({
          action: msg.action,
          payload: msg.payload,
          role: senderRole,
          reject: (reason) => rejectIntent(conn, reason),
        });
        if (ok) broadcastState();
        return;
      }

      default:
        return;
    }
  }

  function registerHostConnection(conn) {
    if (state.connections.has(conn)) return;
    state.connections.set(conn, {
      peerId: conn.peer || `peer_${Math.random().toString(36).slice(2, 8)}`,
      role: 'spectator',
      joinedAt: Date.now(),
    });

    const onOpen = () => {
      state.participants = buildParticipants();
      safeSend(conn, buildStateSyncPayload('WELCOME'));
      broadcastParticipants();
    };

    if (conn.open) {
      onOpen();
    } else if (typeof conn.on === 'function') {
      conn.on('open', onOpen);
    }

    if (typeof conn.on === 'function') {
      conn.on('data', (msg) => handleHostIncomingMessage(conn, msg));
      conn.on('close', () => {
        const removed = state.connections.get(conn);
        state.connections.delete(conn);
        state.participants = buildParticipants();
        broadcastParticipants();
        if (removed && state.active) {
          toast(`${roleLabel(removed.role)} left the session`);
        }
      });
      conn.on('error', () => {
        state.connections.delete(conn);
        state.participants = buildParticipants();
        broadcastParticipants();
      });
    }
  }

  // -------------------------------------------------------------------------
  // Networking: Client Handling
  // -------------------------------------------------------------------------

  function sendIntent(msg) {
    if (!state.active || state.isHost) return false;
    if (!state.hostConn) {
      toast('Not connected to host.', 'error');
      return false;
    }
    const payload = { ...msg, role: state.role };
    safeSend(state.hostConn, payload);
    return true;
  }

  function handleClientIncomingMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    if (msg.type === 'WELCOME' || msg.type === 'STATE_SYNC') {
      if (Array.isArray(msg.participants)) {
        state.participants = msg.participants;
      }
      if (msg.matchId) {
        state.matchId = normalizeMatchId(msg.matchId) || state.matchId;
      }
      if (msg.series) {
        state.applyingRemote = true;
        try {
          callbacks.onRemoteState(msg.series, msg.timerSnap || null);
        } finally {
          state.applyingRemote = false;
        }
      }
      renderSessionUI();
      return;
    }

    if (msg.type === 'PARTICIPANTS') {
      if (Array.isArray(msg.participants)) {
        state.participants = msg.participants;
        renderSessionUI();
      }
      return;
    }

    if (msg.type === 'TIMER_SYNC') {
      if (msg.timerSnap && typeof callbacks.onRemoteTimer === 'function') {
        callbacks.onRemoteTimer(msg.timerSnap);
      }
      return;
    }

    if (msg.type === 'ROLE_ASSIGNED') {
      const assigned = normalizeClientRole(msg.role);
      state.role = assigned;
      renderSessionUI();
      if (typeof callbacks.onSessionChange === 'function') callbacks.onSessionChange();
      if (msg.reason) {
        toast(msg.reason, 'error');
      } else if (assigned === 'admin') {
        toast(`Co-Admin access verified for Match ${state.matchId}!`, 'success');
      }
      return;
    }

    if (msg.type === 'ACTION_REJECTED') {
      toast(msg.reason || 'Action not allowed for your role.', 'error');
      return;
    }

    if (msg.type === 'HOST_CLOSING') {
      toast('Host ended the live session.');
      leaveSession({ silent: true, broadcastClosing: false });
    }
  }

  // -------------------------------------------------------------------------
  // Lifecycle: Host / Join / Leave
  // -------------------------------------------------------------------------

  function clearJoinTimeout() {
    if (state.joinTimeoutId !== null) {
      clearTimeout(state.joinTimeoutId);
      state.joinTimeoutId = null;
    }
  }

  function setBusyButtons(busy, mode) {
    if (el.startHostSessionBtn) {
      el.startHostSessionBtn.disabled = busy && mode === 'host';
      el.startHostSessionBtn.textContent =
        busy && mode === 'host' ? 'Starting…' : 'Start Live Session';
    }
    if (el.connectSessionBtn) {
      el.connectSessionBtn.disabled = busy && mode === 'join';
      el.connectSessionBtn.textContent =
        busy && mode === 'join' ? 'Connecting…' : 'Join Session';
    }
  }

  function setJoinStatus(message, isError = false) {
    if (!el.joinStatusNote) return;
    el.joinStatusNote.textContent = message;
    el.joinStatusNote.classList.toggle('is-error', Boolean(isError));
  }

  function destroyPeerQuietly(peer) {
    if (!peer) return;
    try {
      if (typeof peer.destroy === 'function') peer.destroy();
    } catch (_) {
      // ignore teardown errors
    }
  }

  function startHostSession(rawMatchId, hostSeat) {
    if (typeof window.Peer !== 'function') {
      toast('PeerJS failed to load. Refresh the page and check your connection.', 'error');
      return false;
    }
    const matchId = normalizeMatchId(rawMatchId || generateMatchId());
    if (!matchId || matchId.length < 3) {
      toast('Enter a Match ID of at least 3 characters.', 'error');
      return false;
    }

    if (state.active || state.peer) {
      leaveSession({ silent: true });
    }

    const peerId = matchIdToPeerId(matchId);
    const role = normalizeHostRole(hostSeat);
    state.connecting = true;
    state.matchId = matchId;
    state.role = role;
    state.isHost = true;
    state.adminToken = generateAdminToken();
    setBusyButtons(true, 'host');

    let peer;
    try {
      peer = new window.Peer(peerId, PEER_OPTIONS);
    } catch (err) {
      state.connecting = false;
      setBusyButtons(false, 'host');
      toast(humanPeerError(err, true, matchId), 'error');
      return false;
    }
    state.peer = peer;

    peer.on('open', () => {
      if (state.peer !== peer) return;
      state.connecting = false;
      state.active = true;
      state.isHost = true;
      state.participants = buildParticipants();
      setBusyButtons(false, 'host');
      renderSessionUI();
      if (typeof callbacks.onSessionChange === 'function') callbacks.onSessionChange();
      toast(`Live Session started! Match ID: ${matchId}`, 'success');
    });

    peer.on('connection', (conn) => {
      if (state.peer !== peer) return;
      registerHostConnection(conn);
    });

    peer.on('error', (err) => {
      if (state.peer !== peer) return;
      const msg = humanPeerError(err, true, matchId);
      toast(msg, 'error');
      if (!state.active) {
        state.connecting = false;
        state.peer = null;
        setBusyButtons(false, 'host');
        destroyPeerQuietly(peer);
      }
    });

    peer.on('disconnected', () => {
      if (state.peer === peer && state.active && !peer.destroyed) {
        if (typeof peer.reconnect === 'function') {
          try {
            peer.reconnect();
          } catch (_) {
            // ignore
          }
        }
      }
    });

    return true;
  }

  function setJoinAdminInviteUi(enabled) {
    if (el.joinAdminInviteBadge) {
      el.joinAdminInviteBadge.hidden = !enabled;
    }
    if (el.joinRoleSelect) {
      el.joinRoleSelect.disabled = enabled;
      const group = el.joinRoleSelect.closest('.field-group');
      if (group) group.hidden = enabled;
    }
  }

  function joinSession(rawMatchId, joinRole, opts = {}) {
    if (typeof window.Peer !== 'function') {
      const msg = 'PeerJS failed to load. Refresh the page and check your connection.';
      setJoinStatus(msg, true);
      toast(msg, 'error');
      return false;
    }
    const matchId = normalizeMatchId(rawMatchId);
    if (!matchId || matchId.length < 3) {
      const msg = 'Enter a valid Match ID (e.g. DOTA-7K4M).';
      setJoinStatus(msg, true);
      toast(msg, 'error');
      return false;
    }

    const optKey = opts && typeof opts.adminKey === 'string' ? opts.adminKey.trim() : '';
    const matchingPendingKey =
      state.pendingAdminKey && (!state.pendingAdminMatchId || state.pendingAdminMatchId === matchId)
        ? state.pendingAdminKey
        : '';
    const adminKey = optKey || matchingPendingKey;
    const role = adminKey ? 'admin' : normalizePublicClientRole(joinRole);

    if (state.active || state.peer) {
      leaveSession({ silent: true });
    }

    const hostPeerId = matchIdToPeerId(matchId);
    state.connecting = true;
    state.matchId = matchId;
    state.role = role;
    state.isHost = false;
    if (adminKey) {
      state.pendingAdminKey = adminKey;
      state.pendingAdminMatchId = matchId;
    }
    let joinPhase = 'signaling'; // 'signaling' | 'p2p'
    setBusyButtons(true, 'join');
    setJoinStatus(`Step 1/2: Connecting to signaling server for ${matchId}…`, false);

    let peer;
    try {
      peer = new window.Peer(PEER_OPTIONS);
    } catch (err) {
      state.connecting = false;
      setBusyButtons(false, 'join');
      const msg = humanPeerError(err, false, matchId);
      setJoinStatus(msg, true);
      toast(msg, 'error');
      return false;
    }
    state.peer = peer;

    clearJoinTimeout();
    state.joinTimeoutId = setTimeout(() => {
      if (state.peer === peer && !state.active) {
        const msg =
          joinPhase === 'signaling'
            ? `Timed out connecting to PeerJS signaling server. Check your internet/firewall or ad-blocker and try again.`
            : `Timed out establishing peer-to-peer connection to "${matchId}". Your network or your friend's NAT/firewall may block direct WebRTC (no TURN relay configured). Confirm the host tab is open, or try disabling VPN / switching networks.`;
        setJoinStatus(msg, true);
        toast(msg, 'error');
        state.connecting = false;
        state.peer = null;
        state.hostConn = null;
        setBusyButtons(false, 'join');
        destroyPeerQuietly(peer);
      }
    }, JOIN_TIMEOUT_MS);

    peer.on('open', () => {
      if (state.peer !== peer) return;
      joinPhase = 'p2p';
      setJoinStatus(`Step 2/2: Signaling OK — connecting peer-to-peer to ${matchId}…`, false);
      let conn;
      try {
        conn = peer.connect(hostPeerId, { reliable: true, serialization: 'json' });
      } catch (err) {
        clearJoinTimeout();
        state.connecting = false;
        state.peer = null;
        setBusyButtons(false, 'join');
        const msg = humanPeerError(err, false, matchId);
        setJoinStatus(msg, true);
        toast(msg, 'error');
        destroyPeerQuietly(peer);
        return;
      }
      state.hostConn = conn;

      const onConnOpen = () => {
        if (state.peer !== peer) return;
        clearJoinTimeout();
        state.connecting = false;
        state.active = true;
        state.pendingAdminKey = '';
        state.pendingAdminMatchId = '';
        setJoinAdminInviteUi(false);
        setBusyButtons(false, 'join');
        setJoinStatus(HOST_DEFAULT_JOIN_NOTE, false);
        if (adminKey) {
          safeSend(conn, { type: 'HELLO', role: 'admin', adminKey });
        } else {
          safeSend(conn, { type: 'HELLO', role });
        }
        renderSessionUI();
        if (typeof callbacks.onSessionChange === 'function') callbacks.onSessionChange();
        if (adminKey) {
          toast(`Connected to ${matchId} — verifying Co-Admin invite key…`);
        } else {
          toast(`Joined ${matchId} as ${roleLabel(role)}`, 'success');
        }
      };

      if (conn && conn.peerConnection && typeof conn.peerConnection.addEventListener === 'function') {
        conn.peerConnection.addEventListener('iceconnectionstatechange', () => {
          if (state.hostConn !== conn || state.active) return;
          const iceState = conn.peerConnection.iceConnectionState;
          if (iceState === 'failed') {
            clearJoinTimeout();
            const msg = `Blocked by NAT / firewall (WebRTC ICE failed connecting to "${matchId}"). Try disabling VPN or switching networks (mobile data ↔ Wi-Fi).`;
            setJoinStatus(msg, true);
            toast(msg, 'error');
            state.connecting = false;
            state.peer = null;
            state.hostConn = null;
            setBusyButtons(false, 'join');
            destroyPeerQuietly(peer);
          }
        });
      }

      if (conn.open) {
        onConnOpen();
      } else if (typeof conn.on === 'function') {
        conn.on('open', onConnOpen);
      }

      if (typeof conn.on === 'function') {
        conn.on('data', (msg) => handleClientIncomingMessage(msg));
        conn.on('close', () => {
          if (state.hostConn !== conn) return;
          if (state.active) {
            toast('Disconnected from live match host.');
            leaveSession({ silent: true, broadcastClosing: false });
          } else {
            clearJoinTimeout();
            state.connecting = false;
            setBusyButtons(false, 'join');
            setJoinStatus(`Connection closed before joining "${matchId}".`, true);
          }
        });
        conn.on('error', (err) => {
          if (state.hostConn !== conn) return;
          clearJoinTimeout();
          const msg = humanPeerError(err, false, matchId);
          setJoinStatus(msg, true);
          toast(msg, 'error');
          if (!state.active) {
            state.connecting = false;
            state.peer = null;
            state.hostConn = null;
            setBusyButtons(false, 'join');
            destroyPeerQuietly(peer);
          }
        });
      }
    });

    peer.on('error', (err) => {
      if (state.peer !== peer) return;
      clearJoinTimeout();
      const msg = humanPeerError(err, false, matchId);
      setJoinStatus(msg, true);
      toast(msg, 'error');
      if (!state.active) {
        state.connecting = false;
        state.peer = null;
        state.hostConn = null;
        setBusyButtons(false, 'join');
        destroyPeerQuietly(peer);
      }
    });

    return true;
  }

  function leaveSession({ silent = false, broadcastClosing = true } = {}) {
    clearJoinTimeout();
    if (state.isHost && broadcastClosing) {
      broadcast({ type: 'HOST_CLOSING', matchId: state.matchId });
    }
    for (const conn of state.connections.keys()) {
      try {
        if (typeof conn.close === 'function') conn.close();
      } catch (_) {
        // ignore
      }
    }
    state.connections.clear();

    if (state.hostConn) {
      try {
        if (typeof state.hostConn.close === 'function') state.hostConn.close();
      } catch (_) {
        // ignore
      }
      state.hostConn = null;
    }

    const oldPeer = state.peer;
    state.peer = null;
    destroyPeerQuietly(oldPeer);

    const wasActive = state.active;
    state.active = false;
    state.isHost = false;
    state.connecting = false;
    state.matchId = '';
    state.adminToken = '';
    state.pendingAdminKey = '';
    state.pendingAdminMatchId = '';
    state.participants = [];
    state.applyingRemote = false;

    setBusyButtons(false, 'host');
    setBusyButtons(false, 'join');
    setJoinAdminInviteUi(false);
    setJoinStatus(HOST_DEFAULT_JOIN_NOTE, false);
    renderSessionUI();

    if (typeof callbacks.onSessionChange === 'function') {
      callbacks.onSessionChange();
    }
    if (wasActive && !silent) {
      toast('Left live match session');
    }
  }

  // -------------------------------------------------------------------------
  // UI Rendering & Modal Controls
  // -------------------------------------------------------------------------

  function switchModalTab(tab) {
    state.activeTab = tab === 'join' ? 'join' : 'host';
    if (el.sessionModeTabs) {
      el.sessionModeTabs.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.stab === state.activeTab);
      });
    }
    if (el.sessionHostPane) el.sessionHostPane.hidden = state.activeTab !== 'host';
    if (el.sessionJoinPane) el.sessionJoinPane.hidden = state.activeTab !== 'join';
  }

  function openModal(preferredTab = null) {
    if (!el.sessionModal) return;
    if (!state.active) {
      if (el.hostMatchIdInput && !el.hostMatchIdInput.value.trim()) {
        el.hostMatchIdInput.value = generateMatchId();
      }
      if (preferredTab) switchModalTab(preferredTab);
      else switchModalTab(state.activeTab);
    }
    renderSessionUI();
    el.sessionModal.hidden = false;
  }

  function closeModal() {
    if (!el.sessionModal) return;
    el.sessionModal.hidden = true;
  }

  function renderPresencePills(participants) {
    const summary = summarizePresence(participants);
    const pills = [];
    pills.push(
      `<span class="session-peer-pill peer-radiant${summary.hasRadiant ? ' is-online' : ' is-waiting'}">${escapeHtml(
        getTeamName('radiant').slice(0, 10)
      )} ${summary.hasRadiant ? '✓' : '…'}</span>`
    );
    pills.push(
      `<span class="session-peer-pill peer-dire${summary.hasDire ? ' is-online' : ' is-waiting'}">${escapeHtml(
        getTeamName('dire').slice(0, 10)
      )} ${summary.hasDire ? '✓' : '…'}</span>`
    );
    if (summary.adminCount > 0) {
      pills.push(
        `<span class="session-peer-pill peer-admin is-online">${summary.adminCount} ${
          summary.adminCount === 1 ? 'Admin' : 'Admins'
        }</span>`
      );
    }
    if (summary.specCount > 0) {
      pills.push(
        `<span class="session-peer-pill peer-spectator is-online">${summary.specCount} ${
          summary.specCount === 1 ? 'Spec' : 'Specs'
        }</span>`
      );
    }
    return pills.join('');
  }

  function renderModalPeerList(participants) {
    if (!participants || participants.length === 0) {
      return `<div class="empty-state">No participants connected yet.</div>`;
    }
    const rows = participants
      .map((p) => {
        const tag = p.isHost ? ' (Host)' : '';
        const badgeCls = roleBadgeClass(p.role);
        return `
          <div class="session-peer-row">
            <span class="session-role-badge ${badgeCls}">${escapeHtml(roleLabel(p.role))}${escapeHtml(tag)}</span>
            <span class="session-peer-id">${escapeHtml(String(p.peerId || '').slice(-8) || 'peer')}</span>
          </div>
        `;
      })
      .join('');
    return `
      <div class="session-peer-list-title">Connected (${participants.length})</div>
      <div class="session-peer-rows">${rows}</div>
    `;
  }

  function renderSessionUI() {
    const active = state.active;
    const participants = active ? (state.isHost ? buildParticipants() : state.participants) : [];

    // Top bar button
    if (el.liveSessionBtn) {
      el.liveSessionBtn.classList.toggle('is-live', active);
    }
    if (el.sessionBtnDot) {
      el.sessionBtnDot.classList.toggle('is-live', active);
    }
    if (el.liveSessionBtnLabel) {
      el.liveSessionBtnLabel.textContent = active ? `LIVE • ${state.matchId}` : 'Live Session';
    }

    // Banner
    if (el.sessionBanner) {
      el.sessionBanner.hidden = !active;
    }
    if (active) {
      if (el.sessionMatchIdDisplay) el.sessionMatchIdDisplay.textContent = state.matchId;
      if (el.sessionRoleBadge) {
        el.sessionRoleBadge.textContent = roleShort(state.role);
        el.sessionRoleBadge.className = `session-role-badge ${roleBadgeClass(state.role)}`;
      }
      if (el.sessionConnText) {
        const summary = summarizePresence(participants);
        if (state.isHost) {
          if (summary.hasRadiant && summary.hasDire) {
            el.sessionConnText.textContent = `Both teams connected (${summary.total} in room)`;
          } else {
            el.sessionConnText.textContent = `Waiting for teams… (${summary.total} in room)`;
          }
        } else {
          el.sessionConnText.textContent = `Synced with host (${summary.total} in room)`;
        }
      }
      if (el.sessionPeers) {
        el.sessionPeers.innerHTML = renderPresencePills(participants);
      }
    }

    // Modal views
    if (el.sessionSetupView) el.sessionSetupView.hidden = active;
    if (el.sessionActiveView) el.sessionActiveView.hidden = !active;
    if (el.adminInviteRow) el.adminInviteRow.hidden = !(active && state.isHost);
    if (active) {
      if (el.activeModalMatchId) el.activeModalMatchId.textContent = state.matchId;
      if (el.activeModalRole) {
        el.activeModalRole.textContent = roleLabel(state.role);
        el.activeModalRole.className = `session-role-badge ${roleBadgeClass(state.role)}`;
      }
      if (el.modalPeerList) {
        el.modalPeerList.innerHTML = renderModalPeerList(participants);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Event Binding & URL Invite Detection
  // -------------------------------------------------------------------------

  function bindUiEvents() {
    if (el.liveSessionBtn) {
      el.liveSessionBtn.addEventListener('click', () => openModal());
    }
    if (el.sessionManageBtn) {
      el.sessionManageBtn.addEventListener('click', () => openModal());
    }
    if (el.sessionLeaveBtn) {
      el.sessionLeaveBtn.addEventListener('click', () => leaveSession());
    }
    // Session modal closes only via ×, Cancel/Done, or Escape — never backdrop click
    if (el.sessionModalClose) {
      el.sessionModalClose.addEventListener('click', closeModal);
    }
    if (el.sessionModeTabs) {
      el.sessionModeTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        const nextTab = btn.dataset.stab;
        if (nextTab !== 'join' && state.pendingAdminKey) {
          state.pendingAdminKey = '';
          state.pendingAdminMatchId = '';
          setJoinAdminInviteUi(false);
          setJoinStatus(HOST_DEFAULT_JOIN_NOTE, false);
        }
        switchModalTab(nextTab);
      });
    }
    if (el.regenMatchIdBtn && el.hostMatchIdInput) {
      el.regenMatchIdBtn.addEventListener('click', () => {
        el.hostMatchIdInput.value = generateMatchId();
      });
    }
    if (el.hostMatchIdInput) {
      el.hostMatchIdInput.addEventListener('input', () => {
        el.hostMatchIdInput.value = normalizeMatchId(el.hostMatchIdInput.value);
      });
    }
    if (el.joinMatchIdInput) {
      el.joinMatchIdInput.addEventListener('input', () => {
        const norm = normalizeMatchId(el.joinMatchIdInput.value);
        el.joinMatchIdInput.value = norm;
        if (state.pendingAdminKey && norm !== state.pendingAdminMatchId) {
          state.pendingAdminKey = '';
          state.pendingAdminMatchId = '';
          setJoinAdminInviteUi(false);
          setJoinStatus(HOST_DEFAULT_JOIN_NOTE, false);
        }
      });
    }
    if (el.sessionCancelHostBtn) {
      el.sessionCancelHostBtn.addEventListener('click', closeModal);
    }
    if (el.sessionCancelJoinBtn) {
      el.sessionCancelJoinBtn.addEventListener('click', closeModal);
    }
    if (el.startHostSessionBtn) {
      el.startHostSessionBtn.addEventListener('click', () => {
        const rawId = el.hostMatchIdInput ? el.hostMatchIdInput.value : '';
        const seat = el.hostSeatSelect ? el.hostSeatSelect.value : 'host';
        startHostSession(rawId, seat);
      });
    }
    if (el.connectSessionBtn) {
      el.connectSessionBtn.addEventListener('click', () => {
        const rawId = el.joinMatchIdInput ? el.joinMatchIdInput.value : '';
        const role = el.joinRoleSelect ? el.joinRoleSelect.value : 'radiant';
        joinSession(rawId, role);
      });
    }
    if (el.modalLeaveSessionBtn) {
      el.modalLeaveSessionBtn.addEventListener('click', () => {
        leaveSession();
        closeModal();
      });
    }
    if (el.modalDoneSessionBtn) {
      el.modalDoneSessionBtn.addEventListener('click', closeModal);
    }

    if (el.sessionModal) {
      el.sessionModal.querySelectorAll('.copy-invite-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!state.matchId) return;
          const r = btn.dataset.inviteRole || 'spectator';
          if (r === 'admin' && !state.isHost) {
            toast('Only the Host can copy the Co-Admin link.', 'error');
            return;
          }
          const url = buildInviteUrl(state.matchId, r);
          copyLink(url, `Copied ${roleLabel(r)} invite link!`);
        });
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && el.sessionModal && !el.sessionModal.hidden) {
          closeModal();
        }
      });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', () => {
        if (state.isHost && state.active) {
          broadcast({ type: 'HOST_CLOSING', matchId: state.matchId });
        }
        destroyPeerQuietly(state.peer);
      });
    }
  }

  function detectUrlInvite() {
    if (typeof window === 'undefined' || !window.location || !window.location.search) return;
    const params = new URLSearchParams(window.location.search);
    const rawMatch = params.get('match');
    if (!rawMatch) return;
    const normMatch = normalizeMatchId(rawMatch);
    if (!normMatch || normMatch.length < 3) return;

    const rawRole = (params.get('role') || '').toLowerCase().trim();
    const rawKey = (params.get('key') || '').trim();

    if (el.joinMatchIdInput) el.joinMatchIdInput.value = normMatch;

    if (rawRole === 'admin' && rawKey) {
      state.pendingAdminKey = rawKey;
      state.pendingAdminMatchId = normMatch;
      setJoinAdminInviteUi(true);
      setJoinStatus(
        `Secret Co-Admin invite detected for Match ${normMatch}. Click Join Session to connect!`,
        false
      );
      openModal('join');
      return;
    }

    state.pendingAdminKey = '';
    state.pendingAdminMatchId = '';
    setJoinAdminInviteUi(false);

    if (rawRole === 'admin' && !rawKey) {
      if (el.joinRoleSelect) el.joinRoleSelect.value = 'spectator';
      setJoinStatus(
        'Co-Admin requires a secret invite link — defaulting to Spectator.',
        false
      );
      openModal('join');
      return;
    }

    const role = PUBLIC_CLIENT_ROLES.includes(rawRole) ? rawRole : 'radiant';
    if (el.joinRoleSelect) el.joinRoleSelect.value = role;
    setJoinStatus(
      `Invite detected for Match ${normMatch} (${roleLabel(role)}). Click Join Session to connect!`,
      false
    );
    openModal('join');
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------

  function init(opts = {}) {
    callbacks = { ...callbacks, ...opts };
    cacheDom();
    if (!state.initialized) {
      state.initialized = true;
      bindUiEvents();
    }
    if (el.hostMatchIdInput && !el.hostMatchIdInput.value.trim()) {
      el.hostMatchIdInput.value = generateMatchId();
    }
    renderSessionUI();
    detectUrlInvite();
  }

  window.LIVE_SESSION = {
    init,
    normalizeMatchId,
    generateMatchId,
    matchIdToPeerId,
    buildInviteUrl,
    roleLabel,
    roleShort,
    roleCanControlAdmin,
    roleCanToggleTimer,
    roleCanActForTeam,
    roleCaptainTeam,

    isActive,
    isHost,
    isClient,
    isSpectator,
    getRole,
    getMatchId,
    getCaptainTeam,
    canActForTeam,
    canControlAdmin,
    notifyAdminOnly,

    startHostSession,
    joinSession,
    leaveSession,
    sendIntent,
    notifyStateChanged,
    broadcastTimer,
    openModal,
    closeModal,
    renderSessionUI,
  };
})();
