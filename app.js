/* =========================================================================
 * Dota 2 Lobby — Knockout & Lockout Tracker (app.js)
 * Works directly with window.DOTA_HEROES from heroes.js and index.html DOM.
 * ========================================================================= */
(() => {
  'use strict';

  const STORAGE_KEY = 'dota2_knockout_tracker_v1';
  const MAX_UNDO = 50;

  const ATTR_ORDER = ['str', 'agi', 'int', 'uni'];
  const ATTR_META = {
    str: { label: 'Strength', short: 'STR' },
    agi: { label: 'Agility', short: 'AGI' },
    int: { label: 'Intelligence', short: 'INT' },
    uni: { label: 'Universal', short: 'UNI' },
  };

  const HEROES = Array.isArray(window.DOTA_HEROES)
    ? [...window.DOTA_HEROES].sort((a, b) => a.name.localeCompare(b.name))
    : [];

  const DM = window.DRAFT_MODES || null;
  const LS = window.LIVE_SESSION || null;

  const HERO_MAP = new Map(HEROES.map((h) => [Number(h.id), h]));

  // Normalize heroes.js attr ('all' = Universal) to UI filter/section key ('uni')
  function normalizeHeroAttr(attr) {
    return attr === 'all' ? 'uni' : attr;
  }

  function heroMatchesAttrFilter(hero, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'uni') return hero.attr === 'all';
    return hero.attr === filter;
  }

  function getInitials(name) {
    if (!name) return '?';
    const cleaned = String(name).replace(/[^a-zA-Z0-9\s-]/g, '').trim();
    const parts = cleaned.split(/[\s-]+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase() || '?';
  }

  function makeSvgMonogram(initials, attrKey) {
    const palette = {
      str: ['#5a1f1f', '#e06c65'],
      agi: ['#184a31', '#5ed68e'],
      int: ['#183c5c', '#63b3ed'],
      uni: ['#433262', '#c09cf5'],
    };
    const [bg, fg] = palette[attrKey] || ['#2a3140', '#d0d7e2'];
    const safe = escapeHtml(initials);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="72" viewBox="0 0 128 72"><rect width="128" height="72" fill="${bg}"/><text x="64" y="45" text-anchor="middle" font-family="Inter, sans-serif" font-size="28" font-weight="800" fill="${fg}">${safe}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid(prefix = 'series') {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `${prefix}_${window.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatDefaultSeriesName() {
    return 'Lobby Series';
  }

  function formatTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatGameRange(nums) {
    if (!nums.length) return '';
    const sorted = [...new Set(nums)].sort((a, b) => a - b);
    const ranges = [];
    let start = sorted[0];
    let prev = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === prev + 1) {
        prev = sorted[i];
      } else {
        ranges.push(start === prev ? `G${start}` : `G${start}–G${prev}`);
        start = prev = sorted[i];
      }
    }
    ranges.push(start === prev ? `G${start}` : `G${start}–G${prev}`);
    return ranges.join(', ');
  }

  function formatGameListWords(nums) {
    const sorted = [...new Set(nums)].sort((a, b) => a - b);
    if (sorted.length === 0) return '';
    if (sorted.length === 1) return `Game ${sorted[0]}`;
    if (sorted.length === 2) return `Games ${sorted[0]} & ${sorted[1]}`;
    return `Games ${sorted.slice(0, -1).join(', ')} & ${sorted[sorted.length - 1]}`;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // -------------------------------------------------------------------------
  // State & Persistence
  // -------------------------------------------------------------------------

  function createSeries({ name, mode = 'endless', lockBans = true, teamA = 'Radiant', teamB = 'Dire', draftMode = 'general' } = {}) {
    const now = new Date().toISOString();
    return {
      id: uid('s'),
      name: (name || '').trim() || formatDefaultSeriesName(),
      createdAt: now,
      updatedAt: now,
      mode: ['endless', 'bo3', 'bo5'].includes(mode) ? mode : 'endless',
      lockBans: lockBans !== false,
      draftMode: DM ? DM.normalizeDraftMode(draftMode) : 'general',
      cm: DM ? DM.createDefaultCM() : { firstPick: 'radiant', steps: [], timerSec: 30, timerEnabled: false },
      auction: DM
        ? DM.createDefaultAuction()
        : { budget: 1000, minIncrement: 25, maxPerTeam: 5, timerSec: 12, timerEnabled: true, activeHeroId: null, currentBid: 0, leadingTeam: null, sold: [], preBanMode: false },
      teamA: (teamA || '').trim() || 'Radiant',
      teamB: (teamB || '').trim() || 'Dire',
      lastPickTeam: 'none',
      currentGame: 1,
      currentMarks: {},
      history: [],
      manualUnlocks: {},
    };
  }

  function normalizeEntryList(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      const heroId = Number(item && typeof item === 'object' ? item.heroId : item);
      if (!HERO_MAP.has(heroId) || seen.has(heroId)) continue;
      seen.add(heroId);
      out.push({
        heroId,
        note: item && typeof item === 'object' && typeof item.note === 'string' ? item.note : '',
      });
    }
    return out;
  }

  function normalizeSeries(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const base = createSeries({
      name: typeof raw.name === 'string' ? raw.name : formatDefaultSeriesName(),
      mode: raw.mode,
      lockBans: raw.lockBans,
      draftMode: raw.draftMode,
      teamA: typeof raw.teamA === 'string' ? raw.teamA : 'Radiant',
      teamB: typeof raw.teamB === 'string' ? raw.teamB : 'Dire',
    });

    base.cm = DM ? DM.normalizeCM(raw.cm, HERO_MAP) : base.cm;
    base.auction = DM ? DM.normalizeAuction(raw.auction, HERO_MAP) : base.auction;

    base.id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : base.id;
    base.createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : base.createdAt;
    base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt;

    if (['radiant', 'dire', 'none'].includes(raw.lastPickTeam)) {
      base.lastPickTeam = raw.lastPickTeam;
    } else if (raw.firstPickTeam === 'radiant') {
      base.lastPickTeam = 'dire';
    } else if (raw.firstPickTeam === 'dire') {
      base.lastPickTeam = 'radiant';
    } else {
      base.lastPickTeam = 'none';
    }

    const history = Array.isArray(raw.history)
      ? raw.history
          .filter((g) => g && typeof g === 'object')
          .map((g, idx) => {
            const lastPick = ['radiant', 'dire', 'none'].includes(g.lastPick)
              ? g.lastPick
              : g.firstPick === 'radiant'
              ? 'dire'
              : g.firstPick === 'dire'
              ? 'radiant'
              : 'none';
            const firstPick = ['radiant', 'dire', 'none'].includes(g.firstPick)
              ? g.firstPick
              : lastPick === 'radiant'
              ? 'dire'
              : lastPick === 'dire'
              ? 'radiant'
              : 'none';
            return {
              gameNumber: Number.isFinite(Number(g.gameNumber)) && Number(g.gameNumber) >= 1
                ? Math.floor(Number(g.gameNumber))
                : idx + 1,
              finishedAt: typeof g.finishedAt === 'string' ? g.finishedAt : new Date().toISOString(),
              winner: ['radiant', 'dire', 'none'].includes(g.winner) ? g.winner : 'none',
              firstPick,
              lastPick,
              notes: typeof g.notes === 'string' ? g.notes : '',
              bans: normalizeEntryList(g.bans),
              radiant: normalizeEntryList(g.radiant),
              dire: normalizeEntryList(g.dire),
              played: normalizeEntryList(g.played),
            };
          })
          .sort((a, b) => a.gameNumber - b.gameNumber)
      : [];

    base.history = history;

    const minNextGame = history.length ? Math.max(...history.map((g) => g.gameNumber)) + 1 : 1;
    const rawGame = Number(raw.currentGame);
    base.currentGame = Number.isFinite(rawGame) && rawGame >= 1 ? Math.max(Math.floor(rawGame), 1) : minNextGame;

    const currentMarks = {};
    if (raw.currentMarks && typeof raw.currentMarks === 'object') {
      for (const [k, v] of Object.entries(raw.currentMarks)) {
        const heroId = Number(k);
        if (!HERO_MAP.has(heroId) || !v || typeof v !== 'object') continue;
        if (!['ban', 'radiant', 'dire', 'played'].includes(v.status)) continue;
        currentMarks[heroId] = {
          status: v.status,
          note: typeof v.note === 'string' ? v.note : '',
          ts: Number.isFinite(Number(v.ts)) ? Number(v.ts) : Date.now(),
          gameNumber: Number.isFinite(Number(v.gameNumber)) && Number(v.gameNumber) >= 1
            ? Math.floor(Number(v.gameNumber))
            : base.currentGame,
        };
      }
    }
    base.currentMarks = currentMarks;

    const manualUnlocks = {};
    if (raw.manualUnlocks && typeof raw.manualUnlocks === 'object') {
      for (const [k, v] of Object.entries(raw.manualUnlocks)) {
        const heroId = Number(k);
        if (HERO_MAP.has(heroId) && v) {
          manualUnlocks[heroId] = true;
        }
      }
    }
    base.manualUnlocks = manualUnlocks;

    return base;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.series) && parsed.series.length > 0) {
          const normalized = parsed.series.map(normalizeSeries).filter(Boolean);
          if (normalized.length > 0) {
            const activeExists = normalized.some((s) => s.id === parsed.activeSeriesId);
            return {
              activeSeriesId: activeExists ? parsed.activeSeriesId : normalized[0].id,
              series: normalized,
            };
          }
        }
      }
    } catch (err) {
      console.warn('Failed to load saved state, creating fresh series:', err);
    }
    const def = createSeries({ name: formatDefaultSeriesName() });
    return {
      activeSeriesId: def.id,
      series: [def],
    };
  }

  function saveState() {
    if (remoteSeriesOverride) return; // Clients never overwrite local saved series
    try {
      const active = getActiveSeries();
      if (active) active.updatedAt = new Date().toISOString();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
      if (LS && LS.isHost()) {
        LS.notifyStateChanged();
      }
    } catch (err) {
      console.warn('Failed to save state to localStorage:', err);
      showToast('Warning: could not save to browser storage.', 'error');
    }
  }

  let appState = loadState();
  let remoteSeriesOverride = null; // In-memory host series while connected as a client
  const undoStacks = new Map(); // seriesId -> snapshot[]

  // Ephemeral UI state
  const ui = {
    activeView: 'board', // 'board' | 'lists' | 'history'
    activeBrush: 'ban',  // 'ban' | 'radiant' | 'dire' | 'played'
    attrFilter: 'all',   // 'all' | 'str' | 'agi' | 'int' | 'uni'
    searchQuery: '',
    listSearchQuery: '',
    showLockedInGrid: true,
    modalHeroId: null,
    seriesModalMode: 'create', // 'create' | 'rename'
    finishWinner: 'radiant',
    finishLastPick: 'none',
  };

  function getActiveSeries() {
    if (remoteSeriesOverride) return remoteSeriesOverride;
    let found = appState.series.find((s) => s.id === appState.activeSeriesId);
    if (!found && appState.series.length > 0) {
      found = appState.series[0];
      appState.activeSeriesId = found.id;
    }
    return found;
  }

  function pushUndo(series) {
    if (!series) return;
    const stack = undoStacks.get(series.id) || [];
    stack.push(deepClone(series));
    if (stack.length > MAX_UNDO) stack.shift();
    undoStacks.set(series.id, stack);
  }

  function performUndo() {
    if (LS && LS.isActive()) {
      if (!LS.canControlAdmin()) {
        LS.notifyAdminOnly('Undo');
        return;
      }
      if (LS.isClient()) {
        LS.sendIntent({ type: 'SERIES_ACTION', action: 'undo' });
        return;
      }
    }
    const active = getActiveSeries();
    if (!active) return;
    const stack = undoStacks.get(active.id);
    if (!stack || stack.length === 0) return;
    const prev = stack.pop();
    const idx = appState.series.findIndex((s) => s.id === active.id);
    if (idx !== -1) {
      if (DM) DM.stopTimer();
      appState.series[idx] = prev;
      saveState();
      renderAll();
      showToast('Undid last action');
    }
  }

  // -------------------------------------------------------------------------
  // Knockout / BLAST Lockout Rules Engine
  // -------------------------------------------------------------------------

  function computeHeroStates(series) {
    const sortedHistory = [...(series.history || [])].sort((a, b) => a.gameNumber - b.gameNumber);
    const lockedGames = [];
    const releasedGames = [];
    const lockedGameObjs = [];
    const releasedGameObjs = [];

    for (const game of sortedHistory) {
      const isReleased =
        series.mode === 'bo5' && game.gameNumber <= series.currentGame - 3;
      if (isReleased) {
        releasedGames.push(game.gameNumber);
        releasedGameObjs.push(game);
      } else {
        lockedGames.push(game.gameNumber);
        lockedGameObjs.push(game);
      }
    }

    const heroStates = new Map();
    const manualUnlocks = series.manualUnlocks || {};

    // Initialize all heroes as available
    for (const hero of HEROES) {
      heroStates.set(hero.id, {
        status: 'available', // 'available' | 'ban' | 'radiant' | 'dire' | 'played'
        source: 'none',      // 'none' | 'history' | 'current'
        gameNumber: null,
        note: '',
        unlockedBackFrom: null,
        manuallyUnlockedFrom: null,
      });
    }

    // Track heroes from released games (Bo5 rolling release)
    const releasedOrigins = new Map(); // heroId -> highest released gameNumber
    for (const game of releasedGameObjs) {
      const keys = series.lockBans
        ? ['bans', 'radiant', 'dire', 'played']
        : ['radiant', 'dire', 'played'];
      for (const key of keys) {
        for (const entry of game[key] || []) {
          const heroId = Number(entry.heroId);
          if (!HERO_MAP.has(heroId)) continue;
          const prev = releasedOrigins.get(heroId) || 0;
          if (game.gameNumber >= prev) releasedOrigins.set(heroId, game.gameNumber);
        }
      }
    }

    // Apply locked prior games in chronological order
    for (const game of lockedGameObjs) {
      const applyList = (list, status) => {
        for (const entry of list || []) {
          const heroId = Number(entry.heroId);
          if (!HERO_MAP.has(heroId)) continue;
          if (manualUnlocks[heroId]) {
            const st = heroStates.get(heroId);
            st.manuallyUnlockedFrom = game.gameNumber;
            continue;
          }
          heroStates.set(heroId, {
            status,
            source: 'history',
            gameNumber: game.gameNumber,
            note: entry.note || '',
            unlockedBackFrom: null,
            manuallyUnlockedFrom: null,
          });
        }
      };

      if (series.lockBans) {
        applyList(game.bans, 'ban');
      }
      applyList(game.radiant, 'radiant');
      applyList(game.dire, 'dire');
      applyList(game.played, 'played');
    }

    // Apply current active draft marks (always active even in Fearless mode)
    const currentMarksList = [];
    for (const [rawId, mark] of Object.entries(series.currentMarks || {})) {
      const heroId = Number(rawId);
      const hero = HERO_MAP.get(heroId);
      if (!hero || !mark) continue;
      const gNum = mark.gameNumber || series.currentGame;
      heroStates.set(heroId, {
        status: mark.status,
        source: 'current',
        gameNumber: gNum,
        note: mark.note || '',
        unlockedBackFrom: null,
        manuallyUnlockedFrom: null,
      });
      currentMarksList.push({
        hero,
        status: mark.status,
        gameNumber: gNum,
        note: mark.note || '',
        ts: mark.ts || 0,
      });
    }
    currentMarksList.sort((a, b) => a.ts - b.ts || a.hero.name.localeCompare(b.hero.name));

    // Mark heroes unlocked back via Bo5 rolling release (only if currently available)
    const unlockedBackIds = new Map();
    for (const [heroId, fromGame] of releasedOrigins.entries()) {
      const st = heroStates.get(heroId);
      if (st && st.status === 'available') {
        st.unlockedBackFrom = fromGame;
        unlockedBackIds.set(heroId, fromGame);
      }
    }

    // Partition into Available / Banned / Picked buckets
    const available = [];
    const banned = [];
    const picked = [];

    for (const hero of HEROES) {
      const st = heroStates.get(hero.id);
      if (st.status === 'available') {
        available.push({ hero, state: st });
      } else if (st.status === 'ban') {
        banned.push({
          hero,
          status: 'ban',
          gameNumber: st.gameNumber,
          source: st.source,
          note: st.note,
        });
      } else {
        picked.push({
          hero,
          status: st.status, // 'radiant' | 'dire' | 'played'
          gameNumber: st.gameNumber,
          source: st.source,
          note: st.note,
        });
      }
    }

    // Sort banned/picked by Game # ascending, then hero name
    const sortByGameThenName = (a, b) =>
      (a.gameNumber || 0) - (b.gameNumber || 0) || a.hero.name.localeCompare(b.hero.name);
    banned.sort(sortByGameThenName);
    picked.sort(sortByGameThenName);

    const currentBans = currentMarksList.filter((m) => m.status === 'ban').length;
    const currentPicks = currentMarksList.length - currentBans;

    return {
      heroStates,
      available,
      banned,
      picked,
      unlockedBackIds,
      lockedGames,
      releasedGames,
      currentMarksList,
      counts: {
        total: HEROES.length,
        left: available.length,
        banned: banned.length,
        picked: picked.length,
        currentBans,
        currentPicks,
      },
    };
  }

  function getModeDisplayName(mode, lockBans) {
    if (mode === 'bo5') return lockBans ? 'BLAST Lockout Bo5' : 'Fearless Bo5';
    if (mode === 'bo3') return lockBans ? 'Lockout Bo3' : 'Fearless Bo3';
    return lockBans ? 'Endless Lockout' : 'Endless Fearless';
  }

  function statusDisplayLabel(status, series) {
    if (status === 'ban') return 'Banned';
    if (status === 'radiant') return series.teamA;
    if (status === 'dire') return series.teamB;
    if (status === 'played') return 'Played';
    return 'Available';
  }

  // -------------------------------------------------------------------------
  // DOM Cache
  // -------------------------------------------------------------------------

  const $ = (id) => document.getElementById(id);

  const el = {
    seriesSelect: $('seriesSelect'),
    newSeriesBtn: $('newSeriesBtn'),
    exportBtn: $('exportBtn'),
    importBtn: $('importBtn'),
    importFileInput: $('importFileInput'),
    copySummaryBtn: $('copySummaryBtn'),

    ruleset: $('ruleset'),
    draftMode: $('draftMode'),
    lockBansToggle: $('lockBansToggle'),

    statTotal: $('statTotal'),
    statLeft: $('statLeft'),
    statLeftPct: $('statLeftPct'),
    statBanned: $('statBanned'),
    statPicked: $('statPicked'),

    meterLeft: $('meterLeft'),
    meterPicked: $('meterPicked'),
    meterBanned: $('meterBanned'),
    seriesStatusText: $('seriesStatusText'),
    unlockedBanner: $('unlockedBanner'),

    generalBrushWrap: $('generalBrushWrap'),
    brushBar: $('brushBar'),
    generalPriorityWrap: $('generalPriorityWrap'),
    generalLastPickSegmented: $('generalLastPickSegmented'),
    generalLastPickRadiant: $('generalLastPickRadiant'),
    generalLastPickDire: $('generalLastPickDire'),
    generalPriorityHint: $('generalPriorityHint'),
    specialModeDockHint: $('specialModeDockHint'),
    specialModePill: $('specialModePill'),
    specialModeDesc: $('specialModeDesc'),
    teamALabelInline: $('teamALabelInline'),
    teamBLabelInline: $('teamBLabelInline'),
    undoBtn: $('undoBtn'),
    finishGameBtn: $('finishGameBtn'),
    currentGameNumBadge: $('currentGameNumBadge'),
    resetSeriesBtn: $('resetSeriesBtn'),
    deleteSeriesBtn: $('deleteSeriesBtn'),
    clearAllDataBtn: $('clearAllDataBtn'),

    draftStage: $('draftStage'),

    viewTabs: document.querySelector('.view-tabs'),
    viewBoard: $('viewBoard'),
    viewLists: $('viewLists'),
    viewHistory: $('viewHistory'),
    historyCount: $('historyCount'),

    toggleDraft: $('toggleDraft'),
    heroSearch: $('heroSearch'),
    clearSearchBtn: $('clearSearchBtn'),
    attrFilters: $('attrFilters'),
    showLockedInGrid: $('showLockedInGrid'),
    heroPoolContainer: $('heroPoolContainer'),

    bannedSectionCount: $('bannedSectionCount'),
    bannedLockBadge: $('bannedLockBadge'),
    bannedList: $('bannedList'),
    pickedSectionCount: $('pickedSectionCount'),
    editTeamsBtn: $('editTeamsBtn'),
    pickedList: $('pickedList'),
    trayGameNum: $('trayGameNum'),
    mobileDraftLabel: $('mobileDraftLabel'),
    currentGameTray: $('currentGameTray'),

    listBanCount: $('listBanCount'),
    listBannedContent: $('listBannedContent'),
    listPickedCount: $('listPickedCount'),
    listPickedContent: $('listPickedContent'),
    listLeftCount: $('listLeftCount'),
    listSearch: $('listSearch'),
    listLeftContent: $('listLeftContent'),

    historySummaryStats: $('historySummaryStats'),
    historyContainer: $('historyContainer'),

    heroModal: $('heroModal'),
    heroModalImg: $('heroModalImg'),
    heroModalTitle: $('heroModalTitle'),
    heroModalMeta: $('heroModalMeta'),
    heroModalClose: $('heroModalClose'),
    heroModalStatus: $('heroModalStatus'),
    heroModalGame: $('heroModalGame'),
    heroModalNote: $('heroModalNote'),
    modalBanBtn: $('modalBanBtn'),
    modalRadiantBtn: $('modalRadiantBtn'),
    modalDireBtn: $('modalDireBtn'),
    modalPlayedBtn: $('modalPlayedBtn'),
    modalUnlockBtn: $('modalUnlockBtn'),

    finishGameModal: $('finishGameModal'),
    finishGameTitle: $('finishGameTitle'),
    finishGameClose: $('finishGameClose'),
    finishGamePreview: $('finishGamePreview'),
    winnerSegmented: $('winnerSegmented'),
    winnerRadiantBtn: $('winnerRadiantBtn'),
    winnerDireBtn: $('winnerDireBtn'),
    finishLastPickSegmented: $('finishLastPickSegmented'),
    finishLastPickRadiant: $('finishLastPickRadiant'),
    finishLastPickDire: $('finishLastPickDire'),
    finishGameNotes: $('finishGameNotes'),
    finishGameCancel: $('finishGameCancel'),
    finishGameConfirm: $('finishGameConfirm'),

    seriesModal: $('seriesModal'),
    seriesModalTitle: $('seriesModalTitle'),
    seriesModalClose: $('seriesModalClose'),
    seriesNameGroup: $('seriesNameGroup'),
    seriesNameInput: $('seriesNameInput'),
    teamAInput: $('teamAInput'),
    teamBInput: $('teamBInput'),
    seriesModalCancel: $('seriesModalCancel'),
    seriesModalSave: $('seriesModalSave'),

    guideFabBtn: $('guideFabBtn'),
    guideModal: $('guideModal'),
    guideModalClose: $('guideModalClose'),
    guideModalDone: $('guideModalDone'),
    pauseResumeBtn: $('pauseResumeBtn'),

    toast: $('toast'),
  };

  // -------------------------------------------------------------------------
  // Toast & Clipboard Helpers
  // -------------------------------------------------------------------------

  let toastTimer = null;
  function showToast(message, type = 'info') {
    if (!el.toast) return;
    el.toast.textContent = message;
    el.toast.className = `toast show${type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.remove('show');
    }, 2600);
  }

  async function copyText(text, label = 'Copied to clipboard') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        showToast(label, 'success');
        return;
      }
    } catch (_) {
      // Fall through to legacy textarea copy
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(label, 'success');
    } catch (_) {
      showToast('Copy failed — please copy manually.', 'error');
    } finally {
      document.body.removeChild(ta);
    }
  }

  // -------------------------------------------------------------------------
  // Image Error Fallback (capture phase so dynamic images need zero inline JS)
  // -------------------------------------------------------------------------

  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.fallbackApplied === '1') return;
      img.dataset.fallbackApplied = '1';

      if (img.id === 'heroModalImg' && ui.modalHeroId !== null) {
        const hero = HERO_MAP.get(ui.modalHeroId);
        if (hero) {
          img.src = makeSvgMonogram(getInitials(hero.name), normalizeHeroAttr(hero.attr));
          return;
        }
      }

      img.style.display = 'none';
      const next = img.nextElementSibling;
      if (
        next &&
        (next.classList.contains('hero-monogram') ||
          next.classList.contains('record-icon-fallback') ||
          next.classList.contains('mini-icon-fallback'))
      ) {
        next.hidden = false;
      }
    },
    true
  );

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  function renderAll() {
    const series = getActiveSeries();
    if (!series) return;
    const computed = computeHeroStates(series);

    renderHeaderAndControls(series, computed);
    renderKPIsAndMeter(series, computed);
    renderUnlockedBanner(series, computed);
    if (DM) {
      DM.renderStage(el.draftStage, series, computed, { heroMap: HERO_MAP });
    }
    renderHeroPool(series, computed);
    renderSidebar(series, computed);
    renderListsView(series, computed);
    renderHistoryView(series, computed);
    renderViewTabs();
  }

  function renderHeaderAndControls(series, computed) {
    // Series dropdown
    const isRemoteClient = Boolean(remoteSeriesOverride);
    const optionsHtml = isRemoteClient
      ? `<option value="${escapeHtml(series.id)}" selected>${escapeHtml(series.name)} (Live)</option>`
      : appState.series
          .map((s) => {
            const selected = s.id === series.id ? ' selected' : '';
            return `<option value="${escapeHtml(s.id)}"${selected}>${escapeHtml(s.name)}</option>`;
          })
          .join('');
    el.seriesSelect.innerHTML = optionsHtml;
    el.seriesSelect.disabled = isRemoteClient;
    if (el.newSeriesBtn) el.newSeriesBtn.disabled = isRemoteClient;
    if (el.importBtn) el.importBtn.disabled = isRemoteClient;

    el.ruleset.value = series.mode;
    el.draftMode.value = series.draftMode || 'general';
    $('mobileTimer').hidden = true;
    el.generalPriorityWrap.hidden = el.draftMode.value !== 'general';
    if (DM) {
      DM.renderDockHint(series, computed, el);
    }

    // Lock bans toggle
    el.lockBansToggle.checked = !!series.lockBans;

    // Team labels inline
    el.teamALabelInline.textContent = series.teamA;
    el.teamBLabelInline.textContent = series.teamB;

    // Brush bar active state
    el.brushBar.querySelectorAll('.brush-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.brush === ui.activeBrush);
      btn.setAttribute('aria-pressed', String(btn.dataset.brush === ui.activeBrush));
    });

    // General mode Last Pick priority selector
    if (el.generalLastPickRadiant) el.generalLastPickRadiant.textContent = series.teamA;
    if (el.generalLastPickDire) el.generalLastPickDire.textContent = series.teamB;
    const generalLp = ['radiant', 'dire'].includes(series.lastPickTeam) ? series.lastPickTeam : 'none';
    if (el.generalLastPickSegmented) {
      el.generalLastPickSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.lastPick === generalLp);
        btn.setAttribute('aria-pressed', String(btn.dataset.lastPick === generalLp));
      });
    }
    if (el.generalPriorityHint) {
      if (generalLp === 'radiant' || generalLp === 'dire') {
        const fpName = generalLp === 'radiant' ? series.teamB : series.teamA;
        el.generalPriorityHint.textContent = `1st Pick: ${fpName}`;
        el.generalPriorityHint.hidden = false;
      } else {
        el.generalPriorityHint.textContent = '';
        el.generalPriorityHint.hidden = true;
      }
    }

    // Current game badges
    el.currentGameNumBadge.textContent = String(series.currentGame);
    el.trayGameNum.textContent = String(series.currentGame);

    // Undo button
    const stack = undoStacks.get(series.id) || [];
    el.undoBtn.disabled =
      LS && LS.isActive() && LS.isClient()
        ? !LS.canControlAdmin()
        : stack.length === 0;

    // History tab count
    el.historyCount.textContent = String(series.history.length);

    // Banned lock badge text (Fearless vs Lockout)
    if (el.bannedLockBadge) {
      el.bannedLockBadge.textContent = series.lockBans
        ? 'Locked out'
        : 'Current only (Fearless)';
    }

    // Attr filter active state
    el.attrFilters.querySelectorAll('.attr-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.attr === ui.attrFilter);
      btn.setAttribute('aria-pressed', String(btn.dataset.attr === ui.attrFilter));
    });

    // Search clear button visibility
    el.clearSearchBtn.hidden = !ui.searchQuery;
    el.showLockedInGrid.checked = ui.showLockedInGrid;
  }

  function renderKPIsAndMeter(series, computed) {
    const { total, left, banned, picked } = computed.counts;
    el.statTotal.textContent = String(total);
    el.statLeft.textContent = String(left);
    el.statBanned.textContent = String(banned);
    el.statPicked.textContent = String(picked);

    const wLeft = total > 0 ? (left / total) * 100 : 100;
    const wPicked = total > 0 ? (picked / total) * 100 : 0;
    const wBanned = total > 0 ? (banned / total) * 100 : 0;

    el.statLeftPct.textContent = `${Math.round(wLeft)}%`;
    el.meterLeft.style.width = `${wLeft.toFixed(2)}%`;
    el.meterPicked.style.width = `${wPicked.toFixed(2)}%`;
    el.meterBanned.style.width = `${wBanned.toFixed(2)}%`;

    const parts = [getModeDisplayName(series.mode, series.lockBans)];
    if (series.history.length === 0) {
      parts.push('Opening draft');
    } else {
      if (computed.lockedGames.length > 0) {
        parts.push(`${formatGameRange(computed.lockedGames)} locked`);
      }
      if (computed.releasedGames.length > 0) {
        parts.push(`${formatGameRange(computed.releasedGames)} released`);
      }
    }
    el.seriesStatusText.textContent = parts.join(' • ');
  }

  function renderUnlockedBanner(series, computed) {
    if (series.mode !== 'bo5' || computed.unlockedBackIds.size === 0) {
      el.unlockedBanner.hidden = true;
      el.unlockedBanner.innerHTML = '';
      return;
    }

    const fromGames = [...new Set(computed.unlockedBackIds.values())].sort((a, b) => a - b);
    const count = computed.unlockedBackIds.size;
    const heroWord = count === 1 ? 'hero' : 'heroes';
    const gamesLabel = formatGameListWords(fromGames);

    el.unlockedBanner.hidden = false;
    el.unlockedBanner.innerHTML =
      `<span class="unlocked-banner-icon" aria-hidden="true">↺</span> ` +
      `<strong>Game ${series.currentGame} rolling release:</strong> ` +
      `${count} ${heroWord} unlocked back from ${escapeHtml(gamesLabel)}!` +
      `<span class="unlocked-banner-sub"> Marked with <b>BACK</b> in the pool.</span>`;
  }

  function renderHeroPool(series, computed) {
    const query = ui.searchQuery.trim().toLowerCase();
    const sectionsHtml = [];

    for (const attrKey of ATTR_ORDER) {
      if (ui.attrFilter !== 'all' && ui.attrFilter !== attrKey) continue;

      const allInAttr = HEROES.filter((h) => normalizeHeroAttr(h.attr) === attrKey);
      const availInAttr = allInAttr.filter(
        (h) => computed.heroStates.get(h.id).status === 'available'
      ).length;

      const visibleHeroes = allInAttr.filter((hero) => {
        if (query) {
          const nameMatch = hero.name.toLowerCase().includes(query);
          const slugMatch = hero.slug.toLowerCase().includes(query);
          if (!nameMatch && !slugMatch) return false;
        }
        const st = computed.heroStates.get(hero.id);
        if (!ui.showLockedInGrid && st.status !== 'available') return false;
        return true;
      });

      if (visibleHeroes.length === 0) continue;

      const cardsHtml = visibleHeroes
        .map((hero) => buildHeroCardHtml(hero, computed.heroStates.get(hero.id), series))
        .join('');

      sectionsHtml.push(`
        <section class="attr-section attr-section-${attrKey}">
          <div class="attr-section-header">
            <h3 class="attr-section-title">
              <span class="attribute-icon" aria-hidden="true"></span>
              <span>${ATTR_META[attrKey].label}</span>
            </h3>
            <span class="attr-section-count">${availInAttr} / ${allInAttr.length}</span>
          </div>
          <div class="hero-grid">${cardsHtml}</div>
        </section>
      `);
    }

    if (sectionsHtml.length === 0) {
      el.heroPoolContainer.innerHTML =
        `<div class="empty-state">No heroes match your current search or filter.</div>`;
    } else {
      el.heroPoolContainer.innerHTML = sectionsHtml.join('');
    }
  }

  function buildHeroCardHtml(hero, st, series) {
    const attrKey = normalizeHeroAttr(hero.attr);
    const initials = getInitials(hero.name);
    const classes = ['hero-card', `attr-${attrKey}`];

    let badgeHtml = '';
    let tooltipParts = [hero.name, ATTR_META[attrKey].label];

    if (st.status === 'available') {
      classes.push('is-available');
      if (st.unlockedBackFrom) {
        classes.push('is-unlocked-back');
        badgeHtml = `<span class="hero-badge badge-back">BACK</span>`;
        tooltipParts.push(`Unlocked back from G${st.unlockedBackFrom}`);
      }
    } else {
      classes.push(st.source === 'history' ? 'is-locked' : 'is-current');
      const gTag = st.gameNumber ? ` G${st.gameNumber}` : '';
      if (st.status === 'ban') {
        classes.push('is-banned');
        badgeHtml = `<span class="hero-badge badge-ban">BAN${gTag}</span>`;
        tooltipParts.push(`Banned${gTag}`);
      } else if (st.status === 'radiant') {
        classes.push('is-radiant', 'is-picked');
        badgeHtml = `<span class="hero-badge badge-radiant">${escapeHtml(series.teamA.slice(0, 8).toUpperCase())}${gTag}</span>`;
        tooltipParts.push(`Picked by ${series.teamA}${gTag}`);
      } else if (st.status === 'dire') {
        classes.push('is-dire', 'is-picked');
        badgeHtml = `<span class="hero-badge badge-dire">${escapeHtml(series.teamB.slice(0, 8).toUpperCase())}${gTag}</span>`;
        tooltipParts.push(`Picked by ${series.teamB}${gTag}`);
      } else {
        classes.push('is-played', 'is-picked');
        badgeHtml = `<span class="hero-badge badge-played">PLAYED${gTag}</span>`;
        tooltipParts.push(`Played${gTag}`);
      }
      if (st.note) tooltipParts.push(`Note: ${st.note}`);
    }

    const overlayHtml =
      st.status !== 'available'
        ? `<div class="hero-status-overlay" aria-hidden="true"></div>`
        : '';

    return `
      <button type="button" class="${classes.join(' ')}" data-hero-id="${hero.id}" title="${escapeHtml(tooltipParts.join(' • '))}">
        <div class="hero-card-media">
          <img class="hero-img" src="${escapeHtml(hero.img)}" alt="${escapeHtml(hero.name)}" loading="lazy" decoding="async" />
          <div class="hero-monogram monogram-${attrKey}" hidden>${escapeHtml(initials)}</div>
          ${overlayHtml}
          ${badgeHtml ? `<div class="hero-badges">${badgeHtml}</div>` : ''}
        </div>
        <div class="hero-name">${escapeHtml(hero.name)}</div>
      </button>
    `;
  }

  function renderRoster(team, name, marks) {
    const picks = marks.filter((item) => item.status === team);
    const slots = picks.map(({ hero }) => `
      <div class="pick-slot" data-hero-id="${hero.id}">
        <button class="inspect-pick" title="Inspect ${escapeHtml(hero.name)}">
          <img src="${escapeHtml(hero.img)}" alt="" />
          <span>${escapeHtml(hero.name)}</span>
        </button>
        <button data-action="remove-current" data-hero-id="${hero.id}" aria-label="Remove ${escapeHtml(hero.name)}">×</button>
      </div>`);
    // General mode permits extra picks. Keep them visible in additional rows.
    while (slots.length < 5) {
      slots.push(`<button class="empty-slot" data-pick-team="${team}" title="Pick for ${escapeHtml(name)}" aria-label="Pick for ${escapeHtml(name)}">+</button>`);
    }
    return `
      <section class="roster roster-${team}">
        <h3>
          <svg class="ui-icon" aria-hidden="true"><use href="#i-${team}"/></svg>
          <span>${escapeHtml(name)}</span>
          <small>${picks.length} / 5</small>
        </h3>
        <div class="pick-slots">${slots.join('')}</div>
      </section>`;
  }

  function updateMobileDraftLabel() {
    const expanded = el.toggleDraft.getAttribute('aria-expanded') === 'true';
    el.mobileDraftLabel.textContent = expanded ? 'Back to hero pool' : el.toggleDraft.dataset.summary;
  }

  function renderSidebar(series, computed) {
    // Banned list
    if (el.bannedSectionCount) {
      el.bannedSectionCount.textContent = String(computed.banned.length);
    }
    if (el.bannedList) {
      if (computed.banned.length === 0) {
        el.bannedList.innerHTML = `<div class="empty-state">No heroes banned yet.</div>`;
      } else {
        el.bannedList.innerHTML = computed.banned
          .map((item) => buildRecordItemHtml(item, series))
          .join('');
      }
    }

    // Picked / Played list
    if (el.pickedSectionCount) {
      el.pickedSectionCount.textContent = String(computed.picked.length);
    }
    if (el.pickedList) {
      if (computed.picked.length === 0) {
        el.pickedList.innerHTML = `<div class="empty-state">No heroes picked or played yet.</div>`;
      } else {
        el.pickedList.innerHTML = computed.picked
          .map((item) => buildRecordItemHtml(item, series))
          .join('');
      }
    }

    // Current Game Draft Tray
    const { currentBans, currentPicks } = computed.counts;
    el.toggleDraft.dataset.summary = `Game ${series.currentGame} draft · ${currentPicks} ${currentPicks === 1 ? 'pick' : 'picks'} · ${currentBans} ${currentBans === 1 ? 'ban' : 'bans'}`;
    updateMobileDraftLabel();

    const general = el.draftMode.value === 'general';
    const rosters = general
      ? renderRoster('radiant', series.teamA, computed.currentMarksList) +
        renderRoster('dire', series.teamB, computed.currentMarksList)
      : '';
    const chips = computed.currentMarksList
      .filter(({ status }) => !general || (status !== 'radiant' && status !== 'dire'))
      .map((item) => {
        const attrKey = normalizeHeroAttr(item.hero.attr);
        const initials = getInitials(item.hero.name);
        const roleLabel =
          item.status === 'ban'
            ? 'BAN'
            : item.status === 'radiant'
            ? series.teamA
            : item.status === 'dire'
            ? series.teamB
            : 'PLAYED';
        return `
          <div class="tray-chip chip-${item.status}" data-hero-id="${item.hero.id}" title="${escapeHtml(item.hero.name + ' • ' + roleLabel + (item.note ? ' • ' + item.note : ''))}">
            <img class="tray-chip-icon" src="${escapeHtml(item.hero.icon)}" alt="" loading="lazy" />
            <span class="mini-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</span>
            <span class="tray-chip-name">${escapeHtml(item.hero.name)}</span>
            <span class="tray-chip-role">${escapeHtml(roleLabel)}</span>
            <button type="button" class="tray-chip-remove" data-action="remove-current" data-hero-id="${item.hero.id}" aria-label="Remove ${escapeHtml(item.hero.name)}">×</button>
          </div>
        `;
      })
      .join('');
    el.currentGameTray.innerHTML = rosters + (chips ? `<div class="tray-chips">${chips}</div>` : '');
  }

  function buildRecordItemHtml(item, series) {
    const { hero, status, gameNumber, source, note } = item;
    const attrKey = normalizeHeroAttr(hero.attr);
    const initials = getInitials(hero.name);
    const tagLabel =
      status === 'ban'
        ? source === 'current'
          ? 'Current'
          : 'Locked'
        : status === 'radiant'
        ? series.teamA
        : status === 'dire'
        ? series.teamB
        : 'Played';

    return `
      <div class="record-item status-${status}" data-hero-id="${hero.id}">
        <img class="record-icon" src="${escapeHtml(hero.icon)}" alt="" loading="lazy" />
        <div class="record-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</div>
        <div class="record-info">
          <div class="record-top">
            <span class="record-name">${escapeHtml(hero.name)}</span>
            <span class="record-game-badge">G${gameNumber || series.currentGame}</span>
            <span class="record-tag tag-${status}">${escapeHtml(tagLabel)}</span>
          </div>
          ${note ? `<div class="record-note">${escapeHtml(note)}</div>` : ''}
        </div>
        <button type="button" class="record-unlock-btn" data-action="unlock" data-hero-id="${hero.id}" title="Unlock / return ${escapeHtml(hero.name)} to remaining pool" aria-label="Unlock ${escapeHtml(hero.name)}">×</button>
      </div>
    `;
  }

  function renderListsView(series, computed) {
    // Banned column
    el.listBanCount.textContent = String(computed.banned.length);
    if (computed.banned.length === 0) {
      el.listBannedContent.innerHTML = `<div class="empty-state">No heroes banned yet.</div>`;
    } else {
      el.listBannedContent.innerHTML = computed.banned
        .map((item) => buildCleanListItemHtml(item, series))
        .join('');
    }

    // Picked column
    el.listPickedCount.textContent = String(computed.picked.length);
    if (computed.picked.length === 0) {
      el.listPickedContent.innerHTML = `<div class="empty-state">No heroes picked or played yet.</div>`;
    } else {
      el.listPickedContent.innerHTML = computed.picked
        .map((item) => buildCleanListItemHtml(item, series))
        .join('');
    }

    // Remaining column
    el.listLeftCount.textContent = `${computed.counts.left} / ${computed.counts.total}`;
    const q = ui.listSearchQuery.trim().toLowerCase();
    const filteredLeft = computed.available.filter(({ hero }) => {
      if (!q) return true;
      return hero.name.toLowerCase().includes(q) || hero.slug.toLowerCase().includes(q);
    });

    if (filteredLeft.length === 0) {
      el.listLeftContent.innerHTML = `<div class="empty-state">No remaining heroes match your filter.</div>`;
    } else {
      el.listLeftContent.innerHTML = filteredLeft
        .map(({ hero, state }) => {
          const attrKey = normalizeHeroAttr(hero.attr);
          const initials = getInitials(hero.name);
          const backBadge = state.unlockedBackFrom
            ? `<span class="hero-badge badge-back">BACK</span>`
            : '';
          return `
            <button type="button" class="clean-list-chip attr-${attrKey}${state.unlockedBackFrom ? ' is-unlocked-back' : ''}" data-hero-id="${hero.id}">
              <img class="mini-icon" src="${escapeHtml(hero.icon)}" alt="" loading="lazy" />
              <span class="mini-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</span>
              <span class="clean-chip-name">${escapeHtml(hero.name)}</span>
              <span class="clean-chip-attr attr-${attrKey}">${ATTR_META[attrKey].short}</span>
              ${backBadge}
            </button>
          `;
        })
        .join('');
    }
  }

  function buildCleanListItemHtml(item, series) {
    const { hero, status, gameNumber, note } = item;
    const attrKey = normalizeHeroAttr(hero.attr);
    const initials = getInitials(hero.name);
    const label = statusDisplayLabel(status, series);
    return `
      <div class="clean-list-item status-${status}" data-hero-id="${hero.id}">
        <img class="mini-icon" src="${escapeHtml(hero.icon)}" alt="" loading="lazy" />
        <span class="mini-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</span>
        <div class="clean-item-main">
          <span class="clean-item-name">${escapeHtml(hero.name)}</span>
          ${note ? `<span class="clean-item-note">${escapeHtml(note)}</span>` : ''}
        </div>
        <span class="record-tag tag-${status}">${escapeHtml(label)}</span>
        <span class="record-game-badge">G${gameNumber || series.currentGame}</span>
      </div>
    `;
  }

  function renderHistoryView(series, computed) {
    const totalGames = series.history.length;
    let teamAWins = 0;
    let teamBWins = 0;
    let draws = 0;
    for (const g of series.history) {
      if (g.winner === 'radiant') teamAWins++;
      else if (g.winner === 'dire') teamBWins++;
      else draws++;
    }

    el.historySummaryStats.innerHTML = `
      <span class="history-stat-pill">${totalGames} ${totalGames === 1 ? 'Game' : 'Games'}</span>
      <span class="history-stat-pill stat-radiant">${escapeHtml(series.teamA)}: ${teamAWins}</span>
      <span class="history-stat-pill stat-dire">${escapeHtml(series.teamB)}: ${teamBWins}</span>
      ${draws > 0 ? `<span class="history-stat-pill">${draws} Draw/None</span>` : ''}
    `;

    if (totalGames === 0) {
      el.historyContainer.innerHTML =
        `<div class="empty-state">No completed games yet. Finish a game from the Draft Board to save its record.</div>`;
      return;
    }

    const releasedSet = new Set(computed.releasedGames);
    const reversed = [...series.history].sort((a, b) => b.gameNumber - a.gameNumber);

    el.historyContainer.innerHTML = reversed
      .map((game) => {
        const isReleased = releasedSet.has(game.gameNumber);
        const winnerBadge =
          game.winner === 'radiant'
            ? `<span class="winner-badge winner-radiant">${escapeHtml(series.teamA)} Win</span>`
            : game.winner === 'dire'
            ? `<span class="winner-badge winner-dire">${escapeHtml(series.teamB)} Win</span>`
            : `<span class="winner-badge winner-none">No Winner</span>`;

        const lockBadge = isReleased
          ? `<span class="record-tag tag-released">Released (Bo5)</span>`
          : `<span class="record-tag tag-locked">Active Lock</span>`;

        let priorityBadge = '';
        if (game.lastPick === 'radiant' || game.lastPick === 'dire') {
          const lpName = game.lastPick === 'radiant' ? series.teamA : series.teamB;
          const fpName = game.lastPick === 'radiant' ? series.teamB : series.teamA;
          priorityBadge = `<span class="history-priority-badge priority-${game.lastPick}" title="${escapeHtml(`First Pick: ${fpName} • Last Pick: ${lpName}`)}">Last Pick: ${escapeHtml(lpName)}</span>`;
        }

        const buildMiniSection = (title, entries, cls) => {
          if (!entries || entries.length === 0) return '';
          const items = entries
            .map((e) => {
              const hero = HERO_MAP.get(Number(e.heroId));
              if (!hero) return '';
              const attrKey = normalizeHeroAttr(hero.attr);
              const initials = getInitials(hero.name);
              const tip = e.note ? `${hero.name} — ${e.note}` : hero.name;
              return `
                <button type="button" class="history-mini-hero ${cls}" data-hero-id="${hero.id}" title="${escapeHtml(tip)}">
                  <img class="mini-icon" src="${escapeHtml(hero.icon)}" alt="${escapeHtml(hero.name)}" loading="lazy" />
                  <span class="mini-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</span>
                  <span class="history-mini-name">${escapeHtml(hero.name)}</span>
                </button>
              `;
            })
            .join('');
          return `
            <div class="history-group">
              <div class="history-group-label">${escapeHtml(title)} <span class="history-group-count">(${entries.length})</span></div>
              <div class="history-mini-list">${items}</div>
            </div>
          `;
        };

        const banNote = !series.lockBans ? 'Bans (Fearless — not locked)' : 'Bans';
        const sections = [
          buildMiniSection(banNote, game.bans, 'mini-ban'),
          buildMiniSection(`${series.teamA} Picks`, game.radiant, 'mini-radiant'),
          buildMiniSection(`${series.teamB} Picks`, game.dire, 'mini-dire'),
          buildMiniSection('Played (General)', game.played, 'mini-played'),
        ]
          .filter(Boolean)
          .join('');

        return `
          <article class="history-card${isReleased ? ' is-released' : ''}">
            <div class="history-card-header">
              <div class="history-card-title-row">
                <h3 class="history-card-title">Game ${game.gameNumber}</h3>
                ${winnerBadge}
                ${priorityBadge}
                ${lockBadge}
              </div>
              <div class="history-card-actions">
                <span class="history-timestamp">${escapeHtml(formatTimestamp(game.finishedAt))}</span>
                <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete-game" data-game-number="${game.gameNumber}">Delete Game</button>
              </div>
            </div>
            ${game.notes ? `<p class="history-notes">${escapeHtml(game.notes)}</p>` : ''}
            <div class="history-sections">
              ${sections || `<div class="empty-state">No heroes were logged in this game.</div>`}
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderViewTabs() {
    el.viewTabs.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === ui.activeView);
      btn.setAttribute('aria-pressed', String(btn.dataset.view === ui.activeView));
    });
    el.viewBoard.classList.toggle('active', ui.activeView === 'board');
    el.viewLists.classList.toggle('active', ui.activeView === 'lists');
    el.viewHistory.classList.toggle('active', ui.activeView === 'history');
  }

  // -------------------------------------------------------------------------
  // Mutations & Actions
  // -------------------------------------------------------------------------

  function handleSessionIntercept(payload) {
    if (!LS || !LS.isActive()) return false;
    const series = getActiveSeries();
    if (!series) return true;

    if (LS.isSpectator()) {
      showToast('Spectator mode — read-only live view', 'error');
      return true;
    }

    if (payload.type === 'cm_pick') {
      const step = payload.activeStep;
      if (step && !LS.canActForTeam(step.actingTeam)) {
        const actorName = step.actingTeam === 'dire' ? series.teamB : series.teamA;
        showToast(`It's ${actorName}'s turn (${step.action.toUpperCase()})!`, 'error');
        return true;
      }
      if (LS.isClient()) {
        LS.sendIntent({ type: 'HERO_CLICK', heroId: payload.heroId, shiftKey: false });
        return true;
      }
      return false;
    }

    if (payload.type === 'auction_preban') {
      if (!LS.canControlAdmin()) {
        LS.notifyAdminOnly('Pre-Ban Mode');
        return true;
      }
      if (LS.isClient()) {
        LS.sendIntent({ type: 'HERO_CLICK', heroId: payload.heroId, shiftKey: false });
        return true;
      }
      return false;
    }

    if (payload.type === 'auction_nominate') {
      if (LS.isClient()) {
        LS.sendIntent({ type: 'AUCTION_NOMINATE', heroId: payload.heroId });
        return true;
      }
      return false;
    }

    if (payload.type === 'auction_random') {
      if (LS.isClient()) {
        LS.sendIntent({ type: 'AUCTION_RANDOM' });
        return true;
      }
      return false;
    }

    if (payload.type === 'auction_bid') {
      if (!LS.canActForTeam(payload.team)) {
        const cap = LS.getCaptainTeam();
        const myTeamName = cap === 'dire' ? series.teamB : series.teamA;
        showToast(`You can only bid for ${myTeamName}!`, 'error');
        return true;
      }
      if (LS.isClient()) {
        LS.sendIntent({ type: 'AUCTION_BID', team: payload.team, amount: payload.amount });
        return true;
      }
      return false;
    }

    if (payload.type === 'cm_action') {
      const allowCaptains = payload.action === 'timer_toggle';
      if (!allowCaptains && !LS.canControlAdmin()) {
        LS.notifyAdminOnly("Captain's Mode controls");
        return true;
      }
      if (LS.isClient()) {
        if (payload.action === 'reset') {
          const ok = window.confirm('Reset all current draft steps (keeps prior match history intact)?');
          if (!ok) return true;
        }
        LS.sendIntent({ type: 'CM_ACTION', action: payload.action, payload: payload.payload });
        return true;
      }
      return false;
    }

    if (payload.type === 'auction_action') {
      const allowCaptains = payload.action === 'timer_toggle';
      if (!allowCaptains && !LS.canControlAdmin()) {
        LS.notifyAdminOnly('Auction controls');
        return true;
      }
      if (LS.isClient()) {
        if (payload.action === 'reset') {
          const ok = window.confirm('Reset current auction bids and sold heroes (keeps prior match history intact)?');
          if (!ok) return true;
        }
        LS.sendIntent({
          type: 'AUCTION_ACTION',
          action: payload.action,
          heroId: payload.heroId,
          payload: payload.payload,
        });
        return true;
      }
      return false;
    }

    return false;
  }

  function getDraftModeContext() {
    return {
      heroMap: HERO_MAP,
      pushUndo,
      saveState,
      renderAll,
      showToast,
      openHeroModal,
      sessionIntercept: handleSessionIntercept,
      onTimerSync: () => {
        if (LS && LS.isHost()) LS.broadcastTimer();
      },
    };
  }

  function canUseGeneralBrush(series, brush, heroId, rejectFn) {
    if (!LS || !LS.isActive()) return true;
    const notify = rejectFn || ((msg) => showToast(msg, 'error'));
    if (LS.isSpectator()) {
      notify('Spectator mode — read-only live view');
      return false;
    }
    const cap = LS.getCaptainTeam();
    if (cap) {
      if (brush !== 'ban' && brush !== cap) {
        const myTeamName = cap === 'dire' ? series.teamB : series.teamA;
        notify(`You are ${myTeamName} Captain — pick ${myTeamName} or Ban.`);
        return false;
      }
      const existing = series.currentMarks[heroId];
      if (existing && existing.status !== 'ban' && existing.status !== cap) {
        notify("Only Host / Admin can modify the other team's pick.");
        return false;
      }
    }
    return true;
  }

  function applyGeneralBrushMutation(series, heroId, brush) {
    const hero = HERO_MAP.get(heroId);
    if (!hero) return false;
    pushUndo(series);

    const existing = series.currentMarks[heroId];
    if (existing && existing.status === brush) {
      delete series.currentMarks[heroId];
      saveState();
      renderAll();
      showToast(`Removed ${hero.name} from Game ${series.currentGame}`);
      return true;
    }

    series.currentMarks[heroId] = {
      status: brush,
      note: existing ? existing.note || '' : '',
      ts: Date.now(),
      gameNumber: series.currentGame,
    };
    if (series.manualUnlocks && series.manualUnlocks[heroId]) {
      delete series.manualUnlocks[heroId];
    }

    saveState();
    renderAll();

    const actionWord =
      brush === 'ban'
        ? `Banned ${hero.name}`
        : brush === 'radiant'
        ? `${series.teamA} picked ${hero.name}`
        : brush === 'dire'
        ? `${series.teamB} picked ${hero.name}`
        : `Marked ${hero.name} played`;
    showToast(actionWord);
    return true;
  }

  function applyBrushToHero(heroId) {
    const series = getActiveSeries();
    if (!series) return;
    const hero = HERO_MAP.get(heroId);
    if (!hero) return;

    const computed = computeHeroStates(series);
    if (DM && series.draftMode && series.draftMode !== 'general') {
      if (typeof DM.isPaused === 'function' && DM.isPaused()) {
        showToast('Draft is paused — resume to continue.', 'info');
        return;
      }
      DM.handlePoolHeroClick(heroId, series, computed, getDraftModeContext());
      if (series.draftMode === 'auction' && series.auction?.activeHeroId === heroId && el.toggleDraft.offsetWidth) {
        el.toggleDraft.click();
        el.draftStage.querySelector('.auction-block.is-live')?.scrollIntoView({ block: 'start' });
      }
      return;
    }

    const st = computed.heroStates.get(heroId);

    // Clicking a hero locked from a prior completed game opens inspect modal
    if (st.source === 'history') {
      openHeroModal(heroId);
      return;
    }

    if (!canUseGeneralBrush(series, ui.activeBrush, heroId)) {
      return;
    }

    if (LS && LS.isClient()) {
      LS.sendIntent({
        type: 'HERO_CLICK',
        heroId,
        shiftKey: false,
        generalBrush: ui.activeBrush,
      });
      return;
    }

    applyGeneralBrushMutation(series, heroId, ui.activeBrush);
  }

  function unlockHero(heroId) {
    if (LS && LS.isActive()) {
      if (!LS.canControlAdmin()) {
        LS.notifyAdminOnly('Unlocking heroes');
        return;
      }
      if (LS.isClient()) {
        LS.sendIntent({ type: 'SERIES_ACTION', action: 'unlock_hero', payload: { heroId } });
        return;
      }
    }
    const series = getActiveSeries();
    if (!series) return;
    const hero = HERO_MAP.get(heroId);
    if (!hero) return;

    const computed = computeHeroStates(series);
    const st = computed.heroStates.get(heroId);

    if (st.status === 'available' && !series.currentMarks[heroId]) {
      return;
    }

    pushUndo(series);

    if (series.currentMarks[heroId]) {
      delete series.currentMarks[heroId];
    }
    if (DM) {
      DM.onHeroUnlocked(series, heroId);
    }
    if (st.source === 'history') {
      if (!series.manualUnlocks) series.manualUnlocks = {};
      series.manualUnlocks[heroId] = true;
    }

    saveState();
    renderAll();
    showToast(`Unlocked ${hero.name} back to remaining pool`, 'success');
  }

  function removeHeroFromHistoryGame(game, heroId) {
    for (const key of ['bans', 'radiant', 'dire', 'played']) {
      if (Array.isArray(game[key])) {
        game[key] = game[key].filter((e) => Number(e.heroId) !== heroId);
      }
    }
  }

  function saveHeroModalAction(status) {
    const series = getActiveSeries();
    const heroId = ui.modalHeroId;
    if (!series || heroId === null) return;
    const hero = HERO_MAP.get(heroId);
    if (!hero) return;

    const parsedGame = parseInt(el.heroModalGame.value, 10);
    const targetGame =
      Number.isFinite(parsedGame) && parsedGame >= 1 ? parsedGame : series.currentGame;
    const note = el.heroModalNote.value.trim();

    if (LS && LS.isActive()) {
      if (!LS.canControlAdmin()) {
        LS.notifyAdminOnly('Editing hero records');
        return;
      }
      if (LS.isClient()) {
        LS.sendIntent({
          type: 'SERIES_ACTION',
          action: 'modal_action',
          payload: { heroId, status, targetGame, note },
        });
        closeHeroModal();
        return;
      }
    }

    pushUndo(series);

    if (series.manualUnlocks && series.manualUnlocks[heroId]) {
      delete series.manualUnlocks[heroId];
    }

    const matchingHistoryGame =
      targetGame !== series.currentGame
        ? series.history.find((g) => g.gameNumber === targetGame)
        : null;

    if (matchingHistoryGame) {
      // Moving or editing hero directly in an existing completed game record
      delete series.currentMarks[heroId];
      if (DM) DM.onHeroUnlocked(series, heroId);
      removeHeroFromHistoryGame(matchingHistoryGame, heroId);
      const bucket = status === 'ban' ? 'bans' : status;
      matchingHistoryGame[bucket].push({ heroId, note });
    } else {
      // Save into active currentMarks with the specified Game #
      series.currentMarks[heroId] = {
        status,
        note,
        ts: Date.now(),
        gameNumber: targetGame,
      };
    }

    saveState();
    closeHeroModal();
    renderAll();
    showToast(`${hero.name} → ${statusDisplayLabel(status, series)} (G${targetGame})`, 'success');
  }

  function deleteHistoryGame(gameNumber) {
    if (LS && LS.isActive() && !LS.canControlAdmin()) {
      LS.notifyAdminOnly('Deleting games');
      return;
    }
    const series = getActiveSeries();
    if (!series) return;
    const game = series.history.find((g) => g.gameNumber === gameNumber);
    if (!game) return;

    const confirmed = window.confirm(
      `Delete Game ${gameNumber} from "${series.name}" history? This can be undone with Undo.`
    );
    if (!confirmed) return;

    if (LS && LS.isClient()) {
      LS.sendIntent({ type: 'SERIES_ACTION', action: 'delete_game', payload: { gameNumber } });
      return;
    }

    pushUndo(series);
    series.history = series.history.filter((g) => g.gameNumber !== gameNumber);
    const maxGame = series.history.reduce((m, g) => Math.max(m, g.gameNumber), 0);
    series.currentGame = Math.max(1, maxGame + 1);

    saveState();
    renderAll();
    showToast(`Deleted Game ${gameNumber}`);
  }

  // -------------------------------------------------------------------------
  // Modals
  // -------------------------------------------------------------------------

  function openHeroModal(heroId) {
    const series = getActiveSeries();
    const hero = HERO_MAP.get(Number(heroId));
    if (!series || !hero) return;

    const computed = computeHeroStates(series);
    const st = computed.heroStates.get(hero.id);
    const attrKey = normalizeHeroAttr(hero.attr);

    ui.modalHeroId = hero.id;

    el.heroModalImg.dataset.fallbackApplied = '';
    el.heroModalImg.style.display = '';
    el.heroModalImg.src = hero.img;
    el.heroModalImg.alt = hero.name;

    el.heroModalTitle.textContent = hero.name;
    const stars = '★'.repeat(hero.complexity || 1) + '☆'.repeat(Math.max(0, 3 - (hero.complexity || 1)));
    el.heroModalMeta.textContent = `${ATTR_META[attrKey].label} • Complexity ${stars}`;

    if (st.status === 'available') {
      if (st.unlockedBackFrom) {
        el.heroModalStatus.textContent = `Available — unlocked back from Game ${st.unlockedBackFrom} (BLAST rolling release).`;
        el.heroModalStatus.className = 'modal-status-box is-unlocked-back';
      } else if (st.manuallyUnlockedFrom) {
        el.heroModalStatus.textContent = `Available — manually unlocked from Game ${st.manuallyUnlockedFrom}.`;
        el.heroModalStatus.className = 'modal-status-box';
      } else {
        el.heroModalStatus.textContent = 'Available in remaining hero pool.';
        el.heroModalStatus.className = 'modal-status-box';
      }
      el.modalUnlockBtn.disabled = true;
    } else {
      const originLabel = st.source === 'history' ? 'locked from history' : 'current game draft';
      el.heroModalStatus.textContent = `${statusDisplayLabel(st.status, series)} in Game ${st.gameNumber || series.currentGame} (${originLabel}).`;
      el.heroModalStatus.className = `modal-status-box status-${st.status}`;
      el.modalUnlockBtn.disabled = false;
    }

    el.heroModalGame.value = String(st.gameNumber || series.currentGame);
    el.heroModalNote.value = st.note || '';
    el.modalRadiantBtn.textContent = `Pick ${series.teamA}`;
    el.modalDireBtn.textContent = `Pick ${series.teamB}`;

    el.heroModal.hidden = false;
  }

  function closeHeroModal() {
    el.heroModal.hidden = true;
    ui.modalHeroId = null;
  }

  function openFinishGameModal() {
    const series = getActiveSeries();
    if (!series) return;
    const computed = computeHeroStates(series);

    el.finishGameTitle.textContent = `Finish Game ${series.currentGame} & Save Record`;
    el.winnerRadiantBtn.textContent = series.teamA;
    el.winnerDireBtn.textContent = series.teamB;
    if (el.finishLastPickRadiant) el.finishLastPickRadiant.textContent = series.teamA;
    if (el.finishLastPickDire) el.finishLastPickDire.textContent = series.teamB;
    el.finishGameNotes.value = '';
    ui.finishWinner = 'radiant';
    updateWinnerSegmented();
    if (series.draftMode === 'captains' || series.draftMode === 'reverse_captains') {
      const cmFp = series.cm && series.cm.firstPick === 'dire' ? 'dire' : 'radiant';
      ui.finishLastPick = cmFp === 'dire' ? 'radiant' : 'dire';
    } else {
      ui.finishLastPick = ['radiant', 'dire'].includes(series.lastPickTeam) ? series.lastPickTeam : 'none';
    }
    updateFinishLastPickSegmented();

    const groups = {
      ban: [],
      radiant: [],
      dire: [],
      played: [],
    };
    for (const item of computed.currentMarksList) {
      groups[item.status].push(item.hero.name);
    }

    const row = (label, names, cls) =>
      names.length
        ? `<div class="preview-row ${cls}"><span class="preview-label">${escapeHtml(label)} (${names.length}):</span> <span class="preview-names">${escapeHtml(names.join(', '))}</span></div>`
        : '';

    const html = [
      row('Bans', groups.ban, 'preview-ban'),
      row(`${series.teamA} Picks`, groups.radiant, 'preview-radiant'),
      row(`${series.teamB} Picks`, groups.dire, 'preview-dire'),
      row('Played (General)', groups.played, 'preview-played'),
    ]
      .filter(Boolean)
      .join('');

    el.finishGamePreview.innerHTML =
      html ||
      `<div class="empty-state">No picks or bans marked for Game ${series.currentGame} yet. You can still save an empty game log.</div>`;

    el.finishGameModal.hidden = false;
  }

  function closeFinishGameModal() {
    el.finishGameModal.hidden = true;
  }

  function updateWinnerSegmented() {
    el.winnerSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.winner === ui.finishWinner);
      btn.setAttribute('aria-pressed', String(btn.dataset.winner === ui.finishWinner));
    });
  }

  function updateFinishLastPickSegmented() {
    if (!el.finishLastPickSegmented) return;
    el.finishLastPickSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lastPick === ui.finishLastPick);
      btn.setAttribute('aria-pressed', String(btn.dataset.lastPick === ui.finishLastPick));
    });
  }

  function confirmFinishGame() {
    if (LS && LS.isActive()) {
      if (!LS.canControlAdmin()) {
        LS.notifyAdminOnly('Finishing a game');
        return;
      }
      if (LS.isClient()) {
        LS.sendIntent({
          type: 'SERIES_ACTION',
          action: 'finish_game',
          payload: {
            winner: ui.finishWinner,
            lastPick: ui.finishLastPick,
            notes: el.finishGameNotes.value.trim(),
          },
        });
        closeFinishGameModal();
        return;
      }
    }
    const series = getActiveSeries();
    if (!series) return;

    pushUndo(series);

    const bans = [];
    const radiant = [];
    const dire = [];
    const played = [];

    for (const [rawId, mark] of Object.entries(series.currentMarks)) {
      const heroId = Number(rawId);
      if (!HERO_MAP.has(heroId)) continue;
      const entry = { heroId, note: mark.note || '' };
      if (mark.status === 'ban') bans.push(entry);
      else if (mark.status === 'radiant') radiant.push(entry);
      else if (mark.status === 'dire') dire.push(entry);
      else played.push(entry);
    }

    const gameNumber = series.currentGame;
    const lastPick = ['radiant', 'dire'].includes(ui.finishLastPick) ? ui.finishLastPick : 'none';
    const firstPick = lastPick === 'radiant' ? 'dire' : lastPick === 'dire' ? 'radiant' : 'none';
    const record = {
      gameNumber,
      finishedAt: new Date().toISOString(),
      winner: ui.finishWinner,
      firstPick,
      lastPick,
      notes: el.finishGameNotes.value.trim(),
      bans,
      radiant,
      dire,
      played,
    };

    // If same gameNumber already existed in history, replace cleanly
    const existingIdx = series.history.findIndex((g) => g.gameNumber === gameNumber);
    if (existingIdx !== -1) series.history[existingIdx] = record;
    else series.history.push(record);
    series.history.sort((a, b) => a.gameNumber - b.gameNumber);

    const maxHistoryGame = series.history.reduce((m, g) => Math.max(m, g.gameNumber), 0);
    series.currentGame = maxHistoryGame + 1;
    series.currentMarks = {};
    series.lastPickTeam = 'none';
    if (DM) DM.resetForNextGame(series);

    saveState();
    closeFinishGameModal();
    renderAll();

    const after = computeHeroStates(series);
    if (series.mode === 'bo5' && after.releasedGames.includes(series.currentGame - 3)) {
      const releasedFrom = series.currentGame - 3;
      const count = after.unlockedBackIds.size;
      showToast(
        `Saved Game ${gameNumber}! Game ${series.currentGame} unlocked ${count} heroes back from G${releasedFrom}!`,
        'success'
      );
    } else {
      showToast(`Saved Game ${gameNumber} — now drafting Game ${series.currentGame}`, 'success');
    }
  }

  function deleteCurrentSeries() {
    if (LS && LS.isActive()) {
      showToast('Leave the live session before deleting a saved series.', 'error');
      return;
    }
    const series = getActiveSeries();
    if (!series) return;
    const isLast = appState.series.length <= 1;
    const msg = isLast
      ? `Delete "${series.name}"? Since it's your only saved series, a fresh empty lobby will be created.`
      : `Delete "${series.name}" and all its saved match history? This cannot be undone.`;
    if (!window.confirm(msg)) return;

    if (DM) DM.stopTimer();
    undoStacks.delete(series.id);

    if (isLast) {
      const fresh = createSeries({ name: formatDefaultSeriesName() });
      appState.series = [fresh];
      appState.activeSeriesId = fresh.id;
    } else {
      appState.series = appState.series.filter((s) => s.id !== series.id);
      appState.activeSeriesId = appState.series[0].id;
    }

    saveState();
    renderAll();
    showToast(`Deleted "${series.name}"`, 'success');
  }

  function clearAllSavedData() {
    if (LS && LS.isActive()) {
      showToast('Leave the live session before clearing all saved data.', 'error');
      return;
    }
    const count = appState.series.length;
    const ok = window.confirm(
      `Clear ALL ${count} saved lobby series, match history, and draft data from this browser? This cannot be undone.`
    );
    if (!ok) return;

    if (DM) DM.stopTimer();
    undoStacks.clear();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {
      // Ignore storage errors
    }

    const fresh = createSeries({ name: formatDefaultSeriesName() });
    appState = {
      activeSeriesId: fresh.id,
      series: [fresh],
    };
    saveState();
    renderAll();
    showToast('Cleared all saved lobby data', 'success');
  }

  function openSeriesModal(mode) {
    const series = getActiveSeries();
    ui.seriesModalMode = mode;

    if (mode === 'create') {
      el.seriesModalTitle.textContent = 'New Lobby Series';
      el.seriesModalSave.textContent = 'Create Series';
      el.seriesNameGroup.hidden = false;
      el.seriesNameInput.value = formatDefaultSeriesName();
      el.teamAInput.value = 'Radiant';
      el.teamBInput.value = 'Dire';
    } else {
      el.seriesModalTitle.textContent = 'Rename Series & Teams';
      el.seriesModalSave.textContent = 'Save Changes';
      el.seriesNameGroup.hidden = false;
      el.seriesNameInput.value = series ? series.name : '';
      el.teamAInput.value = series ? series.teamA : 'Radiant';
      el.teamBInput.value = series ? series.teamB : 'Dire';
    }

    el.seriesModal.hidden = false;
    setTimeout(() => {
      if (mode === 'create') el.seriesNameInput.select();
      else el.teamAInput.select();
    }, 10);
  }

  function closeSeriesModal() {
    el.seriesModal.hidden = true;
  }

  function saveSeriesModal() {
    const name = el.seriesNameInput.value.trim();
    const teamA = el.teamAInput.value.trim() || 'Radiant';
    const teamB = el.teamBInput.value.trim() || 'Dire';

    if (ui.seriesModalMode === 'create') {
      const newSeries = createSeries({
        name: name || formatDefaultSeriesName(),
        teamA,
        teamB,
      });
      appState.series.push(newSeries);
      appState.activeSeriesId = newSeries.id;
      saveState();
      closeSeriesModal();
      renderAll();
      showToast(`Created series "${newSeries.name}"`, 'success');
    } else {
      if (LS && LS.isActive()) {
        if (!LS.canControlAdmin()) {
          LS.notifyAdminOnly('Renaming teams');
          return;
        }
        if (LS.isClient()) {
          LS.sendIntent({
            type: 'SERIES_ACTION',
            action: 'rename_teams',
            payload: { name, teamA, teamB },
          });
          closeSeriesModal();
          return;
        }
      }
      const series = getActiveSeries();
      if (!series) return;
      pushUndo(series);
      if (name) series.name = name;
      series.teamA = teamA;
      series.teamB = teamB;
      saveState();
      closeSeriesModal();
      renderAll();
      showToast('Updated series & team names', 'success');
    }
  }

  // -------------------------------------------------------------------------
  // Export / Import / Copy Summaries
  // -------------------------------------------------------------------------

  function exportBackup() {
    const data = JSON.stringify(appState, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `dota2-knockout-backup-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Exported JSON backup', 'success');
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        let incomingSeries = [];
        let preferredActiveId = null;

        if (parsed && Array.isArray(parsed.series)) {
          incomingSeries = parsed.series.map(normalizeSeries).filter(Boolean);
          preferredActiveId = parsed.activeSeriesId || null;
        } else if (parsed && typeof parsed === 'object' && (parsed.name || parsed.history || parsed.currentMarks)) {
          const single = normalizeSeries(parsed);
          if (single) {
            incomingSeries = [single];
            preferredActiveId = single.id;
          }
        }

        if (incomingSeries.length === 0) {
          showToast('Invalid backup file: no valid series found.', 'error');
          return;
        }

        let added = 0;
        let updated = 0;
        for (const s of incomingSeries) {
          const idx = appState.series.findIndex((existing) => existing.id === s.id);
          if (idx !== -1) {
            appState.series[idx] = s;
            updated++;
          } else {
            appState.series.push(s);
            added++;
          }
        }

        if (preferredActiveId && appState.series.some((s) => s.id === preferredActiveId)) {
          appState.activeSeriesId = preferredActiveId;
        } else {
          appState.activeSeriesId = incomingSeries[0].id;
        }

        saveState();
        renderAll();
        showToast(
          `Imported ${incomingSeries.length} series (${added} added, ${updated} updated)`,
          'success'
        );
      } catch (err) {
        console.error('Import failed:', err);
        showToast('Failed to parse JSON backup file.', 'error');
      } finally {
        el.importFileInput.value = '';
      }
    };
    reader.readAsText(file);
  }

  function buildFullSummaryMarkdown(series, computed) {
    const modeName = getModeDisplayName(series.mode, series.lockBans);
    const lines = [
      `**${series.name}** — Game ${series.currentGame} (${modeName})`,
      `Remaining: **${computed.counts.left}/${computed.counts.total}** | Banned: **${computed.counts.banned}** | Picked/Played: **${computed.counts.picked}**`,
    ];
    let activeLp = 'none';
    if (series.draftMode === 'captains' || series.draftMode === 'reverse_captains') {
      const cmFp = series.cm && series.cm.firstPick === 'dire' ? 'dire' : 'radiant';
      activeLp = cmFp === 'dire' ? 'radiant' : 'dire';
    } else if (series.lastPickTeam === 'radiant' || series.lastPickTeam === 'dire') {
      activeLp = series.lastPickTeam;
    }
    if (activeLp === 'radiant' || activeLp === 'dire') {
      const lpName = activeLp === 'radiant' ? series.teamA : series.teamB;
      const fpName = activeLp === 'radiant' ? series.teamB : series.teamA;
      lines.push(`First Pick: **${fpName}** | Last Pick: **${lpName}**`);
    }
    lines.push('');

    if (computed.banned.length) {
      const banStr = computed.banned
        .map((b) => `${b.hero.name} (G${b.gameNumber})`)
        .join(', ');
      lines.push(`**Banned (${computed.banned.length}):** ${banStr}`);
    } else {
      lines.push(`**Banned (0):** None`);
    }

    if (computed.picked.length) {
      const pickStr = computed.picked
        .map((p) => {
          const who =
            p.status === 'radiant'
              ? series.teamA
              : p.status === 'dire'
              ? series.teamB
              : 'Played';
          return `${p.hero.name} (${who}, G${p.gameNumber})`;
        })
        .join(', ');
      lines.push(`**Picked / Played (${computed.picked.length}):** ${pickStr}`);
    } else {
      lines.push(`**Picked / Played (0):** None`);
    }

    if (computed.unlockedBackIds.size > 0) {
      const backNames = [...computed.unlockedBackIds.keys()]
        .map((id) => HERO_MAP.get(id)?.name)
        .filter(Boolean)
        .join(', ');
      lines.push(`**Unlocked Back (Bo5 Release):** ${backNames}`);
    }

    if (series.history.length > 0) {
      let aWins = 0;
      let bWins = 0;
      for (const g of series.history) {
        if (g.winner === 'radiant') aWins++;
        else if (g.winner === 'dire') bWins++;
      }
      lines.push(
        '',
        `**Series Score (${series.history.length} games):** ${series.teamA} ${aWins} – ${bWins} ${series.teamB}`
      );
      for (const g of series.history) {
        const w =
          g.winner === 'radiant'
            ? `${series.teamA} win`
            : g.winner === 'dire'
            ? `${series.teamB} win`
            : 'No winner';
        const lpPart =
          g.lastPick === 'radiant'
            ? ` | Last Pick: ${series.teamA}`
            : g.lastPick === 'dire'
            ? ` | Last Pick: ${series.teamB}`
            : '';
        const notePart = g.notes ? ` — ${g.notes}` : '';
        lines.push(`• Game ${g.gameNumber}: ${w}${lpPart}${notePart}`);
      }
    }

    const leftNames = computed.available.map(({ hero }) => hero.name).join(', ');
    lines.push('', `**Remaining (${computed.counts.left}):** ${leftNames}`);

    return lines.join('\n');
  }

  function copyColumn(kind) {
    const series = getActiveSeries();
    if (!series) return;
    const computed = computeHeroStates(series);

    if (kind === 'banned') {
      const text =
        computed.banned.length === 0
          ? 'Banned Heroes (0): None'
          : `Banned Heroes (${computed.banned.length}):\n` +
            computed.banned
              .map(
                (b) =>
                  `- ${b.hero.name} (G${b.gameNumber}${b.note ? ' — ' + b.note : ''})`
              )
              .join('\n');
      copyText(text, 'Copied Banned list');
    } else if (kind === 'picked') {
      const text =
        computed.picked.length === 0
          ? 'Picked / Played (0): None'
          : `Picked / Played (${computed.picked.length}):\n` +
            computed.picked
              .map(
                (p) =>
                  `- ${p.hero.name} (${statusDisplayLabel(p.status, series)}, G${p.gameNumber}${p.note ? ' — ' + p.note : ''})`
              )
              .join('\n');
      copyText(text, 'Copied Picked list');
    } else {
      const text =
        `Remaining Heroes (${computed.counts.left}/${computed.counts.total}):\n` +
        computed.available.map(({ hero }) => hero.name).join(', ');
      copyText(text, 'Copied Remaining list');
    }
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  function bindEvents() {
    $('seriesActions').addEventListener('click', (e) => {
      if (e.target.closest('button')) e.currentTarget.hidePopover();
    });
    let poolScroll = 0;
    el.toggleDraft.addEventListener('click', () => {
      const expanded = el.toggleDraft.getAttribute('aria-expanded') === 'true';
      if (!expanded) poolScroll = window.scrollY;
      el.toggleDraft.setAttribute('aria-expanded', String(!expanded));
      updateMobileDraftLabel();
      if (expanded) window.scrollTo(0, poolScroll);
      else el.toggleDraft.scrollIntoView({ block: 'start' });
    });

    // Series switch / create / rename
    el.seriesSelect.addEventListener('change', () => {
      if (DM) DM.stopTimer();
      appState.activeSeriesId = el.seriesSelect.value;
      saveState();
      renderAll();
    });

    el.newSeriesBtn.addEventListener('click', () => openSeriesModal('create'));
    if (el.deleteSeriesBtn) {
      el.deleteSeriesBtn.addEventListener('click', deleteCurrentSeries);
    }
    if (el.clearAllDataBtn) {
      el.clearAllDataBtn.addEventListener('click', clearAllSavedData);
    }
    el.editTeamsBtn.addEventListener('click', () => openSeriesModal('rename'));

    // Export / Import / Copy Summary
    el.exportBtn.addEventListener('click', exportBackup);
    el.importBtn.addEventListener('click', () => el.importFileInput.click());
    el.importFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      handleImportFile(file);
    });
    el.copySummaryBtn.addEventListener('click', () => {
      const series = getActiveSeries();
      if (!series) return;
      const computed = computeHeroStates(series);
      copyText(buildFullSummaryMarkdown(series, computed), 'Copied full summary to clipboard');
    });

    // Restore the authoritative value while a live client awaits a host update.
    el.ruleset.addEventListener('change', () => {
      const mode = el.ruleset.value;
      const series = getActiveSeries();
      if (series) el.ruleset.value = series.mode;
      if (!series || series.mode === mode) return;
      if (LS && LS.isActive()) {
        if (!LS.canControlAdmin()) {
          LS.notifyAdminOnly('Switching ruleset');
          return;
        }
        if (LS.isClient()) {
          LS.sendIntent({ type: 'SERIES_ACTION', action: 'set_mode', payload: { mode } });
          return;
        }
      }
      pushUndo(series);
      series.mode = mode;
      saveState();
      renderAll();
      showToast(`Ruleset switched to ${getModeDisplayName(mode, series.lockBans)}`);
    });

    if (el.draftMode) {
      el.draftMode.addEventListener('change', () => {
        const draftMode = DM ? DM.normalizeDraftMode(el.draftMode.value) : 'general';
        const series = getActiveSeries();
        if (series) el.draftMode.value = series.draftMode || 'general';
        if (!series || series.draftMode === draftMode) return;
        if (LS && LS.isActive()) {
          if (!LS.canControlAdmin()) {
            LS.notifyAdminOnly('Switching draft mode');
            return;
          }
          if (LS.isClient()) {
            LS.sendIntent({ type: 'SERIES_ACTION', action: 'set_draft_mode', payload: { draftMode } });
            return;
          }
        }
        pushUndo(series);
        if (DM) DM.stopTimer();
        series.draftMode = draftMode;
        saveState();
        renderAll();
        const label = DM && DM.MODE_META[draftMode] ? DM.MODE_META[draftMode].label : draftMode;
        showToast(`Draft mode switched to ${label}`);
      });
    }

    // Draft Stage delegated events (CM / Reverse CM / Auction)
    if (el.draftStage && DM) {
      el.draftStage.addEventListener('click', (e) => {
        const series = getActiveSeries();
        if (!series) return;
        DM.handleStageClick(e, series, computeHeroStates(series), getDraftModeContext());
      });
      el.draftStage.addEventListener('input', (e) => {
        DM.handleStageInput(e);
      });
      el.draftStage.addEventListener('change', (e) => {
        const series = getActiveSeries();
        if (!series) return;
        DM.handleStageChange(e, series, getDraftModeContext());
      });
      el.draftStage.addEventListener('contextmenu', (e) => {
        const heroEl = e.target.closest('[data-hero-id]');
        if (!heroEl) return;
        e.preventDefault();
        openHeroModal(Number(heroEl.dataset.heroId));
      });
    }

    // Lock Bans toggle
    el.lockBansToggle.addEventListener('change', () => {
      const series = getActiveSeries();
      if (!series) return;
      if (LS && LS.isActive()) {
        if (!LS.canControlAdmin()) {
          el.lockBansToggle.checked = !!series.lockBans;
          LS.notifyAdminOnly('Toggling Lock Bans');
          return;
        }
        if (LS.isClient()) {
          const lockBans = el.lockBansToggle.checked;
          el.lockBansToggle.checked = !!series.lockBans;
          LS.sendIntent({ type: 'SERIES_ACTION', action: 'set_lock_bans', payload: { lockBans } });
          return;
        }
      }
      pushUndo(series);
      series.lockBans = el.lockBansToggle.checked;
      saveState();
      renderAll();
      showToast(
        series.lockBans
          ? 'Lock Bans ON (Lockout style: picks + bans locked)'
          : 'Lock Bans OFF (Fearless style: only picks locked)'
      );
    });

    // Brush bar
    el.brushBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.brush-btn');
      if (!btn) return;
      ui.activeBrush = btn.dataset.brush;
      el.brushBar.querySelectorAll('.brush-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', String(b === btn));
      });
    });

    // General mode Last Pick priority selector
    if (el.generalLastPickSegmented) {
      el.generalLastPickSegmented.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        const team = ['radiant', 'dire', 'none'].includes(btn.dataset.lastPick)
          ? btn.dataset.lastPick
          : 'none';
        const series = getActiveSeries();
        if (!series || (series.lastPickTeam || 'none') === team) return;
        if (LS && LS.isActive()) {
          if (!LS.canControlAdmin()) {
            LS.notifyAdminOnly('Setting pick priority');
            return;
          }
          if (LS.isClient()) {
            LS.sendIntent({ type: 'SERIES_ACTION', action: 'set_last_pick', payload: { team } });
            return;
          }
        }
        pushUndo(series);
        series.lastPickTeam = team;
        saveState();
        renderAll();
        if (team === 'none') {
          showToast('Cleared pick priority');
        } else {
          const lpName = team === 'radiant' ? series.teamA : series.teamB;
          const fpName = team === 'radiant' ? series.teamB : series.teamA;
          showToast(`Last Pick: ${lpName} • First Pick: ${fpName}`);
        }
      });
    }

    // Undo / Finish Game / Reset
    el.undoBtn.addEventListener('click', performUndo);
    el.finishGameBtn.addEventListener('click', () => {
      if (LS && LS.isActive() && !LS.canControlAdmin()) {
        LS.notifyAdminOnly('Finishing a game');
        return;
      }
      openFinishGameModal();
    });
    el.resetSeriesBtn.addEventListener('click', () => {
      if (LS && LS.isActive() && !LS.canControlAdmin()) {
        LS.notifyAdminOnly('Resetting series');
        return;
      }
      const series = getActiveSeries();
      if (!series) return;
      const ok = window.confirm(
        `Reset ALL bans, picks, and match history for "${series.name}"? (You can still press Undo right after.)`
      );
      if (!ok) return;
      if (LS && LS.isClient()) {
        LS.sendIntent({ type: 'SERIES_ACTION', action: 'reset' });
        return;
      }
      pushUndo(series);
      series.currentMarks = {};
      series.history = [];
      series.manualUnlocks = {};
      series.currentGame = 1;
      series.lastPickTeam = 'none';
      if (DM) DM.resetForSeriesReset(series);
      saveState();
      renderAll();
      showToast(`Reset "${series.name}" to Game 1`);
    });

    // View tabs
    el.viewTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      ui.activeView = btn.dataset.view;
      renderViewTabs();
    });

    // Pool search & filters
    el.heroSearch.addEventListener('input', () => {
      ui.searchQuery = el.heroSearch.value;
      el.clearSearchBtn.hidden = !ui.searchQuery;
      renderHeroPool(getActiveSeries(), computeHeroStates(getActiveSeries()));
    });

    el.clearSearchBtn.addEventListener('click', () => {
      ui.searchQuery = '';
      el.heroSearch.value = '';
      el.clearSearchBtn.hidden = true;
      el.heroSearch.focus();
      renderHeroPool(getActiveSeries(), computeHeroStates(getActiveSeries()));
    });

    el.attrFilters.addEventListener('click', (e) => {
      const btn = e.target.closest('.attr-btn');
      if (!btn) return;
      ui.attrFilter = btn.dataset.attr;
      el.attrFilters.querySelectorAll('.attr-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', String(b === btn));
      });
      renderHeroPool(getActiveSeries(), computeHeroStates(getActiveSeries()));
      el.heroPoolContainer.scrollTop = 0;
    });

    el.showLockedInGrid.addEventListener('change', () => {
      ui.showLockedInGrid = el.showLockedInGrid.checked;
      renderHeroPool(getActiveSeries(), computeHeroStates(getActiveSeries()));
    });

    // Hero pool click & contextmenu
    el.heroPoolContainer.addEventListener('click', (e) => {
      const card = e.target.closest('.hero-card');
      if (!card) return;
      const heroId = Number(card.dataset.heroId);
      if (e.shiftKey) {
        openHeroModal(heroId);
        return;
      }
      applyBrushToHero(heroId);
    });

    el.heroPoolContainer.addEventListener('contextmenu', (e) => {
      const card = e.target.closest('.hero-card');
      if (!card) return;
      e.preventDefault();
      openHeroModal(Number(card.dataset.heroId));
    });

    // Sidebar clicks (unlock buttons & inspect)
    const handleSidebarClick = (e) => {
      const unlockBtn = e.target.closest('[data-action="unlock"]');
      if (unlockBtn) {
        e.stopPropagation();
        unlockHero(Number(unlockBtn.dataset.heroId));
        return;
      }
      const item = e.target.closest('.record-item');
      if (item) {
        openHeroModal(Number(item.dataset.heroId));
      }
    };
    if (el.bannedList) el.bannedList.addEventListener('click', handleSidebarClick);
    if (el.pickedList) el.pickedList.addEventListener('click', handleSidebarClick);

    el.currentGameTray.addEventListener('click', (e) => {
      const slot = e.target.closest('[data-pick-team]');
      if (slot) {
        const brush = el.brushBar.querySelector(`[data-brush="${slot.dataset.pickTeam}"]`);
        brush.click();
        if (el.toggleDraft.offsetWidth) el.toggleDraft.click();
        brush.focus({ preventScroll: true });
        return;
      }
      const removeBtn = e.target.closest('[data-action="remove-current"]');
      if (removeBtn) {
        e.stopPropagation();
        if (LS && LS.isActive()) {
          if (!LS.canControlAdmin()) {
            LS.notifyAdminOnly('Removing draft picks');
            return;
          }
          if (LS.isClient()) {
            LS.sendIntent({
              type: 'SERIES_ACTION',
              action: 'remove_current',
              payload: { heroId: Number(removeBtn.dataset.heroId) },
            });
            return;
          }
        }
        const heroId = Number(removeBtn.dataset.heroId);
        const series = getActiveSeries();
        const hero = HERO_MAP.get(heroId);
        if (!series || !series.currentMarks[heroId]) return;
        pushUndo(series);
        delete series.currentMarks[heroId];
        if (DM) DM.onHeroUnlocked(series, heroId);
        saveState();
        renderAll();
        if (hero) showToast(`Removed ${hero.name} from current draft`);
        return;
      }
      const chip = e.target.closest('.tray-chip, .pick-slot');
      if (chip) {
        openHeroModal(Number(chip.dataset.heroId));
      }
    });

    // View 2: Lists view
    el.listSearch.addEventListener('input', () => {
      ui.listSearchQuery = el.listSearch.value;
      renderListsView(getActiveSeries(), computeHeroStates(getActiveSeries()));
    });

    document.querySelectorAll('.copy-col-btn').forEach((btn) => {
      btn.addEventListener('click', () => copyColumn(btn.dataset.copy));
    });

    el.viewLists.addEventListener('click', (e) => {
      const item = e.target.closest('[data-hero-id]');
      if (item && !e.target.closest('.copy-col-btn')) {
        openHeroModal(Number(item.dataset.heroId));
      }
    });

    // View 3: History view
    el.historyContainer.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-action="delete-game"]');
      if (delBtn) {
        deleteHistoryGame(Number(delBtn.dataset.gameNumber));
        return;
      }
      const heroBtn = e.target.closest('[data-hero-id]');
      if (heroBtn) {
        openHeroModal(Number(heroBtn.dataset.heroId));
      }
    });

    // Hero Modal events (closes only via × or Escape — never backdrop click)
    el.heroModalClose.addEventListener('click', closeHeroModal);
    el.modalBanBtn.addEventListener('click', () => saveHeroModalAction('ban'));
    el.modalRadiantBtn.addEventListener('click', () => saveHeroModalAction('radiant'));
    el.modalDireBtn.addEventListener('click', () => saveHeroModalAction('dire'));
    el.modalPlayedBtn.addEventListener('click', () => saveHeroModalAction('played'));
    el.modalUnlockBtn.addEventListener('click', () => {
      if (ui.modalHeroId !== null) {
        unlockHero(ui.modalHeroId);
        closeHeroModal();
      }
    });

    // Finish Game Modal events (closes only via ×, Cancel, or Escape — never backdrop click)
    el.finishGameClose.addEventListener('click', closeFinishGameModal);
    el.finishGameCancel.addEventListener('click', closeFinishGameModal);
    el.winnerSegmented.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      ui.finishWinner = btn.dataset.winner;
      updateWinnerSegmented();
    });
    if (el.finishLastPickSegmented) {
      el.finishLastPickSegmented.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        ui.finishLastPick = ['radiant', 'dire', 'none'].includes(btn.dataset.lastPick)
          ? btn.dataset.lastPick
          : 'none';
        updateFinishLastPickSegmented();
      });
    }
    el.finishGameConfirm.addEventListener('click', confirmFinishGame);

    // Series Modal events (closes only via ×, Cancel, or Escape — never backdrop click)
    el.seriesModalClose.addEventListener('click', closeSeriesModal);
    el.seriesModalCancel.addEventListener('click', closeSeriesModal);
    el.seriesModalSave.addEventListener('click', saveSeriesModal);
    [el.seriesNameInput, el.teamAInput, el.teamBInput].forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          saveSeriesModal();
        }
      });
    });

    // How to Use / Guide Modal events (closes only via ×, Got it, or Escape — never backdrop click)
    const openGuideModal = () => {
      if (el.guideModal) el.guideModal.hidden = false;
    };
    const closeGuideModal = () => {
      if (el.guideModal) el.guideModal.hidden = true;
    };
    if (el.guideFabBtn) el.guideFabBtn.addEventListener('click', openGuideModal);
    if (el.guideModalClose) el.guideModalClose.addEventListener('click', closeGuideModal);
    if (el.guideModalDone) el.guideModalDone.addEventListener('click', closeGuideModal);

    // Full-screen Draft Pause Overlay — only Resume button resumes (never backdrop click)
    if (el.pauseResumeBtn) {
      el.pauseResumeBtn.addEventListener('click', () => {
        if (LS && LS.isActive() && LS.isSpectator()) {
          showToast('Spectator mode — read-only live view', 'error');
          return;
        }
        const series = getActiveSeries();
        if (!series || !DM) return;
        const mode = DM.normalizeDraftMode(series.draftMode);
        if (LS && LS.isActive() && LS.isClient()) {
          LS.sendIntent({
            type: mode === 'auction' ? 'AUCTION_ACTION' : 'CM_ACTION',
            action: 'timer_toggle',
          });
          return;
        }
        if (mode === 'auction') {
          DM.runAuctionAction('timer_toggle', undefined, undefined, series, getDraftModeContext());
        } else {
          DM.runCMAction('timer_toggle', series, getDraftModeContext());
        }
      });
    }

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement ? document.activeElement.tagName : '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (!el.heroModal.hidden) {
          closeHeroModal();
          return;
        }
        if (!el.finishGameModal.hidden) {
          closeFinishGameModal();
          return;
        }
        if (!el.seriesModal.hidden) {
          closeSeriesModal();
          return;
        }
        if (el.guideModal && !el.guideModal.hidden) {
          el.guideModal.hidden = true;
          return;
        }
        if (document.activeElement === el.heroSearch && el.heroSearch.value) {
          ui.searchQuery = '';
          el.heroSearch.value = '';
          el.clearSearchBtn.hidden = true;
          renderHeroPool(getActiveSeries(), computeHeroStates(getActiveSeries()));
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !isTyping) {
        e.preventDefault();
        performUndo();
        return;
      }

      if (e.key === '/' && !isTyping && el.heroModal.hidden && el.finishGameModal.hidden && el.seriesModal.hidden && (!el.guideModal || el.guideModal.hidden)) {
        e.preventDefault();
        if (ui.activeView !== 'board') {
          ui.activeView = 'board';
          renderViewTabs();
        }
        el.toggleDraft.setAttribute('aria-expanded', 'false');
        updateMobileDraftLabel();
        el.heroSearch.focus();
        el.heroSearch.select();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Live Match Session Integration (Host-Authoritative Callbacks)
  // -------------------------------------------------------------------------

  function initLiveSession() {
    if (!LS) return;

    const plainCtx = () => ({
      heroMap: HERO_MAP,
      pushUndo,
      saveState,
      renderAll,
      showToast,
      openHeroModal,
      onTimerSync: () => {
        if (LS.isHost()) LS.broadcastTimer();
      },
    });

    LS.init({
      getActiveSeries,
      showToast,
      copyText,
      getTimerSnap: () => (DM ? DM.getTimerSnapshot() : null),
      onRemoteTimer: (snap) => {
        if (DM && snap) DM.applyRemoteTimerSnapshot(snap);
      },
      onRemoteState: (rawSeries, timerSnap) => {
        const normalized = normalizeSeries(rawSeries);
        if (!normalized) return;
        remoteSeriesOverride = normalized;
        renderAll();
        if (DM && timerSnap) DM.applyRemoteTimerSnapshot(timerSnap);
      },
      onSessionChange: () => {
        if (!LS.isClient()) {
          remoteSeriesOverride = null;
        }
        if (!LS.isActive() && DM) {
          DM.stopTimer();
        }
        renderAll();
      },
      applyRemoteHeroClick: ({ heroId, role, generalBrush, reject }) => {
        const series = getActiveSeries();
        if (!series) return false;
        const hero = HERO_MAP.get(Number(heroId));
        if (!hero) return false;
        const computed = computeHeroStates(series);
        const st = computed.heroStates.get(hero.id);
        if (!st) return false;

        const mode = series.draftMode || 'general';
        if (mode === 'captains' || mode === 'reverse_captains') {
          if (!DM) return false;
          if (st.status !== 'available') return false;
          const activeStep = DM.getActiveCMStep(series);
          if (!activeStep) {
            reject('All 24 draft steps are complete!');
            return false;
          }
          if (!LS.roleCanActForTeam(role, activeStep.actingTeam)) {
            const actorName = activeStep.actingTeam === 'dire' ? series.teamB : series.teamA;
            reject(`It's ${actorName}'s turn (${activeStep.action.toUpperCase()})!`);
            return false;
          }
          return DM.handlePoolHeroClick(hero.id, series, computed, plainCtx());
        }

        if (mode === 'auction') {
          if (!DM) return false;
          if (st.status !== 'available') return false;
          if (series.auction && series.auction.preBanMode) {
            if (!LS.roleCanControlAdmin(role)) {
              reject('Only Host / Admin can pre-ban heroes.');
              return false;
            }
            return DM.handlePoolHeroClick(hero.id, series, computed, plainCtx());
          }
          return DM.nominateHero(series, hero.id, plainCtx());
        }

        // General mode
        if (st.source === 'history') return false;
        const brush = ['ban', 'radiant', 'dire', 'played'].includes(generalBrush) ? generalBrush : 'ban';
        const cap = LS.roleCaptainTeam(role);
        if (cap) {
          if (brush !== 'ban' && brush !== cap) {
            const myTeamName = cap === 'dire' ? series.teamB : series.teamA;
            reject(`As ${myTeamName} Captain, you can only pick ${myTeamName} or Ban.`);
            return false;
          }
          const existing = series.currentMarks[hero.id];
          if (existing && existing.status !== 'ban' && existing.status !== cap) {
            reject("Only Host / Admin can modify the other team's pick.");
            return false;
          }
        }
        return applyGeneralBrushMutation(series, hero.id, brush);
      },
      applyRemoteAuctionNominate: ({ heroId, reject }) => {
        const series = getActiveSeries();
        if (!series || !DM || series.draftMode !== 'auction') return false;
        const computed = computeHeroStates(series);
        const st = computed.heroStates.get(Number(heroId));
        if (!st || st.status !== 'available') {
          reject('That hero is no longer available.');
          return false;
        }
        return DM.nominateHero(series, Number(heroId), plainCtx());
      },
      applyRemoteAuctionRandom: () => {
        const series = getActiveSeries();
        if (!series || !DM || series.draftMode !== 'auction') return false;
        return DM.nominateRandomHero(series, computeHeroStates(series), plainCtx());
      },
      applyRemoteAuctionBid: ({ team, amount }) => {
        const series = getActiveSeries();
        if (!series || !DM || series.draftMode !== 'auction') return false;
        DM.placeBid(series, team, amount, plainCtx());
        return true;
      },
      applyRemoteAuctionAction: ({ action, heroId, payload, role }) => {
        const series = getActiveSeries();
        if (!series || !DM) return false;
        return DM.runAuctionAction(action, heroId, payload, series, plainCtx(), { skipConfirm: true, byRole: role });
      },
      applyRemoteCMAction: ({ action, payload, role }) => {
        const series = getActiveSeries();
        if (!series || !DM) return false;
        return DM.runCMAction(action, series, plainCtx(), { skipConfirm: true, payload, byRole: role });
      },
      applyRemoteSeriesAction: ({ action, payload }) => {
        const series = getActiveSeries();
        if (!series) return false;
        const p = payload || {};
        if (action === 'set_mode' && ['endless', 'bo3', 'bo5'].includes(p.mode)) {
          if (series.mode === p.mode) return false;
          pushUndo(series);
          series.mode = p.mode;
          saveState();
          renderAll();
          showToast(`Ruleset switched to ${getModeDisplayName(p.mode, series.lockBans)}`);
          return true;
        }
        if (action === 'set_draft_mode' && DM) {
          const draftMode = DM.normalizeDraftMode(p.draftMode);
          if (series.draftMode === draftMode) return false;
          pushUndo(series);
          DM.stopTimer();
          series.draftMode = draftMode;
          saveState();
          renderAll();
          showToast(`Draft mode switched to ${DM.MODE_META[draftMode]?.label || draftMode}`);
          return true;
        }
        if (action === 'set_lock_bans') {
          pushUndo(series);
          series.lockBans = Boolean(p.lockBans);
          saveState();
          renderAll();
          return true;
        }
        if (action === 'set_last_pick') {
          const team = ['radiant', 'dire', 'none'].includes(p.team) ? p.team : 'none';
          if ((series.lastPickTeam || 'none') === team) return false;
          pushUndo(series);
          series.lastPickTeam = team;
          saveState();
          renderAll();
          if (team === 'none') {
            showToast('Cleared pick priority');
          } else {
            const lpName = team === 'radiant' ? series.teamA : series.teamB;
            const fpName = team === 'radiant' ? series.teamB : series.teamA;
            showToast(`Last Pick: ${lpName} • First Pick: ${fpName}`);
          }
          return true;
        }
        if (action === 'undo') {
          const stack = undoStacks.get(series.id);
          if (!stack || stack.length === 0) return false;
          const prev = stack.pop();
          const idx = appState.series.findIndex((s) => s.id === series.id);
          if (idx === -1) return false;
          if (DM) DM.stopTimer();
          appState.series[idx] = prev;
          saveState();
          renderAll();
          showToast('Undid last action');
          return true;
        }
        if (action === 'finish_game') {
          pushUndo(series);
          const bans = [];
          const radiant = [];
          const dire = [];
          const played = [];
          for (const [rawId, mark] of Object.entries(series.currentMarks)) {
            const hId = Number(rawId);
            if (!HERO_MAP.has(hId)) continue;
            const entry = { heroId: hId, note: mark.note || '' };
            if (mark.status === 'ban') bans.push(entry);
            else if (mark.status === 'radiant') radiant.push(entry);
            else if (mark.status === 'dire') dire.push(entry);
            else played.push(entry);
          }
          const gameNumber = series.currentGame;
          const winner = ['radiant', 'dire', 'none'].includes(p.winner) ? p.winner : 'radiant';
          const lastPick = ['radiant', 'dire'].includes(p.lastPick) ? p.lastPick : 'none';
          const firstPick = lastPick === 'radiant' ? 'dire' : lastPick === 'dire' ? 'radiant' : 'none';
          const record = {
            gameNumber,
            finishedAt: new Date().toISOString(),
            winner,
            firstPick,
            lastPick,
            notes: typeof p.notes === 'string' ? p.notes.trim() : '',
            bans,
            radiant,
            dire,
            played,
          };
          const existingIdx = series.history.findIndex((g) => g.gameNumber === gameNumber);
          if (existingIdx !== -1) series.history[existingIdx] = record;
          else series.history.push(record);
          series.history.sort((a, b) => a.gameNumber - b.gameNumber);
          const maxHistoryGame = series.history.reduce((m, g) => Math.max(m, g.gameNumber), 0);
          series.currentGame = maxHistoryGame + 1;
          series.currentMarks = {};
          series.lastPickTeam = 'none';
          if (DM) DM.resetForNextGame(series);
          saveState();
          renderAll();
          showToast(`Saved Game ${gameNumber} — now drafting Game ${series.currentGame}`, 'success');
          return true;
        }
        if (action === 'reset') {
          pushUndo(series);
          series.currentMarks = {};
          series.history = [];
          series.manualUnlocks = {};
          series.currentGame = 1;
          series.lastPickTeam = 'none';
          if (DM) DM.resetForSeriesReset(series);
          saveState();
          renderAll();
          showToast(`Reset "${series.name}" to Game 1`);
          return true;
        }
        if (action === 'rename_teams') {
          pushUndo(series);
          if (typeof p.name === 'string' && p.name.trim()) series.name = p.name.trim();
          series.teamA = (typeof p.teamA === 'string' && p.teamA.trim()) || 'Radiant';
          series.teamB = (typeof p.teamB === 'string' && p.teamB.trim()) || 'Dire';
          saveState();
          renderAll();
          showToast('Updated series & team names', 'success');
          return true;
        }
        if (action === 'unlock_hero') {
          const heroId = Number(p.heroId);
          const computed = computeHeroStates(series);
          const st = computed.heroStates.get(heroId);
          if (!st || (st.status === 'available' && !series.currentMarks[heroId])) return false;
          pushUndo(series);
          delete series.currentMarks[heroId];
          if (DM) DM.onHeroUnlocked(series, heroId);
          if (st.source === 'history') {
            if (!series.manualUnlocks) series.manualUnlocks = {};
            series.manualUnlocks[heroId] = true;
          }
          saveState();
          renderAll();
          return true;
        }
        if (action === 'remove_current') {
          const heroId = Number(p.heroId);
          if (!series.currentMarks[heroId]) return false;
          pushUndo(series);
          delete series.currentMarks[heroId];
          if (DM) DM.onHeroUnlocked(series, heroId);
          saveState();
          renderAll();
          return true;
        }
        if (action === 'modal_action') {
          const heroId = Number(p.heroId);
          const status = ['ban', 'radiant', 'dire', 'played'].includes(p.status) ? p.status : 'ban';
          if (!HERO_MAP.has(heroId)) return false;
          const targetGame =
            Number.isFinite(Number(p.targetGame)) && Number(p.targetGame) >= 1
              ? Math.floor(Number(p.targetGame))
              : series.currentGame;
          const note = typeof p.note === 'string' ? p.note.trim() : '';
          pushUndo(series);
          if (series.manualUnlocks && series.manualUnlocks[heroId]) delete series.manualUnlocks[heroId];
          const matchGame =
            targetGame !== series.currentGame
              ? series.history.find((g) => g.gameNumber === targetGame)
              : null;
          if (matchGame) {
            delete series.currentMarks[heroId];
            if (DM) DM.onHeroUnlocked(series, heroId);
            removeHeroFromHistoryGame(matchGame, heroId);
            const bucket = status === 'ban' ? 'bans' : status;
            matchGame[bucket].push({ heroId, note });
          } else {
            series.currentMarks[heroId] = { status, note, ts: Date.now(), gameNumber: targetGame };
          }
          saveState();
          renderAll();
          return true;
        }
        if (action === 'delete_game') {
          const gameNumber = Number(p.gameNumber);
          if (!series.history.some((g) => g.gameNumber === gameNumber)) return false;
          pushUndo(series);
          series.history = series.history.filter((g) => g.gameNumber !== gameNumber);
          const maxGame = series.history.reduce((m, g) => Math.max(m, g.gameNumber), 0);
          series.currentGame = Math.max(1, maxGame + 1);
          saveState();
          renderAll();
          showToast(`Deleted Game ${gameNumber}`);
          return true;
        }
        return false;
      },
    });
  }

  // -------------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------------

  bindEvents();
  renderAll();
  initLiveSession();
})();
