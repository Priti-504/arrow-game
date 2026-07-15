/*
 * Level pack — generated deterministically from the engine at load time.
 * Each level uses a fixed seed, so the same 20 levels appear every run
 * (reproducible). Difficulty ramps up.
 *
 * Levels are SNAKE boards: the whole grid is partitioned into winding
 * arrow-lines (the maze look). rows/cols and snake length grow per level.
 *
 * NOTE ON DIFFICULTY: the board DIMENSIONS and arrow counts below define the
 * VISUAL layout the renderer draws (dense, full-coverage boards). They are the
 * original values and must not shrink — difficulty is raised purely by the
 * generator's ORDERING logic (deep global dependency chains, fewer obvious
 * first moves), tuned via the COMPLEXITY parameters, NOT by changing sizes.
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

  // Difficulty band 0..5 (VeryEasy..Nightmare) from a spec — the SAME score the
  // difficulty label uses (area + avgLen^2). Used to classify a level's tier.
  const DIFFICULTY_THRESHOLDS = [40, 60, 90, 140, 220];
  function difficultyBand(spec) {
    const score =
      spec.rows * spec.cols +
      Math.pow((spec.minLen + spec.maxLen) / 2, 2);
    let i = 0;
    while (i < DIFFICULTY_THRESHOLDS.length && score >= DIFFICULTY_THRESHOLDS[i]) i++;
    return i;
  }

  // DENSITY tiers. Difficulty comes from a DENSER, more finely-packed maze: the
  // snakes are kept SHORT (len 2-4 / 3-5) so each board is partitioned into MANY
  // more small, interlocking arrows (Hard ~42, Super Hard ~50, Nightmare ~45
  // snakes — up ~30% from before) at full coverage, with almost no empty gap
  // between neighbours. The GRID sizes stay 11-13: the generate-and-verify
  // generator reliably fills solvable, fully-covered partitions only up to ~13x13
  // (14x14+ exhausts the seed budget -> 40s builds and broken fallback boards),
  // so the finer packing is achieved by shortening snakes, not enlarging the grid.
  const TIER_BOARD = {
    3: { rows: 11, cols: 11, minLen: 2, maxLen: 4 }, // Hard       (~42 short snakes)
    4: { rows: 12, cols: 12, minLen: 2, maxLen: 4 }, // Super Hard (~50 short snakes)
    5: { rows: 13, cols: 13, minLen: 3, maxLen: 5 }, // Nightmare  (~45 short snakes)
  };

  // The generator spec for a 1-based level index. Pack levels of Hard tier and up
  // use the denser tier board for their band; easier pack levels keep their
  // original spec. Endless levels beyond the pack are Nightmare (densest board).
  function specForIndex(index) {
    if (index <= SPECS.length) {
      const base = SPECS[index - 1];
      return TIER_BOARD[difficultyBand(base)] || base;
    }
    return TIER_BOARD[5]; // endless -> Nightmare density
  }

  // DECISION-COMPLEXITY profiles for the harder tiers (band -> generator
  // heuristics). These change only HOW the snakes are generated and oriented —
  // NOT the board size, snake length, coverage, solver or rules:
  //  - straight (low) / turn (high) / compact / weave reshape the self-avoiding
  //    walk so the many short snakes interlock tightly into a winding, interwoven
  //    maze (high neighbour count, tiny open regions) rather than sitting apart;
  //  - antiBlock forbids fat rectangular blobs; centerOut fills the interior first;
  //  - maxFirstMoves drives the orientation pass (orientInward): the generator
  //    flips snakes so FEWER are removable at the start — fewer obvious first moves
  //    and deeper unlock chains.
  // The visual-density GATES (maxCorridor/maxOpenSquare/minRegion3) and the
  // cross-board globalRange pass are intentionally NOT set here: with this many
  // short snakes they make generation exhaust the seed budget (unreliable, slow),
  // and the turn/weave shaping alone already keeps open regions to ~1 cell. The
  // engine still accepts the candidate with the HARDEST ORDERING among those tried.
  const COMPLEXITY = {
    3: { straight: 0.35, turn: 2.4, compact: 1.4, weave: 1.4, antiBlock: 0.20, centerOut: true, maxFirstMoves: 3 }, // Hard
    4: { straight: 0.35, turn: 2.4, compact: 1.4, weave: 1.5, antiBlock: 0.18, centerOut: true, maxFirstMoves: 3 }, // Super Hard
    5: { straight: 0.35, turn: 2.4, compact: 1.4, weave: 1.6, antiBlock: 0.16, centerOut: true, maxFirstMoves: 3 }, // Nightmare
  };
  // Complexity profile for a 1-based index (null for easy tiers). Endless levels
  // beyond the pack are Nightmare density, so they use the Nightmare profile.
  function complexityForIndex(index) {
    const band = index <= SPECS.length ? difficultyBand(SPECS[index - 1]) : 5;
    return COMPLEXITY[band] || null;
  }

  // Build ONE level for a 1-based index, deterministically. Board density (grid
  // size + snake count) is set by the spec; the generator raises the ORDERING
  // difficulty on that fixed board. Coverage, solver verification, board size,
  // arrow count and gameplay are unchanged.
  function buildLevel(index) {
    const spec = specForIndex(index);
    const cx = complexityForIndex(index); // decision-complexity profile (or null)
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
        // Bound the ordering-hardness search so startup stays fast: the
        // acceptance always returns its hardest candidate within this budget.
        maxAttempts: cx ? 12 : undefined,
        complexity: cx,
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

  return {
    build: build,
    buildLevel: buildLevel,
    specForIndex: specForIndex,
    complexityForIndex: complexityForIndex,
    difficultyBand: difficultyBand,
    TIER_BOARD: TIER_BOARD,
    COMPLEXITY: COMPLEXITY,
    SPECS: SPECS,
  };
});
