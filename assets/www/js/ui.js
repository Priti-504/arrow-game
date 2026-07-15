/*
 * Arrows — UI controller (browser only).
 * Screens: Home, Collection, Game, Settings. Plus stats/records, power-ups,
 * i18n, persistence. Pure game logic stays in engine.js.
 */
(function () {
  'use strict';

  // ===== TEMP TOUCH/ERROR INSTRUMENTATION — remove after release diagnosis =====
  // All logs surface in `adb logcat` (JS console -> onConsoleMessage -> debugPrint,
  // prefixed "[webview]"). Attached FIRST so raw touch (Layer 2) and any startup
  // exception are captured even if later initialization throws.
  try {
    window.addEventListener('error', function (e) {
      console.log('[T-ERR] ' + (e.message || e) + ' @ ' + (e.filename || '') + ':' + (e.lineno || ''));
    });
    window.addEventListener('unhandledrejection', function (e) {
      console.log('[T-ERR] promise ' + ((e.reason && e.reason.message) || e.reason));
    });
    ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click'].forEach(function (type) {
      document.addEventListener(type, function (ev) {
        var t = ev.target || {};
        console.log('[T2] ' + type + ' -> ' + (t.tagName || '?') + ' .' + (t.className || ''));
      }, true); // capture phase: fires before any handler can stopPropagation
    });
    console.log('[T2] raw touch listeners attached');
  } catch (err) { console.log('[T-ERR] instrument ' + err); }
  // ===== END TEMP INSTRUMENTATION =====

  const E = window.ArrowsEngine;
  const I = window.ArrowsI18n;
  const LEVELS = window.ArrowsLevels.build();
  const C = window.ArrowsChallenges;
  const STORAGE_KEY = 'arrows_game_v2';
  const HINTS_PER_LEVEL = 3;

  // ---------------- persistence ----------------
  const defaults = {
    unlocked: 1,
    stars: {},
    lang: 'en',
    settings: {
      sound: true,
      vibration: true,
      dark: true,
      account: false,
      removeAds: false,
    },
    stats: {
      wins: 0,
      winStreak: 0,
      bestWinStreak: 0,
      dailyStreak: 0,
      longestDaily: 0,
      lastPlayDay: null,
      dates: {}, // recordName -> 'Mon D YYYY'
      daysPlayed: {}, // 'YYYY-MM' -> [day numbers]
      awards: { levelLegend: false, perfectPlay: false, unstoppable: false },
    },
    challenges: C.defaults(), // daily/monthly challenge save data (Phase 2)
  };

  function deepDefault() {
    return JSON.parse(JSON.stringify(defaults));
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return deepDefault();
      const parsed = JSON.parse(raw);
      const base = deepDefault();
      base.unlocked = parsed.unlocked || 1;
      base.stars = parsed.stars || {};
      base.lang = parsed.lang || 'en';
      Object.assign(base.settings, parsed.settings || {});
      Object.assign(base.stats, parsed.stats || {});
      base.stats.awards = Object.assign(
        { levelLegend: false, perfectPlay: false, unstoppable: false },
        (parsed.stats && parsed.stats.awards) || {}
      );
      base.stats.dates = (parsed.stats && parsed.stats.dates) || {};
      base.stats.daysPlayed = (parsed.stats && parsed.stats.daysPlayed) || {};
      base.challenges = Object.assign(C.defaults(), parsed.challenges || {});
      return base;
    } catch (e) {
      return deepDefault();
    }
  }
  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (e) {
      /* ignore */
    }
  }
  let store = load();

  // ---------------- challenge manager (Phase 2 foundation) ----------------
  // Backend only: no UI is wired yet. Re-created whenever `store` is replaced
  // (boot / reset) so it always mutates the live challenge save data.
  let challenges = null;
  function initChallenges() {
    challenges = C.createManager({
      engine: E,
      state: store.challenges,
      save: save,
      now: function () { return new Date(); },
    });
  }
  initChallenges();

  // ---------------- DOM ----------------
  const $ = (s) => document.querySelector(s);
  const phone = $('#phone');
  const boardEl = $('#board');
  const livesEl = $('#lives');
  const hintTextEl = $('#game-hint-text');
  const overlay = $('#overlay');
  const langOverlay = $('#lang-overlay');
  const toastEl = $('#toast');

  // ---------------- runtime ----------------
  let game = null;
  let currentLevel = null;
  let cellSize = 56;
  let busy = false;
  let hintsLeft = HINTS_PER_LEVEL;
  let pathsVisible = false; // # button toggles arrow path lines
  let gameMode = 'level'; // 'level' | 'challenge' — routes win/lose flow
  let currentChallenge = null; // { type, key, level, date } when in challenge mode
  let selectedDate = null; // calendar-selected day for the Daily Challenge
  let viewYear = null; // calendar month currently being viewed
  let viewMonth = null;
  let trophyDetail = null; // { year, month } shown on the trophy detail page

  // ---------------- audio / haptics ----------------
  // Synthesized WebAudio cues (no audio files) — the app's existing audio
  // system. `activeGain` guarantees only one tone rings at a time so rapid
  // events never stack into noise (overlap prevention). All cues honor the
  // Sound setting via the guard in beep().
  let audioCtx = null;
  let activeGain = null;
  // Master volume multiplier applied uniformly to every cue's gain, so the
  // relative balance between sounds is preserved. 2.0 = 2x louder. Peak gain
  // stays well below 1.0 (0.08 base -> 0.16), so no clipping/distortion.
  const MASTER_GAIN = 2.0;
  // Create/resume the context on the first user gesture so playback has zero
  // start-up latency and satisfies browser autoplay policy (preload).
  function ensureAudio() {
    try {
      audioCtx =
        audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {
      /* ignore */
    }
  }
  function beep(freq, dur, type, vol) {
    if (!store.settings.sound) return;
    try {
      audioCtx =
        audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      // Cut any currently ringing tone so sounds never overlap.
      if (activeGain) {
        try {
          activeGain.gain.cancelScheduledValues(audioCtx.currentTime);
          activeGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.008);
        } catch (e) {
          /* ignore */
        }
      }
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.value = (vol == null ? 0.08 : vol) * MASTER_GAIN;
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.stop(audioCtx.currentTime + dur);
      activeGain = g;
      o.onended = () => {
        if (activeGain === g) activeGain = null;
      };
    } catch (e) {
      /* ignore */
    }
  }
  const sfx = {
    // --- existing cues (unchanged) ---
    clear: () => beep(660, 0.12, 'triangle'),
    block: () => beep(150, 0.18, 'sawtooth'),
    win: () => {
      beep(523, 0.12);
      setTimeout(() => beep(659, 0.12), 110);
      setTimeout(() => beep(784, 0.18), 220);
    },
    lose: () => beep(120, 0.4, 'sawtooth'),
    tap: () => beep(440, 0.05),
    // --- added cues (clear = "arrow removed", block = "invalid move") ---
    tapArrow: () => beep(480, 0.05, 'square', 0.05),
    slide: () => beep(340, 0.09, 'sine', 0.05),
    undo: () => beep(300, 0.07, 'sine'),
    click: () => beep(420, 0.05, 'sine', 0.06),
    back: () => beep(360, 0.06, 'sine', 0.06),
    popupOpen: () => {
      beep(520, 0.06);
      setTimeout(() => beep(680, 0.07), 55);
    },
    popupClose: () => {
      beep(520, 0.06);
      setTimeout(() => beep(390, 0.07), 55);
    },
    toggleOn: () => beep(600, 0.06, 'square', 0.06),
    toggleOff: () => beep(360, 0.06, 'square', 0.06),
    levelUnlock: () => {
      beep(784, 0.1, 'triangle');
      setTimeout(() => beep(1047, 0.16, 'triangle'), 110);
    },
    streak: () => {
      beep(587, 0.09, 'triangle');
      setTimeout(() => beep(784, 0.09, 'triangle'), 90);
      setTimeout(() => beep(988, 0.14, 'triangle'), 180);
    },
    collectionUnlock: () => {
      beep(698, 0.1, 'triangle');
      setTimeout(() => beep(1047, 0.16, 'triangle'), 120);
    },
  };
  function vibrate(ms) {
    if (store.settings.vibration && navigator.vibrate) navigator.vibrate(ms);
  }

  // ---------------- helpers ----------------
  const t = (k, p) => I.t(k, p);
  const MONTHS = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const MONTHS_FULL = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  function todayParts() {
    const d = new Date();
    return {
      y: d.getFullYear(),
      m: d.getMonth(),
      day: d.getDate(),
      key: d.getFullYear() + '-' + (d.getMonth() + 1),
      dayKey: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(),
      label: MONTHS[d.getMonth()] + ' ' + d.getDate() + ' ' + d.getFullYear(),
    };
  }
  function daysInMonth(year, monthIdx) {
    return new Date(year, monthIdx + 1, 0).getDate();
  }
  // Localized short month name for a 0-based month index (falls back to the
  // English MONTHS table if Intl/locale data is unavailable).
  function monthShort(m) {
    try {
      return new Date(2000, m, 1).toLocaleDateString(store.lang, { month: 'short' });
    } catch (e) {
      return MONTHS[m];
    }
  }
  // Render a stored date. New saves store { y, m, d } (numeric) and are
  // formatted in the current language; legacy saves stored an English string
  // and are shown as-is for backward compatibility.
  function formatDate(v) {
    if (v == null) return null;
    if (typeof v === 'string') return v; // legacy label from older saves
    return monthShort(v.m) + ' ' + v.d + ' ' + v.y;
  }

  // ---------------- SVG arrow board ----------------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ROTATION = { up: 0, right: 90, down: 180, left: 270 };

  // ---------------- screens / nav ----------------
  function showScreen(id) {
    document
      .querySelectorAll('.screen')
      .forEach((s) => s.classList.toggle('is-active', s.id === id));
    // Full-screen detail pages (achievement / trophy) hide the bottom nav while
    // open (same mechanism as .in-game). Centralised here so every exit path
    // clears it automatically.
    const subpage =
      id === 'screen-achievement' ||
      id === 'screen-trophy' ||
      id === 'screen-award' ||
      id === 'screen-daily';
    phone.classList.toggle('viewing-subpage', subpage);
  }
  function setNav(nav) {
    document
      .querySelectorAll('.nav-item')
      .forEach((n) => n.classList.toggle('is-active', n.dataset.nav === nav));
  }
  function gotoHome() {
    phone.classList.remove('in-game');
    updateHome();
    showScreen('screen-home');
    setNav('home');
  }
  function gotoCollection() {
    phone.classList.remove('in-game');
    renderCollection();
    showScreen('screen-collection');
    setNav('collection');
  }
  function gotoSettings() {
    phone.classList.remove('in-game');
    applySettingsToUI();
    showScreen('screen-settings');
    setNav('settings');
  }
  // Dedicated Challenge screen — the permanent home for challenge features.
  function gotoChallenge() {
    phone.classList.remove('in-game');
    renderChallenge();
    showScreen('screen-challenge');
    setNav('locked20');
  }
  function renderChallenge() {
    const d = new Date();
    viewYear = d.getFullYear(); // open on the current month
    viewMonth = d.getMonth();
    selectedDate = new Date(d.getFullYear(), d.getMonth(), d.getDate()); // default: today
    renderCalendar();
  }
  // Open the existing Challenge screen focused on a specific month/year (used by
  // the trophy detail "Go to Month"). Reuses the same viewYear/viewMonth state
  // and renderCalendar() as normal month navigation — no duplicate screen.
  function gotoChallengeMonth(year, month) {
    phone.classList.remove('in-game');
    viewYear = year;
    viewMonth = month;
    const now = new Date();
    // Select today when landing on the real current month, else the 1st of the
    // target month (selection only drives the Play button's target day).
    selectedDate =
      year === now.getFullYear() && month === now.getMonth()
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
        : new Date(year, month, 1);
    renderCalendar();
    showScreen('screen-challenge');
    setNav('locked20');
  }

  function sameDay(a, b) {
    return (
      !!a && !!b &&
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }
  // A date is "future" relative to the real today (calendar-day granularity).
  function isFutureDate(d) {
    const now = new Date();
    return d.getTime() > new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }

  // Live completion fraction (0..1) of TODAY's daily challenge, derived ONLY from
  // existing state (the live game board) — no new save field. Returns 1 if today
  // is already completed, and 0 when today's challenge hasn't been played this
  // session (so the current-day ring shows an empty arc for "available, not yet
  // started"). Drives the current-day progress ring only; rewards are unchanged.
  function todayProgressFraction() {
    if (!challenges) return 0;
    const today = new Date();
    if (challenges.isDailyCompleted(today)) return 1;
    if (!game || !currentChallenge || currentChallenge.type !== 'daily') return 0;
    if (!sameDay(currentChallenge.date, today)) return 0;
    const total = (currentChallenge.level && currentChallenge.level.arrows.length) || 0;
    if (!total) return 0;
    const remaining = (game.board && game.board.arrows.length) || 0;
    return Math.max(0, Math.min(1, (total - remaining) / total));
  }

  // Render the VIEWED month (viewYear/viewMonth) grid. "Today" and future
  // checks always use the real current date, so completed-day markers and
  // disabled future days stay correct in any month.
  function renderCalendar() {
    const grid = $('#challenge-calendar-grid');
    if (!grid || !challenges) return;
    const now = new Date();
    const y = viewYear, m = viewMonth;
    const monthEl = $('#challenge-month');
    if (monthEl) monthEl.textContent = MONTHS_FULL[m] + ' ' + y;
    const startWeekday = new Date(y, m, 1).getDay(); // 0=Sun
    const total = daysInMonth(y, m);

    let html = '';
    for (let i = 0; i < startWeekday; i++) {
      html += '<div class="challenge-day is-empty"></div>';
    }
    for (let day = 1; day <= total; day++) {
      const date = new Date(y, m, day);
      const future = isFutureDate(date);
      const done = challenges.isDailyCompleted(date);
      const today = sameDay(date, now);
      // Live progress of today's challenge (0 when not started); only meaningful
      // for a not-yet-completed today.
      const frac = today && !done && !future ? todayProgressFraction() : 0;
      const partial = frac > 0; // started but not completed
      // Mutually-exclusive priority (highest first): completed > partial > today
      // > normal. Completed MUST win over "today" so a finished today renders as a
      // solid green circle, never the blue current-day indicator.
      let cls = 'challenge-day';
      if (future) cls += ' is-disabled';
      if (done) cls += ' is-done';            // solid green circle, white number kept
      else if (partial) cls += ' is-current'; // circular progress ring
      else if (today) cls += ' is-today';     // blue current-day circle (not started)
      if (sameDay(date, selectedDate)) cls += ' is-selected';
      const attr = future ? '' : ' data-cal-day="' + day + '"';
      // Progress ring fraction — only for the partial (current) state.
      const style = partial
        ? ' style="--pct:' + Math.round(frac * 100) + '"'
        : '';
      html +=
        '<div class="' + cls + '"' + attr + style +
        '><span class="challenge-day-num">' + day + '</span></div>';
    }
    grid.innerHTML = html;
    updatePlayState();
    updateMonthNav();
    updateProgress();
    updateTrophy();
    updateStreak();
  }

  // Current daily-challenge streak chip (breaks to 0 after a missed day).
  // Best streak is maintained/persisted by ChallengeManager.completeDaily.
  function updateStreak() {
    if (!challenges) return;
    const cnt = $('#challenge-streak-count');
    if (cnt) cnt.textContent = challenges.getCurrentStreak();
  }

  // Monthly progress bar + label (completed / total days) for the viewed month.
  // Derived from ChallengeManager, so it stays in sync with the day markers.
  function updateProgress() {
    if (!challenges || viewYear == null) return;
    const p = challenges.getMonthProgress(new Date(viewYear, viewMonth, 1));
    const fill = $('#challenge-progress-fill');
    const label = $('#challenge-progress-label');
    const pct = p.total ? Math.round((p.completed / p.total) * 100) : 0;
    if (fill) fill.style.width = pct + '%';
    if (label) label.textContent = p.completed + ' / ' + p.total;
  }

  // Monthly trophy reflects the viewed month's progress: locked (no days),
  // in-progress (some), or complete (all days). Placeholder emoji + CSS state;
  // #challenge-trophy / data-state stay stable for future artwork.
  function updateTrophy() {
    const el = $('#challenge-trophy');
    if (!el || !challenges || viewYear == null) return;
    const p = challenges.getMonthProgress(new Date(viewYear, viewMonth, 1));
    const state =
      p.completed === 0 ? 'locked' :
      p.completed >= p.total ? 'complete' : 'progress';
    el.classList.remove('is-locked', 'is-progress', 'is-complete');
    el.classList.add('is-' + state);
    el.setAttribute('data-state', state);
    el.textContent = '🏆';
  }

  // Primary CTA visibility: the play/continue button appears ONLY when the
  // selected day is available (not future) AND not yet completed. Once that day
  // is completed (e.g. today's challenge is done) the button is hidden.
  function updatePlayState() {
    const btn = document.querySelector('#screen-challenge [data-action="play-daily"]');
    if (!btn) return;
    const date = selectedDate;
    const available = !!date && !isFutureDate(date);
    const completed = !!date && challenges.isDailyCompleted(date);
    const show = available && !completed;
    btn.hidden = !show;
    btn.disabled = !show;
    btn.classList.toggle('is-disabled', !show);
  }

  // Earliest month (as a year*12+month index) that has any challenge activity, or
  // null when there's none. Reuses ChallengeManager's raw state — no new storage.
  function earliestActivityMonth() {
    if (!challenges || !challenges.getState) return null;
    const st = challenges.getState();
    let best = null;
    function scan(map) {
      for (const k in map) {
        const p = k.split('-');
        const yy = parseInt(p[0], 10), mm = parseInt(p[1], 10) - 1;
        if (isNaN(yy) || isNaN(mm)) continue;
        const v = yy * 12 + mm;
        if (best === null || v < best) best = v;
      }
    }
    scan(st.daily || {});
    scan(st.monthly || {});
    return best;
  }
  // Valid month range: from the earliest month with activity (or the current
  // month if none) up to the current real month — future months are never
  // viewable. Arrows are disabled AND hidden (visibility) at the limits so the
  // month title stays centered with no layout shift.
  function monthNavBounds() {
    const now = new Date();
    const cur = now.getFullYear() * 12 + now.getMonth();
    const earliest = earliestActivityMonth();
    const lower = earliest === null ? cur : Math.min(earliest, cur);
    return { lower: lower, upper: cur };
  }
  function updateMonthNav() {
    if (viewYear == null) return;
    const prev = $('#challenge-prev');
    const next = $('#challenge-next');
    const b = monthNavBounds();
    const viewed = viewYear * 12 + viewMonth;
    const canPrev = viewed > b.lower;
    const canNext = viewed < b.upper;
    if (prev) {
      prev.disabled = !canPrev;
      prev.classList.toggle('is-hidden', !canPrev);
    }
    if (next) {
      next.disabled = !canNext;
      next.classList.toggle('is-hidden', !canNext);
    }
  }

  function navMonth(delta) {
    if (viewYear == null) return;
    const b = monthNavBounds();
    const target = (viewYear * 12 + viewMonth) + delta;
    if (target < b.lower || target > b.upper) return; // stay within valid range
    viewYear = Math.floor(target / 12);
    viewMonth = target - viewYear * 12;
    sfx.tap();
    renderCalendar();
  }

  function selectCalendarDay(el) {
    const day = parseInt(el.dataset.calDay, 10);
    if (!day) return;
    selectedDate = new Date(viewYear, viewMonth, day); // day in the viewed month
    sfx.tap();
    renderCalendar();
  }

  function updateHome() {
    // Always show the current playable level. Progression is endless (levels
    // beyond the fixed pack are generated on demand), so no cap at LEVELS.length.
    const next = store.unlocked;
    $('#home-level').textContent = t('level', { n: next });
    // Day-based streak: counts consecutive calendar days played, not levels
    // won (see dailyStreak in recordStatsOnWin). winStreak still drives the
    // "highest win streak" award and is unaffected by this display change.
    $('#streak-count').textContent = store.stats.dailyStreak;
    updateChallengeNav();
  }

  // Second bottom-nav tab: a locked "Level 20" teaser until Level 20 is
  // COMPLETED (won), after which it becomes the "Challenge" tab that opens the
  // ChallengeManager flow. Managed here (no data-i18n) so it stays localized.
  const LEVEL20 = 20;
  function level20Complete() {
    return (store.stars[LEVEL20] || 0) > 0 && LEVELS.some((l) => l.index === LEVEL20);
  }
  function updateChallengeNav() {
    const el = document.querySelector('[data-nav="locked20"]');
    if (!el) return;
    const done = level20Complete();
    el.classList.toggle('nav-item--locked', !done);
    const ico = el.querySelector('.nav-ico');
    const txt = el.querySelector('.nav-txt');
    if (ico) ico.textContent = done ? '🎯' : '🔒';
    if (txt) txt.textContent = done ? t('challenge') : t('level', { n: LEVEL20 });
  }

  // ---------------- collection ----------------
  // Single source of truth for the three awards. The Collection award cards, the
  // full-screen Award detail page, AND the unlock checks in recordStatsOnWin all
  // read from here, so metadata/thresholds/messages live in exactly one place and
  // never drift. `current` returns the read-only progress value toward `required`.
  function perfectLevelCount() {
    return Object.keys(store.stars).filter((k) => store.stars[k] === 3).length;
  }
  const AWARDS = [
    {
      key: 'levelLegend',
      emoji: '🏅',
      required: 10, // reach level 10
      singleTier: true,
      current: () => store.unlocked,
      earnedMsg: (d) => t('levelLegendEarned', { n: d.required }),
      lockedMsg: () => t('levelLegendHint'),
    },
    {
      key: 'perfectPlay',
      emoji: '🎯',
      required: 1, // one 3-star (no-life-lost) win
      singleTier: true,
      current: () => perfectLevelCount(),
      earnedMsg: () => t('perfectPlayEarned', { n: perfectLevelCount() }),
      lockedMsg: () => t('perfectPlayHint'),
    },
    {
      key: 'unstoppable',
      emoji: '🛡️',
      required: 5, // win 5 levels in a row
      singleTier: false,
      current: () => store.stats.bestWinStreak,
      earnedMsg: (d) => t('unstoppableEarned', { n: d.required }),
      lockedMsg: () => t('unstoppableHint'),
    },
  ];
  const AWARD_BY_KEY = {};
  AWARDS.forEach((a) => { AWARD_BY_KEY[a.key] = a; });

  function renderCollection() {
    const s = store.stats;
    const records = [
      { key: 'longestDaily', emoji: '🔥', value: s.longestDaily, name: t('longestStreak'), date: formatDate(s.dates.longestDaily) },
      { key: 'bestWinStreak', emoji: '👑', value: s.bestWinStreak, name: t('highestWinStreak'), date: formatDate(s.dates.bestWinStreak) },
      { key: 'mostWins', emoji: '🚀', value: s.wins, name: t('mostWins'), date: formatDate(s.dates.mostWins) },
    ];
    $('#record-row').innerHTML = records
      .map(
        (r) =>
          '<div class="record-card" data-collect="record" data-key="' + r.key + '"><div class="record-emoji">' +
          r.emoji +
          '</div><div class="record-value">' +
          r.value +
          '</div><div class="record-name">' +
          r.name +
          '</div><div class="record-date">' +
          (r.date || '—') +
          '</div></div>'
      )
      .join('');

    $('#award-row').innerHTML = AWARDS
      .map(
        (a) =>
          '<div class="award-card' +
          (s.awards[a.key] ? '' : ' is-locked') +
          '" data-collect="award" data-key="' + a.key +
          '"><div class="award-emoji">' +
          a.emoji +
          '</div><div class="award-name">' +
          t(a.key) +
          '</div></div>'
      )
      .join('');

    // Challenge Trophies — grouped by year, newest first. The year list is built
    // dynamically (current year + any year with challenge data) so new years
    // appear automatically with no code changes. Every figure is read from
    // ChallengeManager (getMonthProgress) — the single source of truth. Months
    // are always Jan→Dec; future months read as incomplete until their days are
    // actually completed.
    $('#trophy-years').innerHTML = trophyYears()
      .map(function (year) {
        let cards = '';
        for (let m = 0; m < 12; m++) {
          const mp = challenges
            ? challenges.getMonthProgress(new Date(year, m, 1))
            : { completed: 0, total: daysInMonth(year, m) };
          const earned = mp.total > 0 && mp.completed >= mp.total;
          cards +=
            '<div class="trophy-card' + (earned ? '' : ' is-locked') +
            '" data-collect="trophy" data-year="' + year + '" data-month="' + m +
            '"><div class="trophy-emoji">🏆</div>' +
            '<div class="trophy-month">' + MONTHS[m] + '</div>' +
            '<div class="trophy-progress">' +
            t('ofDays', { a: mp.completed, b: mp.total }) + '</div></div>';
        }
        return (
          '<p class="trophy-year">' + year + '</p>' +
          '<div class="trophy-grid">' + cards + '</div>'
        );
      })
      .join('');
  }

  // Years shown under Challenge Trophies: always the current calendar year, plus
  // any year that has challenge data (daily or monthly). Sorted newest → oldest.
  // Reads ChallengeManager state only — no hardcoded years, no second store.
  function trophyYears() {
    const years = {};
    years[new Date().getFullYear()] = true; // current year is always present
    if (challenges && challenges.getState) {
      const st = challenges.getState();
      const scan = function (map) {
        for (const k in map) {
          const y = parseInt(k.split('-')[0], 10); // keys are 'Y-M' / 'Y-M-D'
          if (y) years[y] = true;
        }
      };
      scan(st.daily || {});
      scan(st.monthly || {});
    }
    return Object.keys(years)
      .map(Number)
      .sort(function (a, b) { return b - a; });
  }

  // A collection tile was tapped. Records, awards and trophies each open their
  // full-screen detail page (same component style, no popups).
  function openCollectItem(el) {
    const type = el.dataset.collect;
    if (type === 'record') {
      gotoAchievement(el.dataset.key);
    } else if (type === 'award') {
      gotoAward(el.dataset.key);
    } else if (type === 'trophy') {
      gotoTrophy(parseInt(el.dataset.year, 10), parseInt(el.dataset.month, 10));
    }
  }

  function infoDialog(title, msg) {
    showDialog({
      title: title,
      stars: 0,
      msg: msg,
      actions: [{ label: t('ok'), primary: true, fn: function () {} }],
    });
  }

  // Full-screen achievement page for a Record card. Read-only: every figure is
  // pulled from existing save fields (store.stats) — no calc/streak/save logic
  // is touched. Reuses the .screen page system + showScreen() transition.
  function gotoAchievement(key) {
    const s = store.stats;
    const cfg = {
      longestDaily: {
        icon: '🔥',
        title: t('longestStreak'),
        record: s.longestDaily,
        date: formatDate(s.dates.longestDaily),
        headline: t('dayStreakTitle', { n: s.longestDaily }),
        message: t('longestStreakMsg', { n: s.longestDaily }),
        currentBtn: t('currentStreakBtn'),
        current: t('currentDays', { n: s.dailyStreak }),
      },
      bestWinStreak: {
        icon: '👑',
        title: t('highestWinStreak'),
        record: s.bestWinStreak,
        date: formatDate(s.dates.bestWinStreak),
        headline: t('winStreakTitle', { n: s.bestWinStreak }),
        message: t('winStreakMsg', { n: s.bestWinStreak }),
        currentBtn: t('currentWinStreakBtn'),
        current: t('currentWinsRow', { n: s.winStreak }),
      },
      mostWins: {
        icon: '🚀',
        title: t('mostWins'),
        record: s.wins,
        date: formatDate(s.dates.mostWins),
        headline: t('totalWinsTitle', { n: s.wins }),
        message: t('mostWinsMsg', { n: s.wins }),
        currentBtn: t('currentWinsBtn'),
        current: t('currentWinsTotal', { n: s.wins }),
      },
    }[key];
    if (!cfg) return;

    $('#achievement-title').textContent = cfg.title;
    const iconEl = $('#achievement-icon');
    iconEl.textContent = cfg.icon;
    // Restart the entrance animation on every open.
    iconEl.classList.remove('is-animate');
    void iconEl.offsetWidth;
    iconEl.classList.add('is-animate');
    $('#achievement-value').textContent = cfg.record;
    $('#achievement-date').textContent = cfg.date || '—';
    $('#achievement-headline').textContent = cfg.headline;
    $('#achievement-msg').textContent = cfg.message;
    $('#achievement-current-btn').textContent = cfg.currentBtn;
    $('#achievement-current').textContent = cfg.current;

    showScreen('screen-achievement');
  }

  // Full-screen trophy detail page for a month. Read-only: all figures come from
  // ChallengeManager.getMonthProgress (the single source of truth). Reuses the
  // .screen page system and the challenge progress-bar styles. "Go to Month"
  // opens the existing Challenge screen on the same month/year.
  function gotoTrophy(year, month) {
    if (year == null || isNaN(year) || month == null || isNaN(month)) return;
    trophyDetail = { year: year, month: month };
    const mp = challenges
      ? challenges.getMonthProgress(new Date(year, month, 1))
      : { completed: 0, total: daysInMonth(year, month) };
    const complete = mp.total > 0 && mp.completed >= mp.total;
    const pct = mp.total ? Math.round((mp.completed / mp.total) * 100) : 0;

    $('#trophy-detail-title').textContent = MONTHS_FULL[month] + ' ' + year;
    const icon = $('#trophy-detail-icon');
    icon.classList.remove('is-locked', 'is-progress', 'is-complete', 'is-animate');
    icon.classList.add(
      'is-' + (mp.completed === 0 ? 'locked' : complete ? 'complete' : 'progress')
    );
    void icon.offsetWidth; // restart entrance animation
    icon.classList.add('is-animate');
    $('#trophy-detail-monthyear').textContent = MONTHS_FULL[month] + ' ' + year;
    $('#trophy-detail-fill').style.width = pct + '%';
    $('#trophy-detail-days').textContent = t('daysCompleted', {
      a: mp.completed,
      b: mp.total,
    });

    showScreen('screen-trophy');
  }

  // Full-screen award detail page. Read-only and fully driven by the shared
  // AWARDS definition (metadata, threshold, progress value and messages) — the
  // same source the Collection cards use — so nothing is hardcoded or
  // recalculated here. Unlock state is the existing store.stats.awards boolean.
  function gotoAward(key) {
    const d = AWARD_BY_KEY[key];
    if (!d) return;
    const earned = !!store.stats.awards[key];
    const current = d.current();
    const required = d.required;

    $('#award-detail-title').textContent = t(key);
    const icon = $('#award-detail-icon');
    icon.textContent = d.emoji;
    icon.classList.toggle('is-locked', !earned);
    icon.classList.remove('is-animate');
    void icon.offsetWidth; // restart entrance animation
    icon.classList.add('is-animate');

    $('#award-detail-status').textContent = earned ? t('earned') : t('locked');
    $('#award-detail-msg').textContent = earned ? d.earnedMsg(d) : d.lockedMsg(d);

    // Progress bar (shown while locked); replaced by "Maximum award reached" for
    // single-tier awards once earned. Unstoppable has no next tier, so it shows
    // neither once earned.
    const cur = Math.min(current, required);
    const pct = required ? Math.round((cur / required) * 100) : 0;
    $('#award-detail-fill').style.width = pct + '%';
    $('#award-detail-label').textContent = current + ' / ' + required;
    $('#award-detail-max').textContent = t('awardMaxReached');
    $('#award-detail-progress').style.display = earned ? 'none' : '';
    $('#award-detail-max').style.display = earned && d.singleTier ? '' : 'none';

    showScreen('screen-award');
  }

  // Full-screen Daily Streak detail page. Read-only: reuses the existing day-based
  // streak data (store.stats.dailyStreak / lastPlayDay) — no new streak state. The
  // week row is generated from TODAY (Monday-first), so it rolls over on its own.
  function gotoDaily() {
    const s = store.stats;
    const streak = s.dailyStreak || 0;

    $('#daily-title').textContent = t('dailyStreakTitle');
    const icon = $('#daily-icon');
    icon.textContent = '🔥';
    icon.classList.remove('is-animate');
    void icon.offsetWidth; // restart entrance animation (same as other detail pages)
    icon.classList.add('is-animate');
    $('#daily-headline').textContent = t('dayStreakHeadline', { n: streak });

    // 'YYYY-M-D' key, matching how lastPlayDay is stored (see recordStatsOnWin).
    const keyOf = (d) =>
      d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayKey = keyOf(today);

    // Days belonging to the CURRENT streak: lastPlayDay back (dailyStreak-1) days.
    const streakDays = new Set();
    if (s.lastPlayDay && streak > 0) {
      const p = String(s.lastPlayDay).split('-').map(Number);
      const last = new Date(p[0], p[1] - 1, p[2]);
      last.setHours(0, 0, 0, 0);
      for (let i = 0; i < streak; i++) {
        const d = new Date(last);
        d.setDate(last.getDate() - i);
        streakDays.add(keyOf(d));
      }
    }

    // Monday-first week containing today (generated dynamically from the date).
    const ABBR = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']; // index by getDay()
    const dow = today.getDay(); // 0=Sun..6=Sat
    const monday = new Date(today);
    monday.setDate(today.getDate() + (dow === 0 ? -6 : 1 - dow));

    const wk = $('#daily-weekdays');
    const dd = $('#daily-days');
    wk.innerHTML = '';
    dd.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);

      const label = document.createElement('span');
      label.className = 'streak-weekday';
      label.textContent = ABBR[d.getDay()];
      wk.appendChild(label);

      const cell = document.createElement('div');
      cell.className = 'streak-day';
      const k = keyOf(d);
      if (streakDays.has(k)) {
        cell.classList.add('is-done'); // completed -> filled circle + check
        cell.textContent = '✓';
      } else if (k === todayKey) {
        cell.classList.add('is-today'); // current day -> active outline
      } else {
        cell.classList.add('is-off'); // past-not-done / future -> inactive
      }
      dd.appendChild(cell);
    }

    // Message reflects today's state.
    const wonToday = streakDays.has(todayKey);
    $('#daily-msg').textContent = wonToday ? t('streakKeptMsg') : t('streakExtendMsg');

    showScreen('screen-daily');
  }

  // ---------------- puzzle difficulty (single source of truth) ----------------
  // Ordered difficulty names (i18n keys). The band is chosen by
  // getPuzzleDifficulty from the generator SPEC only — never from level numbers
  // or hardcoded per-level ranges.
  const DIFFICULTY_LABELS = ['veryEasy', 'easy', 'medium', 'hard', 'superHard', 'nightmare'];
  // Lower bounds on the continuous complexity score that separate the bands
  // above. The boundaries live on the score, so ANY spec — pack, daily, monthly
  // or a future one — is graded by the exact same rule.
  const DIFFICULTY_THRESHOLDS = [40, 60, 90, 140, 220];

  // Derive a difficulty NAME purely from a board SPECIFICATION
  // ({ rows, cols, minLen, maxLen }). Complexity grows with board size (area)
  // and target snake length (longer snakes => longer winding lines and tighter
  // move ordering, i.e. harder). Read-only: no board is generated or graded.
  function getPuzzleDifficulty(spec) {
    const s = spec || {};
    const rows = +s.rows || 0;
    const cols = +s.cols || 0;
    const minLen = +s.minLen || 0;
    const maxLen = +s.maxLen || minLen || 0;
    const area = rows * cols; // board size
    const avgLen = (minLen + maxLen) / 2; // target snake length
    const complexity = area + avgLen * avgLen;
    let idx = 0;
    while (
      idx < DIFFICULTY_THRESHOLDS.length &&
      complexity >= DIFFICULTY_THRESHOLDS[idx]
    ) {
      idx++;
    }
    return t(DIFFICULTY_LABELS[idx]);
  }

  // Resolve the generator spec backing the puzzle being entered, reusing the
  // EXISTING specifications (ArrowsLevels.SPECS / ChallengeManager specs) exactly
  // as the generators do — no spec values are duplicated here.
  function puzzleSpec(level) {
    if (gameMode === 'challenge' && currentChallenge) {
      return currentChallenge.type === 'monthly' ? C.MONTHLY_SPEC : C.DAILY_SPEC;
    }
    // Same spec the generator used for this index (pack spec, or the cycled
    // Nightmare style beyond the pack) — one source of truth, so the label
    // always matches the actual board and stays "Nightmare" for endless play.
    return window.ArrowsLevels.specForIndex(level.index || 1);
  }

  // ---------------- game ----------------
  // Shared board setup for both normal levels and challenges — identical to the
  // original startLevel body (board rendering / gameplay are untouched).
  function enterGame(level) {
    currentLevel = level;
    game = E.createGame(level);
    busy = false;
    hintsLeft = HINTS_PER_LEVEL;
    pathsVisible = false;
    setPathButtonActive(false);
    phone.classList.add('in-game');
    hideOverlay();
    showScreen('screen-game');
    layoutBoard();
    renderBoard();
    renderLives();
    // Difficulty label above the hearts — refreshed for every puzzle entered.
    const diffEl = $('#difficulty-label');
    if (diffEl) diffEl.textContent = getPuzzleDifficulty(puzzleSpec(level));
    updateHintBadge();
    hintTextEl.textContent = t('tapHint');
  }

  // Resolve a level by 1-based index. Pack levels come from the pre-built
  // array; indices beyond it are generated on demand and cached (endless play).
  const levelCache = {};
  function levelAt(index) {
    if (index >= 1 && index <= LEVELS.length) return LEVELS[index - 1];
    if (!levelCache[index]) levelCache[index] = window.ArrowsLevels.buildLevel(index);
    return levelCache[index];
  }

  function startLevel(index) {
    const lvl = levelAt(index);
    if (!lvl) return;
    gameMode = 'level';
    currentChallenge = null;
    enterGame(lvl);
  }

  // Play today's Daily Challenge (deterministic level from ChallengeManager).
  // Reuses the exact same game screen and gameplay as normal levels.
  function startDailyChallenge() {
    if (!challenges) return;
    const date = selectedDate || new Date();
    if (isFutureDate(date)) return; // never launch a future day's challenge
    gameMode = 'challenge';
    currentChallenge = challenges.startDaily(date);
    currentChallenge.date = date; // record which day this challenge is for
    enterGame(currentChallenge.level);
  }

  // Play this month's Monthly Challenge (deterministic per month). Same screen
  // and gameplay; only the win/lose routing differs (records monthly result).
  function startMonthlyChallenge() {
    if (!challenges) return;
    gameMode = 'challenge';
    currentChallenge = challenges.startMonthly();
    enterGame(currentChallenge.level);
  }

  function layoutBoard() {
    const cols = currentLevel.cols;
    const rows = currentLevel.rows;
    // Direct responsive cell size, measured from the REAL board container so the
    // board always fits the available viewport natively (no CSS scaling needed).
    // Fall back to a phone-based estimate only if the container hasn't been laid
    // out yet (clientWidth/Height still 0).
    const wrap = boardEl.parentElement; // .board-wrap
    const availW = (wrap && wrap.clientWidth) || phone.clientWidth - 40;
    const availH = (wrap && wrap.clientHeight) || phone.clientHeight - 300;
    // Largest whole-pixel cell that fits BOTH dimensions.
    cellSize = Math.floor(Math.min(availW / cols, availH / rows));
    cellSize = Math.min(cellSize, 96); // cap: small boards don't get giant cells
    cellSize = Math.max(cellSize, 8); // tiny safety floor; never triggers on real screens
    const boardW = cellSize * cols;
    const boardH = cellSize * rows;
    boardEl.style.width = boardW + 'px';
    boardEl.style.height = boardH + 'px';
    // Under normal devices the board already fits, so `fit` is 1 and no transform
    // is applied. The uniform scale-to-fit stays ONLY as a final safety net for
    // extreme/unusual screens where even the 8px safety cell would overflow. It is
    // uniform, so grid size, geometry, hit-areas and gameplay are unchanged.
    const fit =
      availW > 0 && availH > 0
        ? Math.min(1, availW / boardW, availH / boardH)
        : 1;
    boardEl.style.transformOrigin = 'center center';
    boardEl.style.transform = fit < 1 ? 'scale(' + fit + ')' : '';
  }

  const center = (p) => [
    p.c * cellSize + cellSize / 2,
    p.r * cellSize + cellSize / 2,
  ];

  // Polyline through points with rounded corners (quadratic curve at each bend).
  function roundedPathD(pts, radius) {
    let d = 'M ' + pts[0][0] + ' ' + pts[0][1];
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i];
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i + 1];
      const inLen = Math.hypot(px - ax, py - ay);
      const outLen = Math.hypot(bx - px, by - py);
      const r = Math.min(radius, inLen / 2, outLen / 2);
      const inX = px - ((px - ax) / inLen) * r;
      const inY = py - ((py - ay) / inLen) * r;
      const outX = px + ((bx - px) / outLen) * r;
      const outY = py + ((by - py) / outLen) * r;
      d += ' L ' + inX + ' ' + inY + ' Q ' + px + ' ' + py + ' ' + outX + ' ' + outY;
    }
    const last = pts[pts.length - 1];
    d += ' L ' + last[0] + ' ' + last[1];
    return d;
  }

  // Geometry constants (fractions of the cell pitch) — tuned to the reference:
  // slim, elegant line (matching the Play-Store arrows), small square-ish corner
  // radius, compact chevron. Only the STROKE WIDTH is tuned here (now 0.12 of the
  // cell pitch — the slimmest value that still stays clearly above the 2px floor
  // on the smallest 13x13 Nightmare cell, ~2.8px); path geometry, arrowhead
  // shape, cell positions, spacing, hit-target, rounded caps/joins and animations
  // are untouched. The arrowhead's outline stroke (lineW * 0.9 below) scales with
  // it, so the chevron stays proportional. The max(2, ...) floor keeps the line
  // at least 2px so arrows never disappear on the densest boards.
  const LINE_W = (s) => Math.max(2, s * 0.12);
  const CORNER = 0.18; // bend radius
  const TIP = 0.36; // triangle tip past the head cell center
  const HEAD_LEN = 0.20; // triangle length (tip to base)
  const HEAD_HALF_W = 0.13; // triangle base half-width — close to the line
  const STEM = TIP - HEAD_LEN + 0.04; // stem tucks slightly under the triangle

  // Body "d" for a snake given its cell-center points (tail -> head).
  function snakeBodyD(pts, d, single) {
    const [hx, hy] = pts[pts.length - 1];
    const stemEnd = [hx + d.dc * cellSize * STEM, hy + d.dr * cellSize * STEM];
    let ps = single
      ? [[hx - d.dc * cellSize * 0.2, hy - d.dr * cellSize * 0.2]]
      : pts.slice();
    ps = ps.concat([stemEnd]);
    return roundedPathD(ps, cellSize * CORNER);
  }

  // Solid triangle pointer "d" for a head at (hx,hy) exiting toward d.
  function arrowHeadD(hx, hy, d) {
    const tipX = hx + d.dc * cellSize * TIP;
    const tipY = hy + d.dr * cellSize * TIP;
    const baseX = tipX - d.dc * cellSize * HEAD_LEN;
    const baseY = tipY - d.dr * cellSize * HEAD_LEN;
    const px = -d.dr; // perpendicular unit vector
    const py = d.dc;
    const w = cellSize * HEAD_HALF_W;
    return (
      'M ' + tipX + ' ' + tipY +
      ' L ' + (baseX + px * w) + ' ' + (baseY + py * w) +
      ' L ' + (baseX - px * w) + ' ' + (baseY - py * w) +
      ' Z'
    );
  }

  // Build an SVG <g> for one snake arrow: a winding line through its cells
  // ending in a chevron arrowhead (the maze-of-lines design).
  function makeArrowGroup(a) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'arrow');
    g.setAttribute('data-id', a.id);
    g.style.transformBox = 'fill-box';
    g.style.transformOrigin = 'center';
    g.style.willChange = 'transform, opacity';

    const d = E.DIRS[a.dir];
    const pts = a.cells.map(center);
    const [hx, hy] = pts[pts.length - 1];
    const lineW = LINE_W(cellSize);
    const single = a.cells.length === 1;

    const body = document.createElementNS(SVG_NS, 'path');
    body.setAttribute('class', 'arrow-body');
    body.setAttribute('d', snakeBodyD(pts, d, single));
    body.setAttribute('stroke-width', lineW);
    g.appendChild(body);

    const head = document.createElementNS(SVG_NS, 'path');
    head.setAttribute('class', 'arrow-head');
    head.setAttribute('d', arrowHeadD(hx, hy, d));
    head.setAttribute('stroke-width', lineW * 0.9); // soft rounded corners
    g.appendChild(head);

    // Fat invisible stroke over the same line = generous tap target.
    const hit = document.createElementNS(SVG_NS, 'path');
    hit.setAttribute('class', 'arrow-hit');
    hit.setAttribute('d', snakeBodyD(pts, d, single));
    hit.setAttribute('stroke-width', Math.round(cellSize * 0.66));
    g.appendChild(hit);

    g.addEventListener('click', () => onTap(a.id, g));
    return g;
  }

  function renderBoard() {
    boardEl.innerHTML = '';
    const W = currentLevel.cols * cellSize;
    const H = currentLevel.rows * cellSize;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.style.cssText = 'display:block;position:absolute;top:0;left:0;overflow:visible;';

    svg.appendChild(makeGridDots(W, H)); // background lattice, behind all arrows
    game.board.arrows.forEach(function (a) { svg.appendChild(makeArrowGroup(a)); });
    boardEl.appendChild(svg);

    if (pathsVisible) renderPaths();
  }

  // Subtle dotted grid behind the arrows. One <rect> filled with an SVG
  // <pattern> (one tile per cell) — scales with cellSize / board size and
  // costs two nodes regardless of grid size. The dot sits at the tile CENTRE
  // so tiling lands exactly one full round dot at every logical cell centre,
  // on the same coordinate system the arrows use ((c+0.5)*cellSize).
  function makeGridDots(W, H) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'grid-dots');
    const patId = 'grid-dot-pat';
    const defs = document.createElementNS(SVG_NS, 'defs');
    const pat = document.createElementNS(SVG_NS, 'pattern');
    pat.setAttribute('id', patId);
    pat.setAttribute('width', cellSize);
    pat.setAttribute('height', cellSize);
    pat.setAttribute('patternUnits', 'userSpaceOnUse');
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', cellSize / 2);
    dot.setAttribute('cy', cellSize / 2);
    dot.setAttribute('r', Math.max(1, cellSize * 0.06));
    pat.appendChild(dot);
    defs.appendChild(pat);
    g.appendChild(defs);
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', 0);
    rect.setAttribute('y', 0);
    rect.setAttribute('width', W);
    rect.setAttribute('height', H);
    rect.setAttribute('fill', 'url(#' + patId + ')');
    g.appendChild(rect);
    return g;
  }

  function renderLives() {
    livesEl.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const h = document.createElement('span');
      h.className = 'heart' + (i >= game.lives ? ' is-lost' : '');
      h.textContent = '❤';
      livesEl.appendChild(h);
    }
  }

  function updateHintBadge() {
    const hb = $('#hint-badge');
    hb.textContent = hintsLeft;
    hb.classList.toggle('is-empty', hintsLeft <= 0);
  }
  function setPathButtonActive(on) {
    const btn = document.querySelector('[data-action="paths"]');
    if (btn) btn.classList.toggle('is-active', on);
  }

  // Draw each arrow's trajectory line to the board edge.
  // Inserted as first child of the board SVG so it renders behind arrow tiles.
  function renderPaths() {
    clearPaths();
    const boardSvg = boardEl.querySelector('svg');
    if (!boardSvg) return;
    const W = currentLevel.cols * cellSize;
    const H = currentLevel.rows * cellSize;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'paths-layer');
    game.board.arrows.forEach(function (a) {
      const cx = a.col * cellSize + cellSize / 2;
      const cy = a.row * cellSize + cellSize / 2;
      let ex = cx, ey = cy;
      if (a.dir === 'up') ey = 0;
      else if (a.dir === 'down') ey = H;
      else if (a.dir === 'left') ex = 0;
      else ex = W;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', cx);
      line.setAttribute('y1', cy);
      line.setAttribute('x2', ex);
      line.setAttribute('y2', ey);
      line.setAttribute('stroke-width', Math.max(4, cellSize * 0.12));
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('class', E.hasClearPath(game.board, a) ? 'path-clear' : 'path-blocked');
      g.appendChild(line);
    });
    boardSvg.insertBefore(g, boardSvg.firstChild);
  }
  function clearPaths() {
    const old = boardEl.querySelector('.paths-layer');
    if (old) old.remove();
  }
  function togglePaths() {
    if (!game || game.status !== 'playing') return;
    pathsVisible = !pathsVisible;
    setPathButtonActive(pathsVisible);
    if (pathsVisible) {
      renderPaths();
      sfx.tap();
    } else {
      clearPaths();
    }
  }

  function onTap(id, el) {
    if (busy || !game || game.status !== 'playing') return;
    clearHints();
    const arrow = game.board.arrows.find((x) => x.id === id);
    const res = E.tapArrow(game, id);
    game = res.state;
    if (res.result === 'cleared' || res.result === 'won') {
      sfx.tapArrow(); // tap acknowledged; slide/remove play during the animation
      vibrate(15);
      // Input stays live during the slide-out so taps can chain quickly.
      animateClear(arrow, el, () => {
        if (pathsVisible) renderPaths(); // refresh lines after a clear
        if (res.result === 'won') onWin();
      });
    } else if (res.result === 'blocked' || res.result === 'lost') {
      sfx.block();
      vibrate(60);
      el.classList.add('blocked-flash');
      animateNudge(arrow, el);
      pulseLostHeart();
      setTimeout(() => el.classList.remove('blocked-flash'), 420);
      renderLives();
      hintTextEl.textContent = t('blocked');
      if (res.result === 'lost') {
        sfx.lose();
        setTimeout(onLose, 450);
      }
    }
  }

  /**
   * Slide-out animation: the snake travels ALONG ITS OWN PATH (train on
   * rails). Every vertex advances along the guide polyline (body path +
   * straight exit ray from the head), so a bent snake visibly straightens
   * through its curves as it leaves — exactly like the reference game.
   */
  function animateClear(arrow, el, done) {
    sfx.slide(); // the arrow starts sliding toward the edge
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (el.parentNode) el.parentNode.removeChild(el);
      done();
    };

    const d = E.DIRS[arrow.dir];
    const pts = arrow.cells.map(center);
    const n = pts.length;
    const single = n === 1;

    // Straight-ray distance from the head until the TAIL is fully off-board,
    // plus a margin so it visibly flies away before fading.
    const head = arrow.cells[n - 1];
    const cellsToEdge =
      arrow.dir === 'up' ? head.r + 1 :
      arrow.dir === 'down' ? currentLevel.rows - head.r :
      arrow.dir === 'left' ? head.c + 1 :
      currentLevel.cols - head.c;
    const exitLen = (cellsToEdge + 2.5) * cellSize;

    // Guide polyline: body path (tail -> head) + exit ray. Arc-length lookup.
    const guide = pts.concat([
      [pts[n - 1][0] + d.dc * exitLen, pts[n - 1][1] + d.dr * exitLen],
    ]);
    const acc = [0];
    for (let i = 1; i < guide.length; i++) {
      acc.push(
        acc[i - 1] +
          Math.hypot(guide[i][0] - guide[i - 1][0], guide[i][1] - guide[i - 1][1])
      );
    }
    const guideLen = acc[acc.length - 1];
    function pointAt(u) {
      if (u <= 0) return guide[0];
      for (let i = 1; i < guide.length; i++) {
        if (u <= acc[i]) {
          const t = (u - acc[i - 1]) / (acc[i] - acc[i - 1]);
          return [
            guide[i - 1][0] + (guide[i][0] - guide[i - 1][0]) * t,
            guide[i - 1][1] + (guide[i][1] - guide[i - 1][1]) * t,
          ];
        }
      }
      const over = u - guideLen; // extrapolate past the guide, straight out
      const lastP = guide[guide.length - 1];
      return [lastP[0] + d.dc * over, lastP[1] + d.dr * over];
    }

    const uMax = guideLen;
    // Brisk constant speed (~18 cells/s) so the travel is clearly VISIBLE,
    // with only a short soft start. Duration scales with distance.
    const ms = Math.max(420, Math.min(950, Math.round((uMax / cellSize) * 55)));
    // Start fading only once the TAIL has crossed the board edge — while the
    // snake is on the board it stays fully opaque and simply MOVES.
    const pathLen = acc[n - 1];
    const tailOffBoardU = pathLen + cellsToEdge * cellSize;
    const fadeStart = Math.min(0.88, tailOffBoardU / uMax);

    const bodyEl = el.querySelector('.arrow-body:not(.arrow-head)');
    const headEl = el.querySelector('.arrow-head');
    const hitEl = el.querySelector('.arrow-hit');
    if (hitEl) hitEl.remove(); // no taps on a leaving snake

    const t0 = performance.now();
    function frame(now) {
      // Board re-rendered (undo/resize/new level)? Stop quietly.
      if (!el.isConnected) {
        finish();
        return;
      }
      let t = (now - t0) / ms;
      if (t > 1) t = 1;
      // Speed ramps 40% -> 100% over the first 30%, then constant (visible
      // travel across the whole board, no end-loaded "teleport" feel).
      const A = 0.3;
      const p =
        t < A ? 0.4 * t + (0.3 * t * t) / A : 0.7 * A + (t - A);
      const u = (p / (1 - 0.3 * A)) * uMax;
      // Resample the body DENSELY along the rail so it follows every bend
      // (mapping only the original vertices would draw diagonal shortcuts).
      const hp = pointAt(pathLen + u);
      let newPts;
      if (single) {
        newPts = [hp];
      } else {
        const K = Math.max(2, Math.ceil(pathLen / (cellSize * 0.2)));
        newPts = [];
        for (let i = 0; i <= K; i++) {
          newPts.push(pointAt(u + (pathLen * i) / K));
        }
      }
      if (bodyEl) bodyEl.setAttribute('d', snakeBodyD(newPts, d, single));
      if (headEl) headEl.setAttribute('d', arrowHeadD(hp[0], hp[1], d));
      el.style.opacity =
        t <= fadeStart ? '1' : String(1 - (t - fadeStart) / (1 - fadeStart));
      if (t < 1) requestAnimationFrame(frame);
      else {
        sfx.clear(); // arrow has left the board ("arrow removed")
        finish();
      }
    }
    requestAnimationFrame(frame);
    // Safety net: if rAF stalls (hidden tab), still resolve the move.
    setTimeout(finish, ms + 300);
  }

  /**
   * Blocked feedback: the snake TRIES to move in its direction and bounces
   * back off the obstacle (forward-then-back lurch), like the real game.
   */
  function animateNudge(arrow, el) {
    const d = E.DIRS[arrow.dir];
    const amp = cellSize * 0.22;
    const ms = 280;
    const t0 = performance.now();
    function frame(now) {
      if (!el.isConnected) return;
      let t = (now - t0) / ms;
      if (t > 1) t = 1;
      const off = Math.sin(Math.PI * t) * amp; // out and back
      el.style.transform =
        'translate(' + d.dc * off + 'px,' + d.dr * off + 'px)';
      if (t < 1) requestAnimationFrame(frame);
      else el.style.transform = '';
    }
    requestAnimationFrame(frame);
  }

  function pulseLostHeart() {
    const hearts = livesEl.querySelectorAll('.heart');
    const idx = game.lives;
    if (hearts[idx]) {
      hearts[idx].classList.add('pulse');
      setTimeout(() => hearts[idx].classList.remove('pulse'), 400);
    }
  }

  // ---- win / lose / stats ----
  function starsFor() {
    const lost = 3 - game.lives;
    return lost === 0 ? 3 : lost === 1 ? 2 : 1;
  }

  function recordStatsOnWin(stars) {
    const s = store.stats;
    const tp = todayParts();
    const dv = { y: tp.y, m: tp.m, d: tp.day }; // numeric date, formatted at render
    s.wins += 1;
    s.dates.mostWins = dv;

    s.winStreak += 1;
    if (s.winStreak > s.bestWinStreak) {
      s.bestWinStreak = s.winStreak;
      s.dates.bestWinStreak = dv;
    }

    // daily streak
    if (s.lastPlayDay !== tp.dayKey) {
      const yest = new Date();
      yest.setDate(yest.getDate() - 1);
      const yKey =
        yest.getFullYear() + '-' + (yest.getMonth() + 1) + '-' + yest.getDate();
      s.dailyStreak = s.lastPlayDay === yKey ? s.dailyStreak + 1 : 1;
      s.lastPlayDay = tp.dayKey;
      if (s.dailyStreak > s.longestDaily) {
        s.longestDaily = s.dailyStreak;
        s.dates.longestDaily = dv;
      }
    }

    // awards — thresholds come from the shared AWARDS definition (single source
    // of truth), so the unlock rule stays in sync with the Collection cards and
    // Award detail page. Perfect Play unlocks on any 3-star (no-life-lost) win.
    if (store.unlocked >= AWARD_BY_KEY.levelLegend.required) s.awards.levelLegend = true;
    if (stars === 3) s.awards.perfectPlay = true;
    if (s.winStreak >= AWARD_BY_KEY.unstoppable.required) s.awards.unstoppable = true;
  }

  // Single source of truth for the Level Complete celebration messages, tiered by
  // performance (star rating). Higher stars => more emphatic praise.
  const CELEBRATIONS = {
    3: ['Perfect!', 'Outstanding!', 'Incredible!', 'Superb!', 'Brilliant!'],
    2: ['Amazing!', 'Fantastic!', 'Excellent!', 'Awesome!'],
    1: ['Great!', 'Nice Work!', 'Well Done!'],
  };
  // Shared recent-history cache so messages feel varied over a long session.
  const CELEBRATION_HISTORY_MAX = 4;
  const celebrationHistory = [];
  // Pick a message from the star tier, avoiding recently-shown ones when possible;
  // only allow a repeat once every option in that tier has been used recently.
  function pickCelebration(stars) {
    const pool = CELEBRATIONS[stars] || CELEBRATIONS[1];
    let choices = pool.filter((m) => celebrationHistory.indexOf(m) === -1);
    if (choices.length === 0) choices = pool; // every option used recently -> allow repeat
    const msg = choices[Math.floor(Math.random() * choices.length)];
    celebrationHistory.push(msg);
    if (celebrationHistory.length > CELEBRATION_HISTORY_MAX) celebrationHistory.shift();
    return msg;
  }

  // Play-Store-style celebration shown BEFORE the Level Complete dialog. Purely
  // visual: reuses the existing .overlay (backdrop/fade) and the win jingle
  // already sounded by onWin. Auto-dismisses after a short duration; tap anywhere
  // to skip. `stars` selects the performance-based message only — rewards are
  // unchanged and shown by the normal Level Complete dialog, not here.
  let celebrateTimer = null;
  function showCelebration(stars, onDone) {
    const overlay = $('#celebrate-overlay');
    if (!overlay) { onDone(); return; }

    // Performance-based message (tiered by star rating, history-aware) — now the
    // sole, centered focus of the celebration.
    $('#celebrate-text').textContent = pickCelebration(stars);

    // Restart the entrance animation (message fades/scales in).
    const content = $('#celebrate-content');
    content.classList.remove('is-in');
    void content.offsetWidth;
    content.classList.add('is-in');
    overlay.classList.add('is-active');

    // Spawn confetti AFTER the overlay is displayed so the fall distance is read
    // from the now-laid-out container height.
    spawnConfetti($('#celebrate-confetti'));

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(celebrateTimer);
      overlay.onclick = null;
      overlay.classList.remove('is-active');
      // Clear confetti once the overlay has faded out.
      setTimeout(() => { $('#celebrate-confetti').innerHTML = ''; }, 300);
      onDone();
    };
    celebrateTimer = setTimeout(finish, 1600); // existing-style short duration
    overlay.onclick = finish; // tap to skip
  }

  // Lightweight confetti using the theme's own colours. No new sound/system.
  function spawnConfetti(container) {
    container.innerHTML = '';
    const colors = [
      'var(--accent)', 'var(--gold)', 'var(--heart)', 'var(--accent-2)', 'var(--navy)',
    ];
    const fall = (container.clientHeight || 700) + 24;
    for (let i = 0; i < 32; i++) {
      const p = document.createElement('span');
      p.className = 'confetti-piece';
      p.style.left = Math.random() * 100 + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = (Math.random() * 0.35).toFixed(2) + 's';
      p.style.animationDuration = (1.1 + Math.random() * 0.8).toFixed(2) + 's';
      p.style.setProperty('--fall', fall + 'px');
      p.style.setProperty('--drift', ((Math.random() * 2 - 1) * 60).toFixed(0) + 'px');
      p.style.setProperty('--rot', (Math.random() * 540).toFixed(0) + 'deg');
      container.appendChild(p);
    }
  }

  function onWin() {
    if (gameMode === 'challenge') { onChallengeWin(); return; }
    // Snapshot progress so we can sound the milestones that this win triggers.
    const prevUnlocked = store.unlocked;
    const prevAwards = Object.assign({}, store.stats.awards);
    const prevDaily = store.stats.dailyStreak;

    sfx.win(); // win / level-complete jingle
    vibrate([20, 40, 20]);
    const stars = starsFor();
    const idx = currentLevel.index;
    store.stars[idx] = Math.max(store.stars[idx] || 0, stars);
    // Endless progression: advance the unlocked level with no pack-size cap.
    if (idx >= store.unlocked) store.unlocked = idx + 1;
    recordStatsOnWin(stars);
    save();

    // Milestone cues, staggered after the jingle so nothing overlaps.
    const leveledUp = store.unlocked > prevUnlocked;
    const streakUp = store.stats.dailyStreak > prevDaily;
    const newAward = Object.keys(store.stats.awards).some(
      (k) => store.stats.awards[k] && !prevAwards[k]
    );
    let delay = 430;
    if (leveledUp) { setTimeout(sfx.levelUnlock, delay); delay += 340; }
    if (streakUp) { setTimeout(sfx.streak, delay); delay += 380; }
    if (newAward) { setTimeout(sfx.collectionUnlock, delay); delay += 340; }

    const showLevelComplete = () =>
      showDialog({
        silent: true, // the win jingle already sounded this moment
        title: t('levelComplete'),
        stars: stars,
        msg: t('solvedIn', { n: game.moves }),
        actions: [
          { label: t('nextLevel'), primary: true, fn: () => startLevel(idx + 1) },
          { label: t('home'), primary: false, fn: gotoHome },
        ],
      });

    // Existing post-win flow (unchanged): daily-streak celebration then the
    // Level Complete dialog. streakUp is true only when today's day-based streak
    // actually advanced (first win of a new day).
    const proceed = () => {
      if (streakUp) {
        showDialog({
          icon: '🔥',
          title: t('dayStreakTitle', { n: store.stats.dailyStreak }),
          stars: 0,
          msg: t('dayStreakSub'),
          actions: [
            { label: t('continueLabel'), primary: true, fn: showLevelComplete },
          ],
        });
      } else {
        showLevelComplete();
      }
    };

    // Play-Store-style celebration first, then continue to the normal flow.
    showCelebration(stars, proceed);
  }

  function onLose() {
    if (gameMode === 'challenge') { onChallengeLose(); return; }
    store.stats.winStreak = 0;
    save();
    showDialog({
      silent: true, // the lose cue already sounded this moment
      title: t('outOfLives'),
      stars: 0,
      msg: t('noLivesLeft'),
      actions: [
        { label: t('retry'), primary: true, fn: () => startLevel(currentLevel.index) },
        { label: t('home'), primary: false, fn: gotoHome },
      ],
    });
  }

  // ---- challenge win / lose (isolated from normal progression & stats) ----
  function isMonthlyMode() {
    return !!(currentChallenge && currentChallenge.type === 'monthly');
  }
  function onChallengeWin() {
    sfx.win();
    vibrate([20, 40, 20]);
    const stars = starsFor();
    const monthly = isMonthlyMode();
    const date = monthly
      ? new Date()
      : (currentChallenge && currentChallenge.date) || new Date();
    // Save progress (idempotent: ChallengeManager keeps best stars and never
    // double-counts a day/month, so replaying grants nothing extra).
    if (monthly) challenges.completeMonthly({ stars: stars, moves: game.moves });
    else challenges.completeDaily({ stars: stars, moves: game.moves }, date);
    // No completion popup. Refresh the dependent screens, then return straight to
    // the Challenge Calendar using the standard screen transition. gotoChallenge
    // → renderChallenge → renderCalendar redraws immediately, so the completed day
    // is a solid green circle with its white number and the "Play Today's Challenge" button
    // hides for the now-completed day — no need to reopen the screen.
    updateHome();
    renderCollection();
    gotoChallenge();
  }

  function onChallengeLose() {
    // Challenge loss does not touch the normal win streak / stats.
    const retry = isMonthlyMode() ? startMonthlyChallenge : startDailyChallenge;
    showDialog({
      silent: true,
      title: t('outOfLives'),
      stars: 0,
      msg: t('noLivesLeft'),
      actions: [
        { label: t('retry'), primary: true, fn: retry },
        { label: t('backHome'), primary: false, fn: gotoHome },
      ],
    });
  }

  // ---- power-ups ----
  function doHint() {
    if (busy || !game || game.status !== 'playing') return;
    if (hintsLeft <= 0) {
      toast(t('noCharges'));
      return;
    }
    clearHints();
    const id = E.hint(game);
    if (id == null) {
      toast(t('noMoves'));
      return;
    }
    const el = boardEl.querySelector('.arrow[data-id="' + id + '"]');
    if (el) {
      el.classList.add('is-hintable');
      hintsLeft -= 1;
      updateHintBadge();
      sfx.tap();
      setTimeout(clearHints, 2200);
    }
  }
  function clearHints() {
    boardEl
      .querySelectorAll('.arrow.is-hintable')
      .forEach((el) => el.classList.remove('is-hintable'));
  }

  // ---- dialog / toast ----
  function showDialog(opts) {
    $('#dialog-title').textContent = opts.title;
    // The stars slot doubles as a large-icon slot when opts.icon is set (e.g.
    // the daily-streak flame); otherwise it renders the usual star rating.
    const starsEl = $('#dialog-stars');
    starsEl.textContent = opts.icon
      ? opts.icon
      : opts.stars > 0
      ? '★'.repeat(opts.stars) + '☆'.repeat(3 - opts.stars)
      : '';
    starsEl.classList.toggle('dialog-stars--icon', !!opts.icon);
    $('#dialog-msg').textContent = opts.msg || '';
    const actions = $('#dialog-actions');
    actions.innerHTML = '';
    opts.actions.forEach((a) => {
      const b = document.createElement('button');
      b.className = 'btn ' + (a.primary ? 'btn--primary' : 'btn--ghost');
      b.textContent = a.label;
      b.addEventListener('click', () => {
        hideOverlay();
        a.fn();
      });
      actions.appendChild(b);
    });
    overlay.classList.add('is-active');
    if (!opts.silent) sfx.popupOpen();
  }
  function hideOverlay() {
    const wasOpen = overlay.classList.contains('is-active');
    overlay.classList.remove('is-active');
    if (wasOpen) sfx.popupClose();
  }
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-show'), 1500);
  }

  // ---- in-game controls ----
  function doUndo() {
    if (busy || !game) return;
    const before = game.board.arrows.length;
    const res = E.undo(game);
    game = res.state;
    if (game.board.arrows.length !== before) {
      renderBoard();
      sfx.undo();
      hintTextEl.textContent = t('undone');
    } else {
      toast(t('nothingUndo'));
    }
  }

  // ---------------- settings ----------------
  function applySettingsToUI() {
    document.body.classList.toggle('dark', !!store.settings.dark);
    document.querySelectorAll('.toggle').forEach((tg) => {
      const key = tg.dataset.toggle;
      tg.setAttribute('aria-checked', store.settings[key] ? 'true' : 'false');
    });
    const langName =
      store.lang === 'hi' ? 'हिन्दी' : store.lang === 'es' ? 'Español' : 'English';
    $('#lang-value').textContent = langName;
  }
  function toggleSetting(key, el) {
    store.settings[key] = !store.settings[key];
    el.setAttribute('aria-checked', store.settings[key] ? 'true' : 'false');
    if (key === 'dark') document.body.classList.toggle('dark', store.settings.dark);
    if (key === 'removeAds' && store.settings[key]) toast(t('comingSoon'));
    save();
    // Toggle click: on/off cue. (Turning Sound off correctly stays silent —
    // beep() bails on the new setting.)
    if (store.settings[key]) sfx.toggleOn();
    else sfx.toggleOff();
  }
  // Rate Us: 5★ shows an in-app thank-you dialog (no store redirect);
  // "Could be better" routes to direct email feedback. Reuses the existing
  // dialog component (same pattern as the win/lose dialogs).
  const APP_VERSION = '1.0.0';
  function doRate() {
    showDialog({
      title: t('rateUs'),
      stars: 0,
      msg: t('ratePrompt'),
      actions: [
        { label: t('rateLove'), primary: true, fn: rateFive },
        { label: t('rateMeh'), primary: false, fn: doWrite },
      ],
    });
  }
  // 5★ → in-app thank-you (no store redirect). The tapped action already ran
  // hideOverlay(), so this opens a fresh dialog; its OK button closes the
  // overlay and reveals the Settings screen underneath.
  function rateFive() {
    showDialog({
      title: t('rateThanksTitle'),
      stars: 0,
      msg: t('rateThanksMsg'),
      actions: [{ label: t('ok'), primary: true, fn: function () {} }],
    });
  }
  // Write Us: open the OS email composer pre-filled with app / version / save
  // info. The composer itself is native (no in-app UI); toast is the fallback.
  function doWrite() {
    const body =
      'App: Arrows\n' +
      'Version: ' + APP_VERSION + '\n' +
      'Level: ' + store.unlocked + '\n' +
      'Wins: ' + store.stats.wins + '\n' +
      'Streak: ' + store.stats.winStreak + '\n\n';
    const url =
      'mailto:support@arrows.game?subject=' +
      encodeURIComponent(t('writeSubject')) +
      '&body=' + encodeURIComponent(body);
    try {
      window.location.href = url;
    } catch (e) {
      /* native shell handles the mailto intent */
    }
    toast('support@arrows.game');
  }
  // Write Us (Settings) is temporarily replaced by an in-app "Coming Soon"
  // notice — no mailto. doWrite() above is left intact for the "Could be
  // better" rating path. OK closes the overlay, revealing Settings underneath.
  function writeComingSoon() {
    showDialog({
      title: t('writeSoonTitle'),
      stars: 0,
      msg: t('writeSoonMsg'),
      actions: [{ label: t('ok'), primary: true, fn: function () {} }],
    });
  }
  function openLangPicker() {
    const list = $('#lang-list');
    const opts = [
      { code: 'en', label: 'English' },
      { code: 'hi', label: 'हिन्दी' },
      { code: 'es', label: 'Español' },
    ];
    list.innerHTML = '';
    opts.forEach((o) => {
      const b = document.createElement('button');
      b.className = 'lang-option' + (store.lang === o.code ? ' is-current' : '');
      b.textContent = o.label;
      b.addEventListener('click', () => {
        setLanguage(o.code);
        langOverlay.classList.remove('is-active');
        sfx.popupClose();
      });
      list.appendChild(b);
    });
    langOverlay.classList.add('is-active');
    sfx.popupOpen();
  }
  function setLanguage(code) {
    store.lang = code;
    I.setLang(code);
    save();
    I.apply(document);
    applySettingsToUI();
    updateHome();
  }
  function resetProgress() {
    const keepLang = store.lang;
    const keepDark = store.settings.dark;
    store = deepDefault();
    store.lang = keepLang;
    store.settings.dark = keepDark;
    initChallenges(); // re-point manager at the fresh challenge state
    I.setLang(keepLang);
    save();
    I.apply(document);
    applySettingsToUI();
    updateHome();
    renderCollection();
    toast(t('progressReset'));
  }

  // ---------------- events ----------------
  console.log('[T-INIT] reached event-listener registration'); // TEMP DIAGNOSTIC
  document.addEventListener('click', (e) => {
    console.log('[T3] document click handler entry'); // TEMP DIAGNOSTIC
    ensureAudio(); // unlock/resume audio on the first user gesture
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      console.log('[T4] nav=' + nav.dataset.nav); // TEMP DIAGNOSTIC
      sfx[nav.dataset.nav === 'home' ? 'back' : 'click']();
      switch (nav.dataset.nav) {
        case 'home': gotoHome(); break;
        case 'collection': gotoCollection(); break;
        case 'settings': gotoSettings(); break;
        case 'locked20':
          if (level20Complete()) gotoChallenge();
          else toast(t('completeToUnlock', { n: LEVEL20 }));
          break;
      }
      return;
    }
    const act = e.target.closest('[data-action]');
    if (act) {
      console.log('[T4] action=' + act.dataset.action); // TEMP DIAGNOSTIC
      switch (act.dataset.action) {
        // Actions below that open a dialog/picker or have their own cue
        // (undo/hint/paths/language/rate/privacy/terms) are not double-sounded.
        case 'play': sfx.click(); startLevel(store.unlocked); break;
        case 'play-daily': sfx.click(); startDailyChallenge(); break;
        case 'challenge-prev': navMonth(-1); break;
        case 'challenge-next': navMonth(1); break;
        case 'challenge-back': sfx.back(); gotoHome(); break;
        case 'back': sfx.back(); gotoHome(); break;
        case 'achievement-back': sfx.back(); gotoCollection(); break;
        case 'achievement-current': {
          sfx.click();
          const cur = $('#achievement-current');
          if (cur) { cur.classList.remove('pulse'); void cur.offsetWidth; cur.classList.add('pulse'); }
          break;
        }
        case 'trophy-back': sfx.back(); gotoCollection(); break;
        case 'award-back': sfx.back(); gotoCollection(); break;
        case 'streak': sfx.click(); gotoDaily(); break;
        case 'daily-back': sfx.back(); gotoHome(); break;
        case 'trophy-goto':
          if (trophyDetail) {
            sfx.click();
            gotoChallengeMonth(trophyDetail.year, trophyDetail.month);
          }
          break;
        case 'undo': doUndo(); break;
        case 'hint': doHint(); break;
        case 'paths': togglePaths(); break;
        case 'language': openLangPicker(); break;
        case 'restore': sfx.click(); toast(t('nothingRestore')); break;
        case 'rate': doRate(); break;
        case 'write': sfx.click(); writeComingSoon(); break;
        case 'privacy': infoDialog(t('privacy'), t('privacyText')); break;
        case 'terms': infoDialog(t('termsOfService'), t('termsText')); break;
        case 'reset': sfx.click(); resetProgress(); break;
      }
      return;
    }
    const collect = e.target.closest('[data-collect]');
    if (collect) {
      openCollectItem(collect);
      return;
    }
    const calDay = e.target.closest('[data-cal-day]');
    if (calDay) {
      selectCalendarDay(calDay);
      return;
    }
    const tog = e.target.closest('[data-toggle]');
    if (tog) toggleSetting(tog.dataset.toggle, tog);

    if (e.target === langOverlay) {
      langOverlay.classList.remove('is-active');
      sfx.popupClose();
    }
  });

  window.addEventListener('resize', () => {
    if (phone.classList.contains('in-game') && currentLevel) {
      layoutBoard();
      renderBoard();
    }
  });

  // ---------------- boot ----------------
  I.setLang(store.lang);
  I.apply(document);
  applySettingsToUI();
  updateHome();
  gotoHome();
  console.log('[T-INIT] boot complete — handler registered & home shown'); // TEMP DIAGNOSTIC

  // smoke-test hook
  window.__ARROWS_UI__ = {
    startLevel,
    getGame: () => game,
    tap: (id) => {
      const el = boardEl.querySelector('.arrow[data-id="' + id + '"]');
      if (el) onTap(id, el);
    },
    autoSolve: () => E.solve(game.board),
    gotoCollection,
    gotoSettings,
    levelsCount: LEVELS.length,
    getChallenges: () => challenges, // Phase 2 foundation API (no UI yet)
  };
})();
