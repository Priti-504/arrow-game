/*
 * Challenge system — FOUNDATION ONLY (no UI, no gameplay).
 *
 * Produces deterministic Daily and Monthly challenge levels and manages their
 * save/progress data. Challenge boards are generated EXCLUSIVELY through the
 * frozen engine's `generateLevel()` with a date-derived seed, so a given date
 * always yields the same board. This module contains no arrow/board/rendering
 * logic and never touches gameplay — it only exposes a small API for ui.js.
 *
 * UMD wrapper mirrors levels.js so it runs in the browser (window.ArrowsChallenges)
 * and under Node (module.exports) for testing.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.ArrowsChallenges = factory(root.ArrowsEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // Board shapes for challenges, kept inside the engine's proven range (these
  // match mid-pack levels in levels.js) so generation is reliable.
  const DAILY_SPEC = { rows: 6, cols: 6, minLen: 4, maxLen: 8 };
  const MONTHLY_SPEC = { rows: 8, cols: 8, minLen: 5, maxLen: 10 };

  const MONTHS = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  // ---- deterministic date keys (local time, matches ui.js todayParts) ----
  function dayKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function monthKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1);
  }
  function dayLabel(d) {
    return MONTHS[d.getMonth()] + ' ' + d.getDate() + ' ' + d.getFullYear();
  }
  // Key for the calendar day before `d` (used for streak continuity).
  function prevDayKey(d) {
    return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
  }

  // ---- deterministic seeds (distinct bases so daily/monthly never collide) ----
  function dailySeed(d) {
    return (d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()) >>> 0;
  }
  function monthlySeed(d) {
    return (500000000 + d.getFullYear() * 100 + (d.getMonth() + 1)) >>> 0;
  }

  // ---- generation (reuses engine.generateLevel ONLY) ----
  function generate(id, spec, baseSeed) {
    let lvl = null;
    // Try a few consecutive seeds so generation reliably succeeds.
    for (let s = 0; s < 60 && !lvl; s++) {
      lvl = E.generateLevel({
        id: id,
        rows: spec.rows,
        cols: spec.cols,
        minLen: spec.minLen,
        maxLen: spec.maxLen,
        seed: baseSeed + s,
      });
    }
    if (!lvl) {
      // Defensive fallback (same shape as levels.js): a guaranteed-solvable
      // row of single up-arrows. Should never trigger for these specs.
      const arrows = [];
      for (let c = 0; c < spec.cols; c++) arrows.push(E.createArrow(c + 1, 0, c, 'up'));
      lvl = {
        id: id,
        rows: spec.rows,
        cols: spec.cols,
        arrows: arrows,
        difficulty: 1,
        optimalMoves: arrows.length,
      };
    }
    return lvl;
  }

  function generateDaily(date) {
    const d = date || new Date();
    return generate('daily-' + dayKey(d), DAILY_SPEC, dailySeed(d));
  }
  function generateMonthly(date) {
    const d = date || new Date();
    return generate('monthly-' + monthKey(d), MONTHLY_SPEC, monthlySeed(d));
  }

  // ---- save schema ----
  function defaults() {
    return {
      daily: {},   // 'Y-M-D' -> { completed, stars, moves, date }
      monthly: {}, // 'Y-M'   -> { completed, stars, moves, date }
      streak: 0, // current consecutive-day daily-challenge streak
      bestStreak: 0,
      lastDay: null, // 'Y-M-D' of the last completed daily challenge
      totalCompleted: 0, // lifetime daily challenges completed
    };
  }

  function clampStars(n) {
    n = n | 0;
    return n < 0 ? 0 : n > 3 ? 3 : n;
  }

  // ---- ChallengeManager ----
  // Operates on a live challenge-state object (owned/persisted by ui.js). All
  // mutations call the supplied `save` so persistence stays with the host.
  function createManager(opts) {
    opts = opts || {};
    const save = typeof opts.save === 'function' ? opts.save : function () {};
    const now = typeof opts.now === 'function' ? opts.now : function () { return new Date(); };
    const state = opts.state || defaults();
    // Defensive: ensure every schema field exists on the supplied state.
    const base = defaults();
    for (const k in base) if (!(k in state)) state[k] = base[k];

    const levelCache = {}; // key -> level (safe: deterministic)

    function today() { return now(); }

    function dailyLevel(date) {
      const d = date || today();
      const id = 'daily-' + dayKey(d);
      if (!levelCache[id]) levelCache[id] = generateDaily(d);
      return levelCache[id];
    }
    function monthlyLevel(date) {
      const d = date || today();
      const id = 'monthly-' + monthKey(d);
      if (!levelCache[id]) levelCache[id] = generateMonthly(d);
      return levelCache[id];
    }

    function dailyProgress(date) {
      const d = date || today();
      return state.daily[dayKey(d)] || { completed: false, stars: 0, moves: 0 };
    }
    function monthlyProgress(date) {
      const d = date || today();
      return state.monthly[monthKey(d)] || { completed: false, stars: 0, moves: 0 };
    }

    function completeDaily(result, date) {
      result = result || {};
      const d = date || today();
      const key = dayKey(d);
      const prev = state.daily[key] || {};
      const already = !!prev.completed;
      state.daily[key] = {
        completed: true,
        stars: Math.max(prev.stars || 0, clampStars(result.stars)),
        moves: result.moves || prev.moves || 0,
        date: dayLabel(d),
      };
      if (!already) {
        state.totalCompleted += 1;
        // Consecutive-day streak.
        state.streak = state.lastDay === prevDayKey(d) ? state.streak + 1 : 1;
        state.lastDay = key;
        if (state.streak > state.bestStreak) state.bestStreak = state.streak;
      }
      save();
      return state.daily[key];
    }

    // Monthly progress for the daily challenges: how many days in `date`'s
    // month are completed, out of that month's total days. Read-only.
    function monthProgress(date) {
      const d = date || today();
      const prefix = d.getFullYear() + '-' + (d.getMonth() + 1) + '-';
      let completed = 0;
      for (const k in state.daily) {
        if (k.indexOf(prefix) === 0 && state.daily[k] && state.daily[k].completed) {
          completed += 1;
        }
      }
      const total = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return { completed: completed, total: total };
    }

    function completeMonthly(result, date) {
      result = result || {};
      const d = date || today();
      const key = monthKey(d);
      const prev = state.monthly[key] || {};
      state.monthly[key] = {
        completed: true,
        stars: Math.max(prev.stars || 0, clampStars(result.stars)),
        moves: result.moves || prev.moves || 0,
        date: dayLabel(d),
      };
      save();
      return state.monthly[key];
    }

    return {
      // keys / seeds (deterministic)
      dayKey: function (date) { return dayKey(date || today()); },
      monthKey: function (date) { return monthKey(date || today()); },
      dailySeed: function (date) { return dailySeed(date || today()); },
      monthlySeed: function (date) { return monthlySeed(date || today()); },
      // levels (frozen-engine generated)
      getDailyLevel: dailyLevel,
      getMonthlyLevel: monthlyLevel,
      startDaily: function (date) {
        const d = date || today();
        return { type: 'daily', key: dayKey(d), level: dailyLevel(d) };
      },
      startMonthly: function (date) {
        const d = date || today();
        return { type: 'monthly', key: monthKey(d), level: monthlyLevel(d) };
      },
      // progress
      getDailyProgress: dailyProgress,
      getMonthlyProgress: monthlyProgress,
      getMonthProgress: monthProgress,
      isDailyCompleted: function (date) { return !!dailyProgress(date).completed; },
      isMonthlyCompleted: function (date) { return !!monthlyProgress(date).completed; },
      completeDaily: completeDaily,
      completeMonthly: completeMonthly,
      // streak / raw state
      getStreak: function () { return state.streak; },
      // Current *live* streak: the stored streak only counts if the last
      // completed day is today or yesterday; a missed day breaks it to 0.
      getCurrentStreak: function (date) {
        const d = date || today();
        if (!state.lastDay) return 0;
        return state.lastDay === dayKey(d) || state.lastDay === prevDayKey(d)
          ? state.streak
          : 0;
      },
      getBestStreak: function () { return state.bestStreak; },
      getTotalCompleted: function () { return state.totalCompleted; },
      getState: function () { return state; },
    };
  }

  return {
    DAILY_SPEC: DAILY_SPEC,
    MONTHLY_SPEC: MONTHLY_SPEC,
    dayKey: dayKey,
    monthKey: monthKey,
    dailySeed: dailySeed,
    monthlySeed: monthlySeed,
    generateDaily: generateDaily,
    generateMonthly: generateMonthly,
    defaults: defaults,
    createManager: createManager,
  };
});
