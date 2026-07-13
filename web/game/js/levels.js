/*
 * Level pack — generated deterministically from the engine at load time.
 * Each level uses a fixed seed, so the same 20 levels appear every run
 * (reproducible, exactly as the R&D doc recommends). Difficulty ramps up.
 *
 * Levels are SNAKE boards: the whole grid is partitioned into winding
 * arrow-lines (the maze look). rows/cols and snake length grow per level.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.ArrowsLevels = factory(root.ArrowsEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // (rows, cols, snake min/max length) curve — small/easy to big/denser.
  // Long snakes = long continuous winding lines (the packed maze look).
  const SPECS = [
    { rows: 4, cols: 4, minLen: 3, maxLen: 5 },
    { rows: 4, cols: 4, minLen: 3, maxLen: 6 },
    { rows: 5, cols: 5, minLen: 3, maxLen: 6 },
    { rows: 5, cols: 5, minLen: 4, maxLen: 7 },
    { rows: 6, cols: 6, minLen: 4, maxLen: 7 },
    { rows: 6, cols: 6, minLen: 4, maxLen: 8 },
    { rows: 7, cols: 7, minLen: 4, maxLen: 8 },
    { rows: 7, cols: 7, minLen: 4, maxLen: 9 },
    { rows: 8, cols: 8, minLen: 4, maxLen: 9 },
    { rows: 8, cols: 8, minLen: 5, maxLen: 10 },
    { rows: 9, cols: 9, minLen: 5, maxLen: 11 },
    { rows: 9, cols: 9, minLen: 5, maxLen: 12 },
    { rows: 9, cols: 9, minLen: 5, maxLen: 12 },
    { rows: 10, cols: 10, minLen: 5, maxLen: 12 },
    { rows: 10, cols: 10, minLen: 6, maxLen: 13 },
    { rows: 10, cols: 10, minLen: 6, maxLen: 14 },
    { rows: 11, cols: 11, minLen: 6, maxLen: 14 },
    { rows: 11, cols: 11, minLen: 6, maxLen: 15 },
    { rows: 11, cols: 11, minLen: 7, maxLen: 16 },
    { rows: 12, cols: 12, minLen: 7, maxLen: 16 },
  ];

  // Build ONE level for a 1-based index, deterministically. Indices within the
  // fixed pack use their spec; indices beyond it continue at the last (hardest)
  // spec so progression never runs out. Seeds/ids match the original pack, so
  // levels 1..SPECS.length are byte-identical to before.
  function buildLevel(index) {
    const spec = index <= SPECS.length ? SPECS[index - 1] : SPECS[SPECS.length - 1];
    let lvl = null;
    // Try a few seeds so generation reliably succeeds for this spec.
    for (let s = 0; s < 50 && !lvl; s++) {
      lvl = E.generateLevel({
        id: 'lvl-' + index,
        rows: spec.rows,
        cols: spec.cols,
        minLen: spec.minLen,
        maxLen: spec.maxLen,
        seed: 1000 * index + s,
      });
    }
    if (!lvl) {
      // Extremely defensive fallback (shouldn't happen for these specs):
      // a guaranteed-solvable row of single-cell edge arrows pointing up.
      const arrows = [];
      for (let c = 0; c < spec.cols; c++) {
        arrows.push(E.createArrow(c + 1, 0, c, 'up'));
      }
      lvl = {
        id: 'lvl-' + index,
        rows: spec.rows,
        cols: spec.cols,
        arrows: arrows,
        difficulty: 1,
        optimalMoves: arrows.length,
      };
    }
    lvl.index = index;
    return lvl;
  }

  function build() {
    const levels = [];
    for (let i = 1; i <= SPECS.length; i++) levels.push(buildLevel(i));
    return levels;
  }

  return { build: build, buildLevel: buildLevel, SPECS: SPECS };
});
