/* =========================================================================
 * Dota 2 Lobby — Draft Modes Engine (draft-modes.js)
 * Implements Captain's Mode (current Patch 7.40+ 24-step format),
 * Reverse Captain's Mode, and Auction Mode.
 * Exports window.DRAFT_MODES for clean integration with app.js.
 * ========================================================================= */
(() => {
  'use strict';

  const MODES = ['general', 'captains', 'reverse_captains', 'auction'];

  // Official Dota 2 Patch 7.34–7.42 Captain's Mode Reserve (Extra) Time bank per team: 130s (2:10)
  const CM_DEFAULT_RESERVE_SEC = 130;

  const MODE_META = {
    general: {
      label: 'General',
      short: 'General',
      desc: 'Click any hero portrait to apply the selected action.',
    },
    captains: {
      label: "Captain's Mode",
      short: 'CM',
      desc: 'Click any remaining hero to lock the active ban or pick turn (24-step Dota 2 format).',
    },
    reverse_captains: {
      label: "Reverse Captain's Mode",
      short: 'Reverse CM',
      desc: 'Bans remove heroes normally. Picks draft the hero FOR the opposing team!',
    },
    auction: {
      label: 'Auction Mode',
      short: 'Auction',
      desc: 'Click any remaining hero to nominate it on the auction block (or ban if Pre-Ban Mode is ON).',
    },
  };

  // Exact current Dota 2 (Patch 7.40+) 24-step Captain's Mode sequence.
  // FP = firstPick team, SP = secondPick team.
  // Bans:  3-2-2 for FP (7) & 4-1-2 for SP (7) = 14 bans.
  // Picks: 1-3-1 for FP (5) & 1-3-1 for SP (5) = 10 picks (24 steps total).
  const CM_TEMPLATE = [
    // Phase 1 Bans (7 bans, 15s default timer): FP, FP, SP, SP, FP, SP, SP
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 15 },
    { phase: 1, phaseLabel: 'Phase 1 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 15 },

    // Phase 1 Picks (2 picks, 30s default timer): FP, SP
    { phase: 1, phaseLabel: 'Phase 1 Picks', action: 'pick', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 1, phaseLabel: 'Phase 1 Picks', action: 'pick', pickOrder: 'SP', defaultTimer: 30 },

    // Phase 2 Bans (3 bans, 30s default timer): FP, FP, SP
    { phase: 2, phaseLabel: 'Phase 2 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 30 },

    // Phase 2 Picks (6 picks, 30s default timer): SP, FP, FP, SP, SP, FP
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'SP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'SP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'SP', defaultTimer: 30 },
    { phase: 2, phaseLabel: 'Phase 2 Picks', action: 'pick', pickOrder: 'FP', defaultTimer: 30 },

    // Phase 3 Bans (4 bans, 30s default timer): FP, SP, FP, SP
    { phase: 3, phaseLabel: 'Phase 3 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 3, phaseLabel: 'Phase 3 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 30 },
    { phase: 3, phaseLabel: 'Phase 3 Bans', action: 'ban', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 3, phaseLabel: 'Phase 3 Bans', action: 'ban', pickOrder: 'SP', defaultTimer: 30 },

    // Phase 3 Picks (2 picks, 30s default timer): FP, SP
    { phase: 3, phaseLabel: 'Phase 3 Picks', action: 'pick', pickOrder: 'FP', defaultTimer: 30 },
    { phase: 3, phaseLabel: 'Phase 3 Picks', action: 'pick', pickOrder: 'SP', defaultTimer: 30 },
  ];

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

  function otherTeam(team) {
    return team === 'radiant' ? 'dire' : 'radiant';
  }

  function teamLabel(series, team) {
    return team === 'radiant' ? series.teamA : series.teamB;
  }

  function shortHeroName(name) {
    const s = String(name || '');
    if (s.length <= 13) return s;
    const parts = s.split(' ');
    if (parts.length >= 2 && parts[0].length <= 10) {
      return parts[0];
    }
    return s.slice(0, 12) + '…';
  }

  function formatGold(amount) {
    const n = Math.max(0, Math.round(Number(amount) || 0));
    return `${n}g`;
  }

  function formatTimer(sec) {
    const s = Math.max(0, Math.ceil(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function clampInt(val, min, max, fallback) {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function normalizeHeroAttr(attr) {
    return attr === 'all' ? 'uni' : attr;
  }

  function getAttrShort(attr) {
    const k = normalizeHeroAttr(attr);
    return k === 'str' ? 'STR' : k === 'agi' ? 'AGI' : k === 'int' ? 'INT' : 'UNI';
  }

  function getInitials(name) {
    if (!name) return '?';
    const cleaned = String(name).replace(/[^a-zA-Z0-9\s-]/g, '').trim();
    const parts = cleaned.split(/[\s-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase() || '?';
  }

  // -------------------------------------------------------------------------
  // State Defaults & Normalization
  // -------------------------------------------------------------------------

  function normalizeDraftMode(mode) {
    return MODES.includes(mode) ? mode : 'general';
  }

  function createDefaultCM() {
    return {
      firstPick: 'radiant',
      steps: [],
      timerSec: 30,
      timerEnabled: false,
      reserve: {
        radiant: CM_DEFAULT_RESERVE_SEC,
        dire: CM_DEFAULT_RESERVE_SEC,
      },
    };
  }

  function createDefaultAuction() {
    return {
      budget: 1000,
      minIncrement: 25,
      maxPerTeam: 5,
      timerSec: 12,
      timerEnabled: true,
      activeHeroId: null,
      currentBid: 0,
      leadingTeam: null,
      sold: [],
      preBanMode: false,
    };
  }

  function normalizeCM(raw, heroMap) {
    const def = createDefaultCM();
    if (!raw || typeof raw !== 'object') return def;

    const firstPick = raw.firstPick === 'dire' ? 'dire' : 'radiant';
    const timerSec = clampInt(raw.timerSec, 5, 180, def.timerSec);
    const timerEnabled = raw.timerEnabled === true;

    const steps = [];
    const seenHeroes = new Set();
    if (Array.isArray(raw.steps)) {
      for (const item of raw.steps) {
        if (!item || typeof item !== 'object') continue;
        if (steps.length >= CM_TEMPLATE.length) break;
        const heroId = Number(item.heroId);
        if (heroMap && !heroMap.has(heroId)) continue;
        if (seenHeroes.has(heroId)) continue;
        const action = item.action === 'pick' ? 'pick' : 'ban';
        const actingTeam = item.actingTeam === 'dire' ? 'dire' : 'radiant';
        const targetTeam = item.targetTeam === 'dire' ? 'dire' : 'radiant';
        seenHeroes.add(heroId);
        steps.push({
          stepIndex: steps.length,
          heroId,
          action,
          actingTeam,
          targetTeam,
        });
      }
    }

    const rawReserve = raw.reserve && typeof raw.reserve === 'object' ? raw.reserve : {};
    const reserve = {
      radiant: clampInt(rawReserve.radiant, 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC),
      dire: clampInt(rawReserve.dire, 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC),
    };

    return { firstPick, steps, timerSec, timerEnabled, reserve };
  }

  function normalizeAuction(raw, heroMap) {
    const def = createDefaultAuction();
    if (!raw || typeof raw !== 'object') return def;

    const budget = clampInt(raw.budget, 50, 100000, def.budget);
    const minIncrement = clampInt(raw.minIncrement, 1, 10000, def.minIncrement);
    const maxPerTeam = clampInt(raw.maxPerTeam, 1, 10, def.maxPerTeam);
    const timerSec = clampInt(raw.timerSec, 3, 180, def.timerSec);
    const timerEnabled = raw.timerEnabled !== false;
    const preBanMode = raw.preBanMode === true;

    let activeHeroId = null;
    if (raw.activeHeroId !== null && raw.activeHeroId !== undefined) {
      const candidate = Number(raw.activeHeroId);
      if (Number.isFinite(candidate) && (!heroMap || heroMap.has(candidate))) {
        activeHeroId = candidate;
      }
    }

    const currentBid = activeHeroId !== null ? clampInt(raw.currentBid, 0, 1000000, 0) : 0;
    const leadingTeam =
      activeHeroId !== null && (raw.leadingTeam === 'radiant' || raw.leadingTeam === 'dire')
        ? raw.leadingTeam
        : null;

    const sold = [];
    const seen = new Set();
    if (Array.isArray(raw.sold)) {
      for (const item of raw.sold) {
        if (!item || typeof item !== 'object') continue;
        const heroId = Number(item.heroId);
        if (!Number.isFinite(heroId)) continue;
        if (heroMap && !heroMap.has(heroId)) continue;
        if (seen.has(heroId)) continue;
        const team = item.team === 'dire' ? 'dire' : 'radiant';
        const price = clampInt(item.price, 0, 1000000, 0);
        seen.add(heroId);
        sold.push({ heroId, team, price });
      }
    }

    return {
      budget,
      minIncrement,
      maxPerTeam,
      timerSec,
      timerEnabled,
      activeHeroId,
      currentBid,
      leadingTeam,
      sold,
      preBanMode,
    };
  }

  function ensureCM(series) {
    if (!series.cm || typeof series.cm !== 'object') {
      series.cm = createDefaultCM();
    }
    if (!Array.isArray(series.cm.steps)) series.cm.steps = [];
    if (series.cm.firstPick !== 'dire') series.cm.firstPick = 'radiant';
    if (!series.cm.reserve || typeof series.cm.reserve !== 'object') {
      series.cm.reserve = {
        radiant: CM_DEFAULT_RESERVE_SEC,
        dire: CM_DEFAULT_RESERVE_SEC,
      };
    } else {
      series.cm.reserve.radiant = clampInt(
        series.cm.reserve.radiant,
        0,
        CM_DEFAULT_RESERVE_SEC,
        CM_DEFAULT_RESERVE_SEC
      );
      series.cm.reserve.dire = clampInt(
        series.cm.reserve.dire,
        0,
        CM_DEFAULT_RESERVE_SEC,
        CM_DEFAULT_RESERVE_SEC
      );
    }
    return series.cm;
  }

  function ensureAuction(series) {
    if (!series.auction || typeof series.auction !== 'object') {
      series.auction = createDefaultAuction();
    }
    if (!Array.isArray(series.auction.sold)) series.auction.sold = [];
    return series.auction;
  }

  // -------------------------------------------------------------------------
  // CM / RCM Sequence Logic
  // -------------------------------------------------------------------------

  function getCMSequence(firstPick = 'radiant', draftMode = 'captains') {
    const fp = firstPick === 'dire' ? 'dire' : 'radiant';
    const sp = otherTeam(fp);
    const isRcm = draftMode === 'reverse_captains';

    return CM_TEMPLATE.map((tpl, stepIndex) => {
      const actingTeam = tpl.pickOrder === 'FP' ? fp : sp;
      const targetTeam =
        tpl.action === 'pick' && isRcm ? otherTeam(actingTeam) : actingTeam;
      return {
        stepIndex,
        phase: tpl.phase,
        phaseLabel: tpl.phaseLabel,
        action: tpl.action,
        actingTeam,
        targetTeam,
        defaultTimer: tpl.defaultTimer,
      };
    });
  }

  function getActiveCMStep(series) {
    const cm = ensureCM(series);
    const seq = getCMSequence(cm.firstPick, series.draftMode);
    if (cm.steps.length >= seq.length) return null;
    return seq[cm.steps.length];
  }

  function getCMDefaultTimer(step) {
    if (!step) return 0;
    return step.defaultTimer || (step.phase === 1 && step.action === 'ban' ? 15 : 30);
  }

  // -------------------------------------------------------------------------
  // Auction Logic
  // -------------------------------------------------------------------------

  function getTeamAuctionStats(series, team) {
    const auc = ensureAuction(series);
    const items = auc.sold.filter((s) => s.team === team);
    const spent = items.reduce((sum, s) => sum + (Number(s.price) || 0), 0);
    const remaining = auc.budget - spent;
    const count = items.length;
    const slotsLeftAfterThis = Math.max(0, auc.maxPerTeam - count - 1);
    const maxSafeBid = Math.max(0, remaining - slotsLeftAfterThis * auc.minIncrement);
    const spentPct = auc.budget > 0 ? Math.min(100, Math.max(0, (spent / auc.budget) * 100)) : 0;
    const isFull = count >= auc.maxPerTeam;

    return {
      items,
      spent,
      remaining,
      count,
      maxPerTeam: auc.maxPerTeam,
      maxSafeBid,
      spentPct,
      isFull,
    };
  }

  function getAuctionBidIncrements(series) {
    const inc = Math.max(1, Number(ensureAuction(series).minIncrement) || 25);
    return [inc, inc * 2, inc * 4];
  }

  // -------------------------------------------------------------------------
  // Live Turn / Bid Countdown Timer (singleton interval, clean teardown)
  // -------------------------------------------------------------------------

  const timer = {
    contextKey: '',
    remaining: 30,
    inReserve: false,
    reserve: {
      radiant: CM_DEFAULT_RESERVE_SEC,
      dire: CM_DEFAULT_RESERVE_SEC,
    },
    actingTeam: null,
    isCM: false,
    activeSeries: null,
    running: false,
    paused: false,
    pausedBy: '',
    intervalId: null,
    customBids: { radiant: '', dire: '' },
  };

  function normalizeReserveBank(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      radiant: clampInt(src.radiant, 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC),
      dire: clampInt(src.dire, 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC),
    };
  }

  function getReserveVal(team, cmObj) {
    const key = team === 'dire' ? 'dire' : 'radiant';
    if (cmObj && cmObj.reserve) {
      return clampInt(cmObj.reserve[key], 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC);
    }
    if (timer.activeSeries && timer.isCM && timer.activeSeries.cm && timer.activeSeries.cm.reserve) {
      return clampInt(timer.activeSeries.cm.reserve[key], 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC);
    }
    return clampInt(timer.reserve[key], 0, CM_DEFAULT_RESERVE_SEC, CM_DEFAULT_RESERVE_SEC);
  }

  function setReserveVal(team, value) {
    const key = team === 'dire' ? 'dire' : 'radiant';
    const next = clampInt(value, 0, CM_DEFAULT_RESERVE_SEC, 0);
    timer.reserve[key] = next;
    if (timer.activeSeries && timer.isCM) {
      const cm = ensureCM(timer.activeSeries);
      cm.reserve[key] = next;
    }
    return next;
  }

  function bindTimerSeriesMeta(series) {
    timer.activeSeries = series || null;
    if (!series) {
      timer.isCM = false;
      timer.actingTeam = null;
      return;
    }
    const mode = normalizeDraftMode(series.draftMode);
    if (mode === 'captains' || mode === 'reverse_captains') {
      const cm = ensureCM(series);
      const step = getActiveCMStep(series);
      timer.isCM = true;
      timer.actingTeam = step ? step.actingTeam : null;
      timer.reserve = normalizeReserveBank(cm.reserve);
    } else {
      timer.isCM = false;
      timer.actingTeam = null;
    }
  }

  function getTimerDisplayState() {
    const useReserve = Boolean(timer.isCM && timer.inReserve && timer.actingTeam);
    const value = useReserve ? getReserveVal(timer.actingTeam) : Math.max(0, Number(timer.remaining) || 0);
    const isWarn = useReserve ? value > 0 && value <= 30 : value > 0 && value <= 5;
    const isZero = value <= 0;
    return {
      useReserve,
      value,
      text: formatTimer(value),
      modeLabel: useReserve ? 'RESERVE' : timer.isCM ? 'BASE' : '',
      showMode: timer.isCM,
      isWarn,
      isZero,
    };
  }

  function clearTimerInterval() {
    if (timer.intervalId !== null) {
      clearInterval(timer.intervalId);
      timer.intervalId = null;
    }
    timer.running = false;
  }

  function clearPauseState() {
    timer.paused = false;
    timer.pausedBy = '';
  }

  function renderPauseOverlay() {
    const overlay = document.getElementById('draftPauseOverlay');
    if (!overlay) return;
    const show = Boolean(timer.paused);
    overlay.hidden = !show;
    if (!show) return;

    const disp = getTimerDisplayState();
    const byEl = document.getElementById('pauseOverlayBy');
    if (byEl) {
      const who = String(timer.pausedBy || '').trim();
      byEl.textContent = who ? `Paused by ${who}` : 'Draft paused';
    }

    const modeEl = document.getElementById('pauseOverlayMode');
    if (modeEl) {
      modeEl.hidden = !disp.useReserve;
      modeEl.textContent = 'RESERVE';
    }

    const clockEl = document.getElementById('pauseOverlayClock');
    if (clockEl) {
      clockEl.textContent = disp.text;
    }

    const isSpectator =
      typeof window !== 'undefined' &&
      window.LIVE_SESSION &&
      typeof window.LIVE_SESSION.isActive === 'function' &&
      window.LIVE_SESSION.isActive() &&
      typeof window.LIVE_SESSION.isSpectator === 'function' &&
      window.LIVE_SESSION.isSpectator();

    const resumeBtn = document.getElementById('pauseResumeBtn');
    if (resumeBtn) {
      resumeBtn.hidden = Boolean(isSpectator);
    }

    const specHint = document.getElementById('pauseSpectatorHint');
    if (specHint) {
      specHint.hidden = !isSpectator;
    }
  }

  function stopTimer() {
    clearTimerInterval();
    clearPauseState();
    timer.contextKey = '';
    timer.inReserve = false;
    timer.actingTeam = null;
    timer.isCM = false;
    timer.activeSeries = null;
    renderPauseOverlay();
  }

  function getTimerMeta(series) {
    const mode = normalizeDraftMode(series.draftMode);
    if (mode === 'captains' || mode === 'reverse_captains') {
      const step = getActiveCMStep(series);
      if (!step) {
        return { key: `${series.id}:${mode}:done`, defaultSec: 0, autoStart: false, active: false };
      }
      return {
        key: `${series.id}:${mode}:step:${step.stepIndex}:${series.cm.firstPick}`,
        defaultSec: getCMDefaultTimer(step),
        autoStart: Boolean(series.cm.timerEnabled),
        active: true,
      };
    }
    if (mode === 'auction') {
      const auc = ensureAuction(series);
      if (auc.activeHeroId === null) {
        return { key: `${series.id}:auction:idle`, defaultSec: auc.timerSec, autoStart: false, active: false };
      }
      return {
        key: `${series.id}:auction:hero:${auc.activeHeroId}`,
        defaultSec: clampInt(auc.timerSec, 3, 180, 12),
        autoStart: Boolean(auc.timerEnabled),
        active: true,
      };
    }
    return { key: `${series.id}:general`, defaultSec: 0, autoStart: false, active: false };
  }

  function updateTimerDomOnly() {
    const stage = document.getElementById('draftStage');
    if (!stage) {
      renderPauseOverlay();
      return;
    }
    const nodes = stage.querySelectorAll('.draft-timer');
    const disp = getTimerDisplayState();

    const mobileTimer = document.getElementById('mobileTimer');
    if (mobileTimer) {
      mobileTimer.hidden = !nodes.length;
      mobileTimer.textContent = disp.text;
    }

    nodes.forEach((node) => {
      const modeEl = node.querySelector('.draft-timer-mode');
      if (modeEl) {
        modeEl.textContent = disp.modeLabel;
        modeEl.hidden = !disp.showMode;
      }
      const valEl = node.querySelector('.draft-timer-value');
      if (valEl) valEl.textContent = disp.text;
      else node.textContent = disp.text;
      node.classList.toggle('is-reserve', disp.useReserve);
      node.classList.toggle('is-warning', disp.isWarn);
      node.classList.toggle('is-expired', disp.isZero);
      node.classList.toggle('is-running', timer.running);
      node.classList.toggle('is-paused', !timer.running && !disp.isZero);
    });

    stage.querySelectorAll('.cm-reserve-badge[data-reserve-team]').forEach((badge) => {
      const team = badge.dataset.reserveTeam === 'dire' ? 'dire' : 'radiant';
      const val = getReserveVal(team);
      badge.textContent = `Reserve ${formatTimer(val)}`;
      badge.classList.toggle(
        'is-active',
        Boolean(timer.isCM && timer.inReserve && timer.actingTeam === team && val > 0)
      );
      badge.classList.toggle('is-warning', val <= 30 && val > 0);
      badge.classList.toggle('is-expired', val <= 0);
    });

    const toggleBtn = stage.querySelector('[data-action="timer-toggle"]');
    if (toggleBtn) {
      toggleBtn.textContent = timer.running ? 'Pause' : 'Start';
    }

    renderPauseOverlay();
  }

  function startTimerInterval() {
    if (timer.intervalId !== null) clearInterval(timer.intervalId);

    // Determine whether we can tick base time or acting team's reserve bank
    if (timer.isCM && timer.actingTeam) {
      if (timer.remaining > 0 && !timer.inReserve) {
        timer.inReserve = false;
      } else {
        const resVal = getReserveVal(timer.actingTeam);
        if (resVal <= 0) {
          timer.running = false;
          updateTimerDomOnly();
          return;
        }
        timer.remaining = 0;
        timer.inReserve = true;
      }
    } else if (timer.remaining <= 0) {
      timer.inReserve = false;
      timer.running = false;
      updateTimerDomOnly();
      return;
    } else {
      timer.inReserve = false;
    }

    timer.running = true;
    clearPauseState();
    timer.intervalId = setInterval(() => {
      if (timer.isCM && timer.actingTeam) {
        if (!timer.inReserve && timer.remaining > 0) {
          timer.remaining = Math.max(0, timer.remaining - 1);
          if (timer.remaining === 0) {
            if (getReserveVal(timer.actingTeam) > 0) {
              timer.inReserve = true;
            } else {
              clearTimerInterval();
            }
          }
        } else {
          timer.inReserve = true;
          const nextRes = setReserveVal(timer.actingTeam, getReserveVal(timer.actingTeam) - 1);
          if (nextRes <= 0) {
            clearTimerInterval();
          }
        }
        updateTimerDomOnly();
        return;
      }

      timer.inReserve = false;
      timer.remaining = Math.max(0, timer.remaining - 1);
      updateTimerDomOnly();
      if (timer.remaining <= 0) {
        clearTimerInterval();
        updateTimerDomOnly();
      }
    }, 1000);
    updateTimerDomOnly();
  }

  function syncTimerContext(series) {
    const meta = getTimerMeta(series);
    bindTimerSeriesMeta(series);
    if (meta.key === timer.contextKey) return;

    clearTimerInterval();
    clearPauseState();
    timer.contextKey = meta.key;
    timer.remaining = meta.defaultSec;
    timer.inReserve = false;

    const isRemoteClient =
      typeof window !== 'undefined' &&
      window.LIVE_SESSION &&
      typeof window.LIVE_SESSION.isClient === 'function' &&
      window.LIVE_SESSION.isClient();

    if (!isRemoteClient && meta.active && meta.autoStart && meta.defaultSec > 0) {
      startTimerInterval();
    } else {
      renderPauseOverlay();
    }
  }

  function getTimerSnapshot() {
    const reserve = {
      radiant: getReserveVal('radiant'),
      dire: getReserveVal('dire'),
    };
    const inReserve = Boolean(timer.isCM && timer.inReserve && timer.actingTeam);
    const activeLeft = inReserve ? reserve[timer.actingTeam] : Math.max(0, Number(timer.remaining) || 0);
    return {
      contextKey: timer.contextKey,
      remaining: timer.remaining,
      inReserve,
      actingTeam: timer.actingTeam,
      reserve,
      running: timer.running,
      paused: Boolean(timer.paused),
      pausedBy: timer.pausedBy || '',
      endsAt: timer.running ? Date.now() + activeLeft * 1000 : null,
    };
  }

  function applyRemoteTimerSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return;
    clearTimerInterval();
    if (typeof snap.contextKey === 'string') {
      timer.contextKey = snap.contextKey;
    }
    if (snap.actingTeam === 'radiant' || snap.actingTeam === 'dire') {
      timer.actingTeam = snap.actingTeam;
    }
    if (snap.reserve && typeof snap.reserve === 'object') {
      const normalized = normalizeReserveBank(snap.reserve);
      timer.reserve = normalized;
      if (timer.activeSeries && timer.isCM) {
        const cm = ensureCM(timer.activeSeries);
        cm.reserve.radiant = normalized.radiant;
        cm.reserve.dire = normalized.dire;
      }
    }

    timer.inReserve = Boolean(timer.isCM && snap.inReserve);
    timer.paused = Boolean(snap.paused && !snap.running);
    timer.pausedBy = timer.paused && typeof snap.pausedBy === 'string' ? snap.pausedBy : '';

    if (snap.running && Number.isFinite(Number(snap.endsAt))) {
      const left = Math.max(0, Math.ceil((Number(snap.endsAt) - Date.now()) / 1000));
      if (timer.inReserve && timer.isCM && timer.actingTeam) {
        timer.remaining = 0;
        setReserveVal(timer.actingTeam, left);
        if (left > 0) {
          startTimerInterval();
        } else {
          updateTimerDomOnly();
        }
      } else {
        timer.remaining = left;
        if (left > 0) {
          startTimerInterval();
        } else if (timer.isCM && timer.actingTeam && getReserveVal(timer.actingTeam) > 0) {
          timer.inReserve = true;
          startTimerInterval();
        } else {
          updateTimerDomOnly();
        }
      }
    } else {
      timer.remaining = Math.max(0, Number(snap.remaining) || 0);
      updateTimerDomOnly();
    }
  }

  function checkSessionIntercept(ctx, payload) {
    if (ctx && typeof ctx.sessionIntercept === 'function') {
      return Boolean(ctx.sessionIntercept(payload));
    }
    return false;
  }

  function toggleTimer(series, actorLabel) {
    const meta = getTimerMeta(series);
    if (!meta.active) return;

    bindTimerSeriesMeta(series);
    if (timer.contextKey !== meta.key) {
      timer.contextKey = meta.key;
      timer.remaining = meta.defaultSec;
      timer.inReserve = false;
    }

    const mode = normalizeDraftMode(series.draftMode);
    const isCMMode = mode === 'captains' || mode === 'reverse_captains';

    if (timer.running) {
      clearTimerInterval();
      timer.paused = true;
      timer.pausedBy = actorLabel || 'Draft paused';
      if (isCMMode) {
        ensureCM(series).timerEnabled = false;
      }
      updateTimerDomOnly();
    } else {
      clearPauseState();
      if (isCMMode && timer.actingTeam) {
        if (timer.remaining <= 0 || timer.inReserve) {
          if (getReserveVal(timer.actingTeam) <= 0) {
            updateTimerDomOnly();
            return;
          }
          timer.remaining = 0;
          timer.inReserve = true;
        }
        ensureCM(series).timerEnabled = true;
      } else {
        timer.inReserve = false;
        if (timer.remaining <= 0) timer.remaining = meta.defaultSec;
      }
      startTimerInterval();
    }
  }

  function resetTimer(series) {
    const meta = getTimerMeta(series);
    clearTimerInterval();
    clearPauseState();
    bindTimerSeriesMeta(series);
    timer.contextKey = meta.key;
    timer.remaining = meta.defaultSec;
    timer.inReserve = false;
    updateTimerDomOnly();
  }

  function getRoleActorLabel(series, role) {
    if (role === 'host' || role === 'host_radiant' || role === 'host_dire') return 'Host';
    if (role === 'admin') return 'Co-Admin';
    if (role === 'radiant') return `${teamLabel(series, 'radiant')} Captain`;
    if (role === 'dire') return `${teamLabel(series, 'dire')} Captain`;
    return '';
  }

  function notifyTimerToggle(series, ctx, opts) {
    if (!opts || !opts.byRole || !ctx || typeof ctx.showToast !== 'function') return;
    const actor = getRoleActorLabel(series, opts.byRole);
    if (!actor) return;
    ctx.showToast(`${actor} ${timer.running ? 'resumed' : 'paused'} the timer`);
  }

  window.addEventListener('beforeunload', clearTimerInterval);

  // -------------------------------------------------------------------------
  // Lifecycle Hooks for app.js
  // -------------------------------------------------------------------------

  function resetForNextGame(series) {
    clearTimerInterval();
    clearPauseState();
    timer.contextKey = '';
    timer.inReserve = false;
    timer.reserve = {
      radiant: CM_DEFAULT_RESERVE_SEC,
      dire: CM_DEFAULT_RESERVE_SEC,
    };
    timer.customBids = { radiant: '', dire: '' };
    renderPauseOverlay();

    if (series.cm) {
      series.cm.steps = [];
      series.cm.reserve = {
        radiant: CM_DEFAULT_RESERVE_SEC,
        dire: CM_DEFAULT_RESERVE_SEC,
      };
    }
    if (series.auction) {
      series.auction.activeHeroId = null;
      series.auction.currentBid = 0;
      series.auction.leadingTeam = null;
      series.auction.sold = [];
    }
  }

  function resetForSeriesReset(series) {
    resetForNextGame(series);
  }

  function onHeroUnlocked(series, heroId) {
    const id = Number(heroId);
    let changed = false;

    if (series.auction) {
      if (series.auction.activeHeroId === id) {
        series.auction.activeHeroId = null;
        series.auction.currentBid = 0;
        series.auction.leadingTeam = null;
        clearTimerInterval();
        changed = true;
      }
      const prevLen = series.auction.sold.length;
      series.auction.sold = series.auction.sold.filter((s) => Number(s.heroId) !== id);
      if (series.auction.sold.length !== prevLen) changed = true;
    }

    if (series.cm && Array.isArray(series.cm.steps) && series.cm.steps.length > 0) {
      const prevLen = series.cm.steps.length;
      series.cm.steps = series.cm.steps
        .filter((s) => Number(s.heroId) !== id)
        .map((s, idx) => ({ ...s, stepIndex: idx }));
      if (series.cm.steps.length !== prevLen) {
        clearTimerInterval();
        changed = true;
      }
    }

    return changed;
  }

  // -------------------------------------------------------------------------
  // Pool Hero Click Handling (CM / RCM / Auction)
  // -------------------------------------------------------------------------

  function handlePoolHeroClick(heroId, series, computed, ctx) {
    const mode = normalizeDraftMode(series.draftMode);
    if (mode === 'general') return false;

    if (timer.paused) {
      if (ctx && typeof ctx.showToast === 'function') {
        ctx.showToast('Draft is paused — resume to continue.', 'info');
      }
      return true;
    }

    const hero = ctx.heroMap.get(heroId);
    if (!hero) return true;

    const st = computed.heroStates.get(heroId);
    if (!st) return true;

    // Locked from history or already marked in this game → open inspect modal
    if (st.status !== 'available') {
      ctx.openHeroModal(heroId);
      return true;
    }

    if (mode === 'captains' || mode === 'reverse_captains') {
      const cm = ensureCM(series);
      const activeStep = getActiveCMStep(series);
      if (!activeStep) {
        ctx.showToast('All 24 draft steps complete! Click Finish Game to save.', 'info');
        return true;
      }

      if (checkSessionIntercept(ctx, { type: 'cm_pick', heroId: hero.id, activeStep })) {
        return true;
      }

      ctx.pushUndo(series);

      cm.steps.push({
        stepIndex: activeStep.stepIndex,
        heroId: hero.id,
        action: activeStep.action,
        actingTeam: activeStep.actingTeam,
        targetTeam: activeStep.targetTeam,
      });

      const isRcmPick = mode === 'reverse_captains' && activeStep.action === 'pick';
      const status = activeStep.action === 'ban' ? 'ban' : activeStep.targetTeam;
      const actingName = teamLabel(series, activeStep.actingTeam);
      const targetName = teamLabel(series, activeStep.targetTeam);
      const note = isRcmPick ? `Drafted by ${actingName}` : '';

      series.currentMarks[hero.id] = {
        status,
        note,
        ts: Date.now(),
        gameNumber: series.currentGame,
      };
      if (series.manualUnlocks && series.manualUnlocks[hero.id]) {
        delete series.manualUnlocks[hero.id];
      }

      ctx.saveState();
      ctx.renderAll();

      if (activeStep.action === 'ban') {
        ctx.showToast(`${actingName} banned ${hero.name} (Step ${activeStep.stepIndex + 1}/24)`);
      } else if (isRcmPick) {
        ctx.showToast(
          `${actingName} drafted ${hero.name} FOR ${targetName}! (Step ${activeStep.stepIndex + 1}/24)`,
          'success'
        );
      } else {
        ctx.showToast(`${actingName} picked ${hero.name} (Step ${activeStep.stepIndex + 1}/24)`, 'success');
      }
      return true;
    }

    if (mode === 'auction') {
      const auc = ensureAuction(series);
      if (auc.preBanMode) {
        if (checkSessionIntercept(ctx, { type: 'auction_preban', heroId: hero.id })) {
          return true;
        }
        ctx.pushUndo(series);
        series.currentMarks[hero.id] = {
          status: 'ban',
          note: 'Auction pre-ban',
          ts: Date.now(),
          gameNumber: series.currentGame,
        };
        if (series.manualUnlocks && series.manualUnlocks[hero.id]) {
          delete series.manualUnlocks[hero.id];
        }
        ctx.saveState();
        ctx.renderAll();
        ctx.showToast(`Pre-banned ${hero.name}`);
        return true;
      }

      if (checkSessionIntercept(ctx, { type: 'auction_nominate', heroId: hero.id })) {
        return true;
      }

      // Nominate onto Auction Block
      return nominateHero(series, hero.id, ctx);
    }

    return false;
  }

  function nominateHero(series, heroId, ctx) {
    const hero = ctx.heroMap.get(Number(heroId));
    if (!hero) return false;
    const auc = ensureAuction(series);
    ctx.pushUndo(series);
    auc.activeHeroId = hero.id;
    auc.currentBid = 0;
    auc.leadingTeam = null;
    timer.customBids = { radiant: '', dire: '' };
    clearTimerInterval();
    timer.contextKey = '';
    ctx.saveState();
    ctx.renderAll();
    ctx.showToast(`On the block: ${hero.name}!`);
    return true;
  }

  function nominateRandomHero(series, computed, ctx) {
    const avail = computed && computed.available ? computed.available : [];
    if (avail.length === 0) {
      ctx.showToast('No remaining heroes left to nominate.', 'error');
      return false;
    }
    const pick = avail[Math.floor(Math.random() * avail.length)].hero;
    ctx.pushUndo(series);
    const auc = ensureAuction(series);
    auc.activeHeroId = pick.id;
    auc.currentBid = 0;
    auc.leadingTeam = null;
    timer.customBids = { radiant: '', dire: '' };
    clearTimerInterval();
    timer.contextKey = '';
    ctx.saveState();
    ctx.renderAll();
    ctx.showToast(`Nominated ${pick.name} onto the block!`);
    return true;
  }

  function runCMAction(action, series, ctx, opts = {}) {
    const cm = ensureCM(series);
    if (action === 'set_first_pick') {
      if (cm.steps.length > 0) return false;
      const targetTeam = opts.payload && opts.payload.team === 'dire' ? 'dire' : 'radiant';
      if (cm.firstPick === targetTeam) return false;
      ctx.pushUndo(series);
      cm.firstPick = targetTeam;
      clearTimerInterval();
      timer.contextKey = '';
      ctx.saveState();
      ctx.renderAll();
      const fpName = teamLabel(series, cm.firstPick);
      const lpName = teamLabel(series, otherTeam(cm.firstPick));
      ctx.showToast(`First Pick: ${fpName} • Last Pick: ${lpName}`);
      return true;
    }
    if (action === 'timer_toggle') {
      const actorLabel = getRoleActorLabel(series, opts.byRole) || opts.actorLabel || 'Host';
      toggleTimer(series, actorLabel);
      notifyTimerToggle(series, ctx, opts);
      if (ctx.onTimerSync) ctx.onTimerSync();
      ctx.saveState();
      return true;
    }
    if (action === 'timer_reset') {
      resetTimer(series);
      if (ctx.onTimerSync) ctx.onTimerSync();
      return true;
    }
    if (action === 'undo') {
      if (cm.steps.length === 0) return false;
      ctx.pushUndo(series);
      const popped = cm.steps.pop();
      if (popped && series.currentMarks[popped.heroId]) {
        delete series.currentMarks[popped.heroId];
      }
      clearTimerInterval();
      timer.contextKey = '';
      ctx.saveState();
      ctx.renderAll();
      const hero = ctx.heroMap.get(Number(popped?.heroId));
      ctx.showToast(hero ? `Undid step: ${hero.name}` : 'Undid last draft step');
      return true;
    }
    if (action === 'swap') {
      if (cm.steps.length > 0) return false;
      ctx.pushUndo(series);
      cm.firstPick = otherTeam(cm.firstPick);
      clearTimerInterval();
      timer.contextKey = '';
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(`First pick swapped to ${teamLabel(series, cm.firstPick)}`);
      return true;
    }
    if (action === 'reset') {
      if (cm.steps.length === 0) return false;
      if (!opts.skipConfirm) {
        const ok = window.confirm('Reset all current draft steps (keeps prior match history intact)?');
        if (!ok) return false;
      }
      ctx.pushUndo(series);
      for (const step of cm.steps) {
        delete series.currentMarks[step.heroId];
      }
      cm.steps = [];
      cm.reserve = {
        radiant: CM_DEFAULT_RESERVE_SEC,
        dire: CM_DEFAULT_RESERVE_SEC,
      };
      clearTimerInterval();
      clearPauseState();
      timer.contextKey = '';
      timer.inReserve = false;
      timer.reserve = {
        radiant: CM_DEFAULT_RESERVE_SEC,
        dire: CM_DEFAULT_RESERVE_SEC,
      };
      renderPauseOverlay();
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast('Reset draft steps for this game');
      return true;
    }
    return false;
  }

  function runAuctionAction(action, heroId, payload, series, ctx, opts = {}) {
    const auc = ensureAuction(series);
    if (action === 'timer_toggle') {
      const actorLabel = getRoleActorLabel(series, opts.byRole) || opts.actorLabel || 'Host';
      toggleTimer(series, actorLabel);
      notifyTimerToggle(series, ctx, opts);
      if (ctx.onTimerSync) ctx.onTimerSync();
      ctx.saveState();
      return true;
    }
    if (action === 'timer_reset') {
      resetTimer(series);
      if (ctx.onTimerSync) ctx.onTimerSync();
      return true;
    }
    if (action === 'sold') {
      if (auc.activeHeroId === null || !auc.leadingTeam) {
        ctx.showToast('Place at least one bid before marking Sold!', 'error');
        return false;
      }
      const hero = ctx.heroMap.get(Number(auc.activeHeroId));
      const team = auc.leadingTeam;
      const price = Math.max(0, Math.floor(Number(auc.currentBid) || 0));

      ctx.pushUndo(series);
      auc.sold = auc.sold.filter((s) => Number(s.heroId) !== Number(auc.activeHeroId));
      auc.sold.push({ heroId: auc.activeHeroId, team, price });
      series.currentMarks[auc.activeHeroId] = {
        status: team,
        note: `Auction: ${formatGold(price)}`,
        ts: Date.now(),
        gameNumber: series.currentGame,
      };
      if (series.manualUnlocks && series.manualUnlocks[auc.activeHeroId]) {
        delete series.manualUnlocks[auc.activeHeroId];
      }

      auc.activeHeroId = null;
      auc.currentBid = 0;
      auc.leadingTeam = null;
      timer.customBids = { radiant: '', dire: '' };
      clearTimerInterval();
      timer.contextKey = '';

      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(
        `SOLD! ${hero ? hero.name : 'Hero'} → ${teamLabel(series, team)} for ${formatGold(price)}`,
        'success'
      );
      return true;
    }
    if (action === 'ban') {
      if (auc.activeHeroId === null) return false;
      const hero = ctx.heroMap.get(Number(auc.activeHeroId));
      ctx.pushUndo(series);
      series.currentMarks[auc.activeHeroId] = {
        status: 'ban',
        note: 'Auction skipped/banned',
        ts: Date.now(),
        gameNumber: series.currentGame,
      };
      auc.activeHeroId = null;
      auc.currentBid = 0;
      auc.leadingTeam = null;
      timer.customBids = { radiant: '', dire: '' };
      clearTimerInterval();
      timer.contextKey = '';
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(`Skipped & banned ${hero ? hero.name : 'hero'}`);
      return true;
    }
    if (action === 'return') {
      if (auc.activeHeroId === null) return false;
      const hero = ctx.heroMap.get(Number(auc.activeHeroId));
      ctx.pushUndo(series);
      auc.activeHeroId = null;
      auc.currentBid = 0;
      auc.leadingTeam = null;
      timer.customBids = { radiant: '', dire: '' };
      clearTimerInterval();
      timer.contextKey = '';
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(`Returned ${hero ? hero.name : 'hero'} to pool`);
      return true;
    }
    if (action === 'refund') {
      const targetId = Number(heroId);
      const soldEntry = auc.sold.find((s) => Number(s.heroId) === targetId);
      if (!soldEntry) return false;
      const hero = ctx.heroMap.get(targetId);
      ctx.pushUndo(series);
      auc.sold = auc.sold.filter((s) => Number(s.heroId) !== targetId);
      delete series.currentMarks[targetId];
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(
        `Refunded ${hero ? hero.name : 'hero'} (${formatGold(soldEntry.price)}) to ${teamLabel(series, soldEntry.team)}`,
        'success'
      );
      return true;
    }
    if (action === 'reset') {
      if (auc.sold.length === 0 && auc.activeHeroId === null) return false;
      if (!opts.skipConfirm) {
        const ok = window.confirm('Reset current auction bids and sold heroes (keeps prior match history intact)?');
        if (!ok) return false;
      }
      ctx.pushUndo(series);
      for (const s of auc.sold) {
        delete series.currentMarks[s.heroId];
      }
      auc.sold = [];
      auc.activeHeroId = null;
      auc.currentBid = 0;
      auc.leadingTeam = null;
      timer.customBids = { radiant: '', dire: '' };
      clearTimerInterval();
      clearPauseState();
      timer.contextKey = '';
      renderPauseOverlay();
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast('Reset auction for this game');
      return true;
    }
    if (action === 'preban') {
      const checked = Boolean(payload && payload.value);
      auc.preBanMode = checked;
      ctx.saveState();
      ctx.renderAll();
      ctx.showToast(
        checked
          ? 'Auction Pre-Ban Mode ON — clicks ban heroes instantly'
          : 'Auction Pre-Ban Mode OFF — clicks nominate heroes'
      );
      return true;
    }
    if (action === 'config') {
      const cfg = payload && payload.cfg;
      const val = payload && payload.value;
      ctx.pushUndo(series);
      if (cfg === 'budget') {
        auc.budget = clampInt(val, 50, 100000, 1000);
      } else if (cfg === 'minIncrement') {
        auc.minIncrement = clampInt(val, 1, 10000, 25);
      } else if (cfg === 'timerSec') {
        auc.timerSec = clampInt(val, 3, 180, 12);
        if (auc.activeHeroId !== null) {
          timer.remaining = auc.timerSec;
        }
      }
      ctx.saveState();
      ctx.renderAll();
      return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Action Dock Hint Rendering
  // -------------------------------------------------------------------------

  function renderDockHint(series, computed, els) {
    const mode = normalizeDraftMode(series.draftMode);
    const isGeneral = mode === 'general';

    if (els.generalBrushWrap) els.generalBrushWrap.hidden = !isGeneral;
    if (els.specialModeDockHint) els.specialModeDockHint.hidden = isGeneral;

    if (isGeneral) return;

    const meta = MODE_META[mode];
    if (els.specialModePill) {
      els.specialModePill.textContent = meta.label;
      els.specialModePill.dataset.draftMode = mode;
    }

    if (els.specialModeDesc) {
      if (mode === 'captains' || mode === 'reverse_captains') {
        const step = getActiveCMStep(series);
        if (!step) {
          els.specialModeDesc.textContent =
            'Draft complete (24/24)! Click Finish Game to save and advance.';
        } else {
          const actor = teamLabel(series, step.actingTeam);
          const target = teamLabel(series, step.targetTeam);
          if (step.action === 'ban') {
            els.specialModeDesc.textContent = `Step ${step.stepIndex + 1}/24 — ${actor} to BAN a hero.`;
          } else if (mode === 'reverse_captains') {
            els.specialModeDesc.textContent = `Step ${step.stepIndex + 1}/24 — ${actor} picks FOR ${target}!`;
          } else {
            els.specialModeDesc.textContent = `Step ${step.stepIndex + 1}/24 — ${actor} to PICK a hero.`;
          }
        }
      } else if (mode === 'auction') {
        const auc = ensureAuction(series);
        if (auc.preBanMode) {
          els.specialModeDesc.textContent =
            'Pre-Ban Mode ON — clicking any remaining hero bans it instantly.';
        } else if (auc.activeHeroId !== null) {
          els.specialModeDesc.textContent =
            'Bidding live! Place bids in the draft or click another hero to swap the block.';
        } else {
          els.specialModeDesc.textContent =
            'Click any remaining hero (or press Random Hero) to start bidding.';
        }
      } else {
        els.specialModeDesc.textContent = meta.desc;
      }
    }
  }

  // -------------------------------------------------------------------------
  // HTML Renderers
  // -------------------------------------------------------------------------

  function renderStage(container, series, computed, helpers) {
    if (!container) return;
    const mode = normalizeDraftMode(series.draftMode);

    if (mode === 'general') {
      clearTimerInterval();
      clearPauseState();
      timer.contextKey = '';
      renderPauseOverlay();
      container.hidden = true;
      container.innerHTML = '';
      return;
    }

    syncTimerContext(series);
    container.hidden = false;

    if (mode === 'captains' || mode === 'reverse_captains') {
      container.innerHTML = renderCMStage(series, helpers);
      updateTimerDomOnly();
    } else if (mode === 'auction') {
      container.innerHTML = renderAuctionStage(series, computed, helpers);
      updateTimerDomOnly();
    }
  }

  function renderCMStage(series, helpers) {
    const cm = ensureCM(series);
    const isRcm = series.draftMode === 'reverse_captains';
    const seq = getCMSequence(cm.firstPick, series.draftMode);
    const activeStep = seq[cm.steps.length] || null;
    const recordedByIndex = new Map(cm.steps.map((s) => [s.stepIndex, s]));

    // Phase pill & active turn banner
    let phaseLabel = 'Draft Complete';
    let turnClass = 'turn-done';
    let turnText = 'All 24 steps complete — ready to Finish Game!';
    let rcmTagHtml = '';

    if (activeStep) {
      phaseLabel = activeStep.phaseLabel;
      turnClass = `turn-${activeStep.actingTeam}`;
      const actingName = teamLabel(series, activeStep.actingTeam);
      const targetName = teamLabel(series, activeStep.targetTeam);
      const actionWord = activeStep.action === 'ban' ? 'BAN' : 'PICK';

      if (isRcm && activeStep.action === 'pick') {
        turnText = `${actingName} → PICK FOR ${targetName}`;
        rcmTagHtml = `<span class="turn-rcm-tag">Reverse CM</span>`;
      } else {
        turnText = `${actingName} • ${actionWord}`;
        if (isRcm) {
          rcmTagHtml = `<span class="turn-rcm-tag">Reverse CM</span>`;
        }
      }
    }

    const stepBadge = activeStep
      ? `Step ${activeStep.stepIndex + 1} / ${seq.length}`
      : `${seq.length} / ${seq.length}`;

    const timerDisp = getTimerDisplayState();
    const timerReserveCls = timerDisp.useReserve ? ' is-reserve' : '';
    const timerWarn = timerDisp.isWarn ? ' is-warning' : '';
    const timerZero = timerDisp.isZero ? ' is-expired' : '';
    const timerStateCls = timer.running ? ' is-running' : !timerDisp.isZero ? ' is-paused' : '';

    // 24-step progress pips
    const pipsHtml = seq
      .map((s) => {
        const done = recordedByIndex.has(s.stepIndex);
        const active = activeStep && activeStep.stepIndex === s.stepIndex;
        const pipClasses = [
          'cm-step-pip',
          `pip-${s.action}`,
          `pip-${s.actingTeam}`,
        ];
        if (done) pipClasses.push('is-done');
        if (active) pipClasses.push('is-active');
        const tip = `Step ${s.stepIndex + 1}: ${teamLabel(series, s.actingTeam)} ${s.action.toUpperCase()}${
          isRcm && s.action === 'pick' ? ` (for ${teamLabel(series, s.targetTeam)})` : ''
        } • ${s.phaseLabel}`;
        return `<span class="${pipClasses.join(' ')}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"></span>`;
      })
      .join('');

    // Build per-team 5 pick slots & 7 ban slots
    const buildTeamPanel = (team) => {
      const name = teamLabel(series, team);
      const isFP = cm.firstPick === team;
      const pickSlotsDef = seq.filter((s) => s.action === 'pick' && s.targetTeam === team);
      const banSlotsDef = seq.filter((s) => s.action === 'ban' && s.targetTeam === team);

      const renderSlot = (slotDef, kind, idx) => {
        const rec = recordedByIndex.get(slotDef.stepIndex);
        const isActive = activeStep && activeStep.stepIndex === slotDef.stepIndex;
        const slotCls = ['cm-slot', `slot-${kind}`];
        if (rec) slotCls.push('is-filled');
        if (isActive) slotCls.push('is-active-slot');

        if (rec) {
          const hero = helpers.heroMap.get(Number(rec.heroId));
          if (hero) {
            const attrKey = normalizeHeroAttr(hero.attr);
            const initials = getInitials(hero.name);
            const subTip =
              isRcm && kind === 'pick'
                ? `${hero.name} — Drafted by ${teamLabel(series, rec.actingTeam)}`
                : `${hero.name} — Step ${slotDef.stepIndex + 1}`;
            return `
              <button type="button" class="${slotCls.join(' ')}" data-hero-id="${hero.id}" title="${escapeHtml(subTip)}">
                <div class="cm-slot-media">
                  <img class="cm-slot-img" src="${escapeHtml(hero.img)}" alt="${escapeHtml(hero.name)}" loading="lazy" />
                  <div class="hero-monogram monogram-${attrKey}" hidden>${escapeHtml(initials)}</div>
                </div>
                <span class="cm-slot-name">${escapeHtml(shortHeroName(hero.name))}</span>
                ${
                  isRcm && kind === 'pick'
                    ? `<span class="cm-slot-sub">by ${escapeHtml(teamLabel(series, rec.actingTeam).slice(0, 8))}</span>`
                    : ''
                }
              </button>
            `;
          }
        }

        const label = kind === 'pick' ? `P${idx + 1}` : `B${idx + 1}`;
        const activeHint = isActive
          ? isRcm && kind === 'pick'
            ? `${teamLabel(series, slotDef.actingTeam).slice(0, 7)}→`
            : 'NOW'
          : `#${slotDef.stepIndex + 1}`;
        return `
          <div class="${slotCls.join(' ')}" title="Step ${slotDef.stepIndex + 1}: ${escapeHtml(slotDef.phaseLabel)}">
            <span class="cm-slot-empty-label">${label}</span>
            <span class="cm-slot-empty-step">${escapeHtml(activeHint)}</span>
          </div>
        `;
      };

      const picksHtml = pickSlotsDef.map((d, i) => renderSlot(d, 'pick', i)).join('');
      const bansHtml = banSlotsDef.map((d, i) => renderSlot(d, 'ban', i)).join('');
      const filledPicks = pickSlotsDef.filter((d) => recordedByIndex.has(d.stepIndex)).length;
      const filledBans = banSlotsDef.filter((d) => recordedByIndex.has(d.stepIndex)).length;
      const reserveVal = getReserveVal(team, cm);
      const reserveCls = [
        timer.inReserve && activeStep && activeStep.actingTeam === team && reserveVal > 0 ? 'is-active' : '',
        reserveVal <= 30 && reserveVal > 0 ? 'is-warning' : '',
        reserveVal <= 0 ? 'is-expired' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <div class="cm-team-panel team-${team}">
          <div class="cm-team-header">
            <div class="cm-team-title-wrap">
              <span class="cm-team-dot dot-${team}"></span>
              <span class="cm-team-name">${escapeHtml(name)}</span>
              <span class="cm-fp-badge ${isFP ? 'is-fp' : 'is-lp'}">${isFP ? '1st Pick' : 'Last Pick'}</span>
            </div>
            <span class="cm-reserve-badge${reserveCls ? ` ${reserveCls}` : ''}" data-reserve-team="${team}" title="Team Reserve (Extra) Time — starts at 2:10">Reserve ${escapeHtml(formatTimer(reserveVal))}</span>
            <span class="cm-team-counts">${filledPicks}/5 Picks • ${filledBans}/7 Bans</span>
          </div>
          <div class="cm-row-label">Picks (5)</div>
          <div class="cm-picks-row">${picksHtml}</div>
          <div class="cm-row-label">Bans (7)</div>
          <div class="cm-bans-row">${bansHtml}</div>
        </div>
      `;
    };

    const canSwap = cm.steps.length === 0;
    const canUndoStep = cm.steps.length > 0;
    const fpTeam = cm.firstPick;
    const lpTeam = otherTeam(cm.firstPick);
    const fpName = teamLabel(series, fpTeam);
    const lpName = teamLabel(series, lpTeam);

    const priorityBarHtml = canSwap
      ? `
        <div class="cm-priority-bar" aria-label="Pick priority">
          <div class="cm-priority-group">
            <span class="cm-priority-label">First Pick (Step 8):</span>
            <button type="button" class="cm-priority-btn btn-team-radiant${fpTeam === 'radiant' ? ' is-active' : ''}" data-action="cm-set-fp" data-team="radiant">${escapeHtml(series.teamA)}</button>
            <button type="button" class="cm-priority-btn btn-team-dire${fpTeam === 'dire' ? ' is-active' : ''}" data-action="cm-set-fp" data-team="dire">${escapeHtml(series.teamB)}</button>
          </div>
          <div class="cm-priority-group">
            <span class="cm-priority-label">Last Pick (Step 24):</span>
            <button type="button" class="cm-priority-btn btn-team-radiant${lpTeam === 'radiant' ? ' is-active' : ''}" data-action="cm-set-lp" data-team="radiant">${escapeHtml(series.teamA)}</button>
            <button type="button" class="cm-priority-btn btn-team-dire${lpTeam === 'dire' ? ' is-active' : ''}" data-action="cm-set-lp" data-team="dire">${escapeHtml(series.teamB)}</button>
          </div>
        </div>
      `
      : `
        <div class="cm-priority-bar is-locked" aria-label="Pick priority">
          <span class="cm-priority-summary">
            <span class="cm-priority-label">First Pick:</span>
            <strong class="priority-name-${fpTeam}">${escapeHtml(fpName)}</strong>
            <span class="cm-priority-sep">&bull;</span>
            <span class="cm-priority-label">Last Pick:</span>
            <strong class="priority-name-${lpTeam}">${escapeHtml(lpName)}</strong>
          </span>
        </div>
      `;

    return `
      <div class="draft-stage-card cm-stage${isRcm ? ' is-rcm' : ''}">
        <div class="draft-stage-top">
          <div class="cm-status-cluster">
            <span class="phase-pill">${escapeHtml(phaseLabel)} • ${escapeHtml(stepBadge)}</span>
            <div class="turn-banner ${turnClass}">${escapeHtml(turnText)}</div>
            ${rcmTagHtml}
          </div>

          <div class="stage-controls">
            <div class="draft-timer${timerReserveCls}${timerWarn}${timerZero}${timerStateCls}" title="Official CM turn timer (Phase 1 bans: 15s, others: 30s) + 2:10 Reserve Time per team">
              <span class="draft-timer-mode">${escapeHtml(timerDisp.modeLabel)}</span>
              <span class="draft-timer-value">${escapeHtml(timerDisp.text)}</span>
              <button type="button" class="timer-btn" data-action="timer-toggle" ${activeStep ? '' : 'disabled'}>${timer.running ? 'Pause' : 'Start'}</button>
              <button type="button" class="timer-btn" data-action="timer-reset" title="Reset current turn base timer" ${activeStep ? '' : 'disabled'}>↺</button>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="cm-undo-step" ${canUndoStep ? '' : 'disabled'}>↩ Undo Step</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="cm-swap-fp" ${canSwap ? '' : 'disabled'} title="${canSwap ? 'Swap Radiant/Dire first & last pick' : 'Can only swap before step 1'}">⇄ Swap</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-action="cm-reset-steps" ${canUndoStep ? '' : 'disabled'} title="Clears only the current game's Captain's Mode bans and picks back to Step 1 (keeps prior match history and series locks intact; undoable)">Reset Draft Steps</button>
          </div>
        </div>

        ${priorityBarHtml}

        <div class="cm-progress-bar" aria-label="24-step draft progress">${pipsHtml}</div>

        <div class="cm-rosters">
          ${buildTeamPanel('radiant')}
          ${buildTeamPanel('dire')}
        </div>
      </div>
    `;
  }

  function renderAuctionStage(series, computed, helpers) {
    const auc = ensureAuction(series);
    const radStats = getTeamAuctionStats(series, 'radiant');
    const direStats = getTeamAuctionStats(series, 'dire');
    const increments = getAuctionBidIncrements(series);
    const activeHero = auc.activeHeroId !== null ? helpers.heroMap.get(Number(auc.activeHeroId)) : null;

    const buildTeamCard = (team, stats) => {
      const name = teamLabel(series, team);
      const isLeading = activeHero && auc.leadingTeam === team;
      const rosterHtml =
        stats.items.length === 0
          ? `<div class="auction-roster-empty">No heroes bought yet.</div>`
          : stats.items
              .map((item) => {
                const hero = helpers.heroMap.get(Number(item.heroId));
                if (!hero) return '';
                const attrKey = normalizeHeroAttr(hero.attr);
                const initials = getInitials(hero.name);
                return `
                  <div class="auction-roster-chip" data-hero-id="${hero.id}">
                    <img class="mini-icon" src="${escapeHtml(hero.icon)}" alt="" loading="lazy" />
                    <span class="mini-icon-fallback monogram-${attrKey}" hidden>${escapeHtml(initials)}</span>
                    <span class="auction-chip-name">${escapeHtml(hero.name)}</span>
                    <span class="price-tag">${escapeHtml(formatGold(item.price))}</span>
                    <button type="button" class="auction-refund-btn" data-action="auction-refund" data-hero-id="${hero.id}" title="Refund ${escapeHtml(hero.name)} (${escapeHtml(formatGold(item.price))}) back to pool" aria-label="Refund ${escapeHtml(hero.name)}">×</button>
                  </div>
                `;
              })
              .join('');

      const budgetWarn =
        stats.remaining < 0
          ? `<span class="auction-warn-badge">Over Budget!</span>`
          : stats.remaining === 0 && !stats.isFull
          ? `<span class="auction-warn-badge">0g Left</span>`
          : stats.isFull
          ? `<span class="auction-full-badge">Full</span>`
          : '';

      return `
        <div class="auction-team-card team-${team}${isLeading ? ' is-leading' : ''}">
          <div class="auction-team-head">
            <div class="auction-team-name-row">
              <span class="cm-team-dot dot-${team}"></span>
              <span class="auction-team-name">${escapeHtml(name)}</span>
              ${budgetWarn}
            </div>
            <span class="auction-team-count">${stats.count} / ${stats.maxPerTeam}</span>
          </div>
          <div class="auction-budget-row">
            <span class="budget-value">${escapeHtml(formatGold(stats.remaining))}</span>
            <span class="budget-sub">of ${escapeHtml(formatGold(auc.budget))} • Safe max: ${escapeHtml(formatGold(stats.maxSafeBid))}</span>
          </div>
          <div class="budget-meter" aria-label="Budget spent">
            <div class="budget-meter-fill fill-${team}" style="width:${stats.spentPct.toFixed(1)}%"></div>
          </div>
          <div class="auction-roster">${rosterHtml}</div>
        </div>
      `;
    };

    // Center Auction Block
    let centerHtml = '';
    if (activeHero) {
      const attrKey = normalizeHeroAttr(activeHero.attr);
      const initials = getInitials(activeHero.name);
      const leaderHtml = auc.leadingTeam
        ? `<span class="leader-pill leader-${auc.leadingTeam}">${escapeHtml(teamLabel(series, auc.leadingTeam))} leading</span>`
        : `<span class="leader-pill leader-none">No bids yet</span>`;

      const timerWarn = timer.remaining > 0 && timer.remaining <= 5 ? ' is-warning' : '';
      const timerZero = timer.remaining <= 0 ? ' is-expired' : '';
      const timerStateCls = timer.running ? ' is-running' : ' is-paused';

      const buildBidControls = (team, stats) => {
        const name = teamLabel(series, team);
        const quickBtns = increments
          .map((inc) => {
            const nextBid = auc.currentBid + inc;
            const exceeds = nextBid > stats.remaining;
            return `<button type="button" class="btn btn-sm bid-btn bid-${team}${exceeds ? ' is-over-budget' : ''}" data-action="auction-bid-inc" data-team="${team}" data-inc="${inc}" ${stats.isFull ? 'disabled' : ''} title="${exceeds ? 'Exceeds remaining budget!' : `Bid ${formatGold(nextBid)}`}">+${inc}</button>`;
          })
          .join('');

        const typedVal = timer.customBids[team] ?? '';
        const typedNum = Number(typedVal);
        const customOver = typedVal !== '' && Number.isFinite(typedNum) && typedNum > stats.remaining;

        return `
          <div class="auction-bid-col bid-col-${team}">
            <div class="auction-bid-col-head">
              <span>${escapeHtml(name)}</span>
              <span class="auction-bid-rem">${escapeHtml(formatGold(stats.remaining))}</span>
            </div>
            <div class="auction-quick-bids">${quickBtns}</div>
            <div class="auction-custom-bid-row">
              <input type="number" class="auction-config-input auction-custom-input" data-role="auction-custom-bid" data-team="${team}" min="0" step="${auc.minIncrement}" placeholder="${auc.currentBid + auc.minIncrement}" value="${escapeHtml(typedVal)}" />
              <button type="button" class="btn btn-sm bid-btn bid-${team}" data-action="auction-bid-custom" data-team="${team}" ${stats.isFull ? 'disabled' : ''}>Bid</button>
            </div>
            ${customOver ? `<div class="auction-warn-badge">Bid exceeds ${escapeHtml(formatGold(stats.remaining))}!</div>` : ''}
          </div>
        `;
      };

      const leaderOver =
        auc.leadingTeam &&
        auc.currentBid > getTeamAuctionStats(series, auc.leadingTeam).remaining;

      centerHtml = `
        <div class="auction-block is-live">
          <div class="auction-spotlight">
            <div class="auction-hero-frame attr-${attrKey}">
              <img class="auction-hero-img" src="${escapeHtml(activeHero.img)}" alt="${escapeHtml(activeHero.name)}" />
              <div class="hero-monogram monogram-${attrKey}" hidden>${escapeHtml(initials)}</div>
            </div>
            <div class="auction-spotlight-info">
              <div class="auction-hero-name">${escapeHtml(activeHero.name)}</div>
              <div class="auction-hero-attr">${escapeHtml(getAttrShort(activeHero.attr))}</div>
              <div class="auction-bid-readout">
                <span class="bid-amount">${escapeHtml(formatGold(auc.currentBid))}</span>
                ${leaderHtml}
              </div>
              ${leaderOver ? `<div class="auction-warn-badge">⚠ Leading bid exceeds remaining budget!</div>` : ''}
            </div>
            <div class="draft-timer${timerWarn}${timerZero}${timerStateCls}">
              <span class="draft-timer-mode" hidden></span>
              <span class="draft-timer-value">${escapeHtml(formatTimer(timer.remaining))}</span>
              <button type="button" class="timer-btn" data-action="timer-toggle">${timer.running ? 'Pause' : 'Start'}</button>
              <button type="button" class="timer-btn" data-action="timer-reset" title="Reset bid timer">↺</button>
            </div>
          </div>

          <div class="auction-bid-grid">
            ${buildBidControls('radiant', radStats)}
            ${buildBidControls('dire', direStats)}
          </div>

          <div class="auction-resolve-row">
            <button type="button" class="btn btn-primary btn-sm" data-action="auction-sold" ${auc.leadingTeam ? '' : 'disabled'}>Sold!</button>
            <button type="button" class="btn btn-banned btn-sm" data-action="auction-ban-skip">Ban / Skip</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="auction-return">Return to Pool</button>
          </div>
        </div>
      `;
    } else {
      centerHtml = `
        <div class="auction-block is-idle">
          <div class="auction-idle-inner">
            <div class="auction-idle-title">${auc.preBanMode ? 'Pre-Ban Mode Active' : 'Auction Block Idle'}</div>
            <p class="auction-idle-desc">
              ${
                auc.preBanMode
                  ? 'Click any remaining hero to ban it before bidding, or toggle Pre-Ban Mode OFF to nominate heroes.'
                  : 'Click any remaining hero in the hero pool or press <b>Random Hero</b> to open bidding.'
              }
            </p>
            <button type="button" class="btn btn-primary btn-sm" data-action="auction-random" ${computed.available.length === 0 ? 'disabled' : ''}>🎲 Random Hero</button>
          </div>
        </div>
      `;
    }

    return `
      <div class="draft-stage-card auction-stage">
        <div class="auction-header">
          <div class="auction-header-left">
            <span class="phase-pill">Auction Mode</span>
            <label class="auction-cfg-field" title="Starting budget per team">
              <span>Budget</span>
              <input type="number" class="auction-config-input" data-cfg="budget" min="50" max="100000" step="50" value="${auc.budget}" />
            </label>
            <label class="auction-cfg-field" title="Minimum bid increment">
              <span>Min +</span>
              <input type="number" class="auction-config-input" data-cfg="minIncrement" min="1" max="10000" step="5" value="${auc.minIncrement}" />
            </label>
            <label class="auction-cfg-field" title="Bid countdown timer in seconds">
              <span>Timer</span>
              <input type="number" class="auction-config-input" data-cfg="timerSec" min="3" max="180" step="1" value="${auc.timerSec}" />
            </label>
          </div>

          <div class="auction-header-right">
            <label class="toggle-chip" title="When ON, clicking a hero bans it immediately instead of nominating it for auction.">
              <input type="checkbox" data-action="auction-preban-toggle" ${auc.preBanMode ? 'checked' : ''} />
              <span class="toggle-track"></span>
              <span class="toggle-text">Pre-Ban Mode</span>
            </label>
            <button type="button" class="btn btn-ghost btn-sm" data-action="auction-random" ${computed.available.length === 0 ? 'disabled' : ''}>🎲 Random Hero</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-action="auction-reset" ${auc.sold.length === 0 && auc.activeHeroId === null ? 'disabled' : ''}>Reset Auction</button>
          </div>
        </div>

        <div class="auction-layout">
          ${buildTeamCard('radiant', radStats)}
          ${centerHtml}
          ${buildTeamCard('dire', direStats)}
        </div>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Delegated Stage Event Handlers
  // -------------------------------------------------------------------------

  function placeBid(series, team, bidAmount, ctx) {
    const auc = ensureAuction(series);
    if (auc.activeHeroId === null) return;
    const stats = getTeamAuctionStats(series, team);
    const amount = Math.max(0, Math.floor(Number(bidAmount) || 0));

    if (stats.isFull) {
      ctx.showToast(`${teamLabel(series, team)} roster is full (${stats.maxPerTeam}/${stats.maxPerTeam}).`, 'error');
      return;
    }

    auc.currentBid = amount;
    auc.leadingTeam = team;
    timer.customBids[team] = '';

    // Reset countdown timer on each new bid
    if (auc.timerEnabled) {
      timer.inReserve = false;
      timer.remaining = clampInt(auc.timerSec, 3, 180, 12);
      startTimerInterval();
    }

    ctx.saveState();
    ctx.renderAll();

    if (amount > stats.remaining) {
      ctx.showToast(
        `Warning: ${teamLabel(series, team)} bid ${formatGold(amount)} exceeds remaining ${formatGold(stats.remaining)}!`,
        'error'
      );
    } else if (amount > stats.maxSafeBid) {
      ctx.showToast(
        `${teamLabel(series, team)} leads at ${formatGold(amount)} (tight budget for remaining slots!)`
      );
    } else {
      ctx.showToast(`${teamLabel(series, team)} bids ${formatGold(amount)}`);
    }
  }

  function handleStageClick(e, series, computed, ctx) {
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;

      if (action === 'timer-toggle') {
        const mode = normalizeDraftMode(series.draftMode);
        if (checkSessionIntercept(ctx, { type: mode === 'auction' ? 'auction_action' : 'cm_action', action: 'timer_toggle' })) {
          return true;
        }
        if (mode === 'auction') {
          runAuctionAction('timer_toggle', undefined, undefined, series, ctx);
        } else {
          runCMAction('timer_toggle', series, ctx);
        }
        return true;
      }
      if (action === 'timer-reset') {
        const mode = normalizeDraftMode(series.draftMode);
        if (checkSessionIntercept(ctx, { type: mode === 'auction' ? 'auction_action' : 'cm_action', action: 'timer_reset' })) {
          return true;
        }
        if (mode === 'auction') {
          runAuctionAction('timer_reset', undefined, undefined, series, ctx);
        } else {
          runCMAction('timer_reset', series, ctx);
        }
        return true;
      }

      // Captain's Mode / Reverse CM actions
      if (action === 'cm-undo-step') {
        if (checkSessionIntercept(ctx, { type: 'cm_action', action: 'undo' })) return true;
        runCMAction('undo', series, ctx);
        return true;
      }

      if (action === 'cm-swap-fp') {
        if (checkSessionIntercept(ctx, { type: 'cm_action', action: 'swap' })) return true;
        runCMAction('swap', series, ctx);
        return true;
      }

      if (action === 'cm-set-fp' || action === 'cm-set-lp') {
        const clickedTeam = actionEl.dataset.team === 'dire' ? 'dire' : 'radiant';
        const targetFP = action === 'cm-set-fp' ? clickedTeam : otherTeam(clickedTeam);
        if (checkSessionIntercept(ctx, { type: 'cm_action', action: 'set_first_pick', payload: { team: targetFP } })) {
          return true;
        }
        runCMAction('set_first_pick', series, ctx, { payload: { team: targetFP } });
        return true;
      }

      if (action === 'cm-reset-steps') {
        if (checkSessionIntercept(ctx, { type: 'cm_action', action: 'reset' })) return true;
        runCMAction('reset', series, ctx);
        return true;
      }

      // Auction actions
      if (action === 'auction-random') {
        if (checkSessionIntercept(ctx, { type: 'auction_random' })) return true;
        nominateRandomHero(series, computed, ctx);
        return true;
      }

      if (action === 'auction-bid-inc') {
        const team = actionEl.dataset.team === 'dire' ? 'dire' : 'radiant';
        const inc = Math.max(1, Number(actionEl.dataset.inc) || 25);
        const auc = ensureAuction(series);
        const amount = auc.currentBid + inc;
        if (checkSessionIntercept(ctx, { type: 'auction_bid', team, amount })) return true;
        placeBid(series, team, amount, ctx);
        return true;
      }

      if (action === 'auction-bid-custom') {
        const team = actionEl.dataset.team === 'dire' ? 'dire' : 'radiant';
        const input = e.currentTarget.querySelector(
          `[data-role="auction-custom-bid"][data-team="${team}"]`
        );
        const auc = ensureAuction(series);
        const raw = input ? input.value.trim() : '';
        const val = raw === '' ? auc.currentBid + auc.minIncrement : Number(raw);
        if (!Number.isFinite(val) || val < 0) {
          ctx.showToast('Enter a valid bid amount.', 'error');
          return true;
        }
        if (checkSessionIntercept(ctx, { type: 'auction_bid', team, amount: val })) return true;
        placeBid(series, team, val, ctx);
        return true;
      }

      if (action === 'auction-sold') {
        if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'sold' })) return true;
        runAuctionAction('sold', undefined, undefined, series, ctx);
        return true;
      }

      if (action === 'auction-ban-skip') {
        if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'ban' })) return true;
        runAuctionAction('ban', undefined, undefined, series, ctx);
        return true;
      }

      if (action === 'auction-return') {
        if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'return' })) return true;
        runAuctionAction('return', undefined, undefined, series, ctx);
        return true;
      }

      if (action === 'auction-refund') {
        const heroId = Number(actionEl.dataset.heroId);
        if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'refund', heroId })) return true;
        runAuctionAction('refund', heroId, undefined, series, ctx);
        return true;
      }

      if (action === 'auction-reset') {
        if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'reset' })) return true;
        runAuctionAction('reset', undefined, undefined, series, ctx);
        return true;
      }
    }

    // Clicking a filled CM slot or auction roster chip opens the inspect modal
    const heroEl = e.target.closest('[data-hero-id]');
    if (heroEl && !e.target.closest('button[data-action]')) {
      ctx.openHeroModal(Number(heroEl.dataset.heroId));
      return true;
    }

    return false;
  }

  function handleStageInput(e) {
    const input = e.target.closest('[data-role="auction-custom-bid"]');
    if (!input) return;
    const team = input.dataset.team === 'dire' ? 'dire' : 'radiant';
    timer.customBids[team] = input.value;
  }

  function handleStageChange(e, series, ctx) {
    const prebanToggle = e.target.closest('[data-action="auction-preban-toggle"]');
    if (prebanToggle) {
      if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'preban', payload: { value: prebanToggle.checked } })) {
        prebanToggle.checked = Boolean(ensureAuction(series).preBanMode);
        return true;
      }
      runAuctionAction('preban', undefined, { value: prebanToggle.checked }, series, ctx);
      return true;
    }

    const cfgInput = e.target.closest('[data-cfg]');
    if (cfgInput) {
      const cfg = cfgInput.dataset.cfg;
      if (checkSessionIntercept(ctx, { type: 'auction_action', action: 'config', payload: { cfg, value: cfgInput.value } })) {
        ctx.renderAll();
        return true;
      }
      runAuctionAction('config', undefined, { cfg, value: cfgInput.value }, series, ctx);
      return true;
    }

    return false;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  window.DRAFT_MODES = {
    MODES,
    MODE_META,
    CM_TEMPLATE,
    CM_DEFAULT_RESERVE_SEC,
    createDefaultCM,
    createDefaultAuction,
    normalizeDraftMode,
    normalizeCM,
    normalizeAuction,
    getCMSequence,
    getActiveCMStep,
    getCMDefaultTimer,
    getTeamAuctionStats,
    getAuctionBidIncrements,
    resetForNextGame,
    resetForSeriesReset,
    onHeroUnlocked,
    stopTimer,
    isPaused: () => Boolean(timer.paused),
    syncTimerContext,
    getTimerSnapshot,
    applyRemoteTimerSnapshot,
    toggleTimer,
    resetTimer,
    nominateHero,
    nominateRandomHero,
    placeBid,
    runCMAction,
    runAuctionAction,
    handlePoolHeroClick,
    renderDockHint,
    renderStage,
    handleStageClick,
    handleStageInput,
    handleStageChange,
  };
})();
