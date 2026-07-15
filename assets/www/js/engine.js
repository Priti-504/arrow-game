/*
 * Arrows — Pure Game Engine (no DOM, no rendering).
 *
 * This is the "brain" described in the R&D doc: board model, move rules,
 * a deterministic SOLVER, a difficulty grader, and a generate-and-verify
 * level generator. It is intentionally framework-free so it can be unit
 * tested in Node and reused by the UI in the browser.
 *
 * MECHANIC ("sliding-snake-arrow clear"):
 *   - The board is a grid. Each ARROW is a snake: an ordered path of one or
 *     more contiguous cells (tail -> head) plus the head's exit direction.
 *   - Tapping an arrow is legal only if the straight ray from its HEAD to the
 *     board edge (in its facing direction) is clear of other arrows' cells.
 *     A legal tap removes the whole snake (it slides off the board).
 *   - An illegal tap (ray blocked) costs a life.
 *   - The level is solved when all arrows are removed. 3 lives.
 *
 * KEY THEOREM (why the solver is simple AND correct):
 *   Removing an arrow can only UNBLOCK other arrows, never block them.
 *   Therefore a board is solvable iff greedily removing any currently
 *   removable arrow (until none remain) clears the board. Proof in README.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArrowsEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Unit step (row, col) for each direction. */
  const DIRS = {
    up: { dr: -1, dc: 0 },
    down: { dr: 1, dc: 0 },
    left: { dr: 0, dc: -1 },
    right: { dr: 0, dc: 1 },
  };
  const DIR_NAMES = Object.keys(DIRS);

  // ---- Construction helpers -------------------------------------------------

  /**
   * Single-cell arrow (back-compat helper). Equivalent to a snake of length 1.
   */
  function createArrow(id, row, col, dir) {
    return createSnake(id, [{ r: row, c: col }], dir);
  }

  /**
   * Snake arrow: cells is the path tail -> head (each step must be to an
   * orthogonally adjacent, non-repeated cell). `dir` is the head's exit
   * direction. `row`/`col` mirror the HEAD cell for convenience.
   */
  function createSnake(id, cells, dir) {
    if (!DIRS[dir]) throw new Error('Invalid dir: ' + dir);
    if (!cells || cells.length === 0) throw new Error('Snake needs cells');
    const seen = new Set();
    for (let i = 0; i < cells.length; i++) {
      const k = cells[i].r + ',' + cells[i].c;
      if (seen.has(k)) throw new Error('Snake self-overlaps');
      seen.add(k);
      if (i > 0) {
        const dr = Math.abs(cells[i].r - cells[i - 1].r);
        const dc = Math.abs(cells[i].c - cells[i - 1].c);
        if (dr + dc !== 1) throw new Error('Snake cells not contiguous');
      }
    }
    const head = cells[cells.length - 1];
    return {
      id: id,
      cells: cells.map(function (p) { return { r: p.r, c: p.c }; }),
      dir: dir,
      row: head.r,
      col: head.c,
    };
  }

  /** A Board is an immutable-by-convention snapshot. */
  function createBoard(rows, cols, arrows) {
    return { rows: rows, cols: cols, arrows: arrows.map(cloneArrow) };
  }

  function cloneArrow(a) {
    return {
      id: a.id,
      cells: a.cells.map(function (p) { return { r: p.r, c: p.c }; }),
      dir: a.dir,
      row: a.row,
      col: a.col,
    };
  }

  /** Set of "r,c" keys occupied by every arrow except `exceptId`. */
  function occupancy(board, exceptId) {
    const set = new Set();
    for (const a of board.arrows) {
      if (a.id === exceptId) continue;
      for (const p of a.cells) set.add(p.r + ',' + p.c);
    }
    return set;
  }

  // ---- Core rules -----------------------------------------------------------

  /**
   * Does this arrow have a clear straight path to the board edge in its dir?
   * (i.e. is tapping it a legal move right now?)
   */
  function hasClearPath(board, arrow) {
    const occ = occupancy(board, arrow.id);
    const { dr, dc } = DIRS[arrow.dir];
    let r = arrow.row + dr;
    let c = arrow.col + dc;
    while (r >= 0 && r < board.rows && c >= 0 && c < board.cols) {
      if (occ.has(r + ',' + c)) return false;
      r += dr;
      c += dc;
    }
    return true;
  }

  /**
   * VISUAL validity: does a snake's head terminate into a cavity/pocket made
   * by its OWN body? Fire the straight ray from the head in its exit direction;
   * if it strikes one of the snake's own cells before leaving the board, the
   * head points into its own enclosure (INVALID). If the ray reaches the board
   * edge, the head terminates toward open space (VALID). Operates on a raw walk
   * (cells tail -> head); the exit dir is the direction of the last step.
   * Independent of other arrows — a snake's cavity is its own geometry.
   */
  function headTerminatesInCavity(walk, rows, cols) {
    if (!walk || walk.length < 2) return false; // single cell can't enclose
    const a = walk[walk.length - 2];
    const b = walk[walk.length - 1]; // head
    const dr = Math.sign(b.r - a.r);
    const dc = Math.sign(b.c - a.c);
    const own = new Set(walk.map(function (p) { return p.r + ',' + p.c; }));
    let r = b.r + dr;
    let c = b.c + dc;
    while (r >= 0 && r < rows && c >= 0 && c < cols) {
      if (own.has(r + ',' + c)) return true; // walled in by itself
      r += dr;
      c += dc;
    }
    return false; // ray escaped to the edge -> open space
  }

  /**
   * Head-cavity guard used at snake-walk VALIDATION time (before a candidate walk
   * is committed). A snake is INVALID when its head, sliding straight in its exit
   * direction, would run into one of the snake's OWN cells instead of reaching
   * open space. Purely geometric and self-contained: uses ONLY the candidate
   * snake's own cells (tail -> head). The exit direction is the last step, and the
   * ray only needs to be traced across the snake's own bounding box — beyond that
   * footprint there is no own body (open space), so no board size and no other
   * snakes are consulted. Returns true if the head terminates in its own cavity.
   */
  function isHeadInOwnCavity(cells) {
    if (!cells || cells.length < 2) return false; // a single cell encloses nothing
    const head = cells[cells.length - 1];
    const prev = cells[cells.length - 2];
    const dr = Math.sign(head.r - prev.r);
    const dc = Math.sign(head.c - prev.c);
    let minR = head.r, maxR = head.r, minC = head.c, maxC = head.c;
    const own = new Set();
    for (let i = 0; i < cells.length; i++) {
      const p = cells[i];
      own.add(p.r + ',' + p.c);
      if (p.r < minR) minR = p.r;
      if (p.r > maxR) maxR = p.r;
      if (p.c < minC) minC = p.c;
      if (p.c > maxC) maxC = p.c;
    }
    // Trace the head's straight exit ray, but only within the snake's own extent.
    let r = head.r + dr;
    let c = head.c + dc;
    while (r >= minR && r <= maxR && c >= minC && c <= maxC) {
      if (own.has(r + ',' + c)) return true; // ray strikes own body -> cavity
      r += dr;
      c += dc;
    }
    return false; // ray left the snake's own footprint -> open space
  }

  /** All arrows that can be legally tapped (removed) right now. */
  function removableArrows(board) {
    return board.arrows.filter((a) => hasClearPath(board, a));
  }

  /** Returns a NEW board with the given arrow removed. */
  function removeArrow(board, id) {
    return {
      rows: board.rows,
      cols: board.cols,
      arrows: board.arrows.filter((a) => a.id !== id),
    };
  }

  function isSolved(board) {
    return board.arrows.length === 0;
  }

  // ---- Solver (deterministic) ----------------------------------------------

  /**
   * Greedy solver. Returns the removal ORDER (array of arrow ids) if the board
   * is solvable, otherwise null. Deterministic: among removable arrows it always
   * picks the smallest id, so the same board always yields the same order.
   *
   * Correct by the theorem above: removability is monotonic under removal.
   */
  function solve(board) {
    let current = createBoard(board.rows, board.cols, board.arrows);
    const order = [];
    while (current.arrows.length > 0) {
      const removable = removableArrows(current);
      if (removable.length === 0) return null; // stuck -> unsolvable
      removable.sort((a, b) => a.id - b.id);
      const pick = removable[0];
      order.push(pick.id);
      current = removeArrow(current, pick.id);
    }
    return order;
  }

  function isSolvable(board) {
    return solve(board) !== null;
  }

  /**
   * Independent BRUTE-FORCE oracle used only by tests to validate `solve`.
   * Explores every removal order (memoized on the remaining id-set). Slow on
   * big boards; intended for small boards in unit tests.
   */
  function isSolvableBruteForce(board) {
    const memo = new Map();
    function key(b) {
      return b.arrows.map((a) => a.id).sort((x, y) => x - y).join(',');
    }
    function rec(b) {
      if (b.arrows.length === 0) return true;
      const k = key(b);
      if (memo.has(k)) return memo.get(k);
      memo.set(k, false); // guard against revisits
      let ok = false;
      for (const a of removableArrows(b)) {
        if (rec(removeArrow(b, a.id))) {
          ok = true;
          break;
        }
      }
      memo.set(k, ok);
      return ok;
    }
    return rec(createBoard(board.rows, board.cols, board.arrows));
  }

  /** Validate that an explicit removal order is legal end-to-end. */
  function isValidOrder(board, order) {
    let current = createBoard(board.rows, board.cols, board.arrows);
    for (const id of order) {
      const arrow = current.arrows.find((a) => a.id === id);
      if (!arrow) return false;
      if (!hasClearPath(current, arrow)) return false;
      current = removeArrow(current, id);
    }
    return current.arrows.length === 0;
  }

  // ---- Difficulty grading ---------------------------------------------------

  /**
   * Grade difficulty 1..5 from the solved board. Fewer "choices" available at
   * each step (tighter ordering) + more arrows = harder.
   */
  function grade(board) {
    if (!isSolvable(board)) return null;
    let current = createBoard(board.rows, board.cols, board.arrows);
    const choicesPerStep = [];
    while (current.arrows.length > 0) {
      const removable = removableArrows(current);
      choicesPerStep.push(removable.length);
      removable.sort((a, b) => a.id - b.id);
      current = removeArrow(current, removable[0].id);
    }
    const avgChoices =
      choicesPerStep.reduce((s, n) => s + n, 0) / choicesPerStep.length;
    const n = board.arrows.length;
    // tightness in [0,1]: 1 means usually only one legal move (hard)
    const tightness = 1 / avgChoices;
    let score = Math.round(1 + tightness * 2.5 + Math.min(n / 8, 1) * 1.5);
    return Math.max(1, Math.min(5, score));
  }

  // ---- Production difficulty evaluator (1..10) ------------------------------

  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

  // Affine map from the raw weighted signal (~1.3..6.9) to the 1..10 score.
  // Empirically calibrated (see tests/difficulty.test.js) so a loose all-open
  // board lands ~1-2 and a tight, bait-heavy, deep-dependency board lands ~9-10.
  const SCORE_SCALE = 1.55;
  const SCORE_OFFSET = -1.0;

  // Human-readable feel band for a 1..10 score (used by the level table / report).
  function scoreBand(score) {
    if (score <= 2) return 'tutorial';
    if (score <= 4) return 'easy';
    if (score <= 6) return 'medium';
    if (score <= 8) return 'hard';
    return 'expert';
  }

  /**
   * PRODUCTION DIFFICULTY EVALUATOR — score 1..10 (Phase 1).
   *
   * grade() above returns a coarse 1..5 tier kept for the legacy `difficulty`
   * field. evaluateDifficulty is the richer model the generator TARGETS (see
   * generateLevel opts.targetDifficulty). It is PURE and DETERMINISTIC — same
   * board => same metrics/score, no RNG — so seeded generation stays reproducible.
   *
   * It measures how hard the ORDERING is (not the board size) from three cheap
   * passes:
   *   • greedy peel (canonical smallest-id solution) -> per-step branching factor
   *   • wave  peel  (remove EVERY removable arrow each round) -> dependency-DAG
   *                  depth (longest serial chain) and width (max parallelism)
   *   • static ray scan of the start board -> "misleading" bait arrows that look
   *                  tappable but are blocked. This game only punishes tapping a
   *                  BLOCKED arrow (a lost life), so bait = the real mistake source.
   *
   * METRICS (all deterministic):
   *   arrowCount          n — total arrows/snakes.
   *   avgBranching        mean # of legal moves per greedy step (lower = harder).
   *   minBranching        tightest step (min legal moves; 1 = forced).
   *   forcedChainLength   longest run of consecutive FORCED steps (exactly 1 move).
   *   bottleneckArrows    # of steps that had exactly one legal move.
   *   dependencyDepth     # of wave rounds — longest "remove X before Y" chain.
   *   dependencyWidth     max arrows freed in one wave — graph width / parallelism.
   *   misleadingArrows    blocked start arrows whose ray hits its first blocker
   *                       within 2 cells (look removable at a glance => mis-tap bait).
   *   firstMoveAmbiguity  # of removable arrows at the start (openings to weigh).
   *   expectedMistakes    misleadingArrows amplified by depth (bait persists across
   *                       more decisions in a deeper puzzle).
   *
   * SCORE = weighted sum of NORMALISED metrics, mapped to 1..10. Each weight and
   * its rationale is documented inline.
   */
  function evaluateDifficulty(board) {
    const n = board.arrows.length;
    if (n === 0) {
      return { score: 1, band: 'tutorial', metrics: { arrowCount: 0, solvable: true } };
    }

    // --- Pass 1: greedy peel (canonical solution) -> branching per step ---
    let cur = createBoard(board.rows, board.cols, board.arrows);
    const branching = [];
    let solvable = true;
    while (cur.arrows.length > 0) {
      const rem = removableArrows(cur);
      if (rem.length === 0) { solvable = false; break; }
      branching.push(rem.length);
      rem.sort((a, b) => a.id - b.id);
      cur = removeArrow(cur, rem[0].id);
    }
    if (!solvable || branching.length === 0) {
      // Never produced by the generator (it verifies solvability first), but stay safe.
      return { score: 1, band: 'tutorial', metrics: { arrowCount: n, solvable: false } };
    }
    const steps = branching.length;
    const avgBranching = branching.reduce((s, x) => s + x, 0) / steps;
    let minBranching = Infinity, forcedChainLength = 0, run = 0, bottleneckArrows = 0;
    for (const b of branching) {
      if (b < minBranching) minBranching = b;
      if (b === 1) { run++; bottleneckArrows++; if (run > forcedChainLength) forcedChainLength = run; }
      else run = 0;
    }

    // --- Pass 2: wave peel -> dependency depth (serial) & width (parallel) ---
    let w = createBoard(board.rows, board.cols, board.arrows);
    let dependencyDepth = 0, dependencyWidth = 0;
    while (w.arrows.length > 0) {
      const rem = removableArrows(w);
      if (rem.length === 0) break;
      dependencyDepth++;
      if (rem.length > dependencyWidth) dependencyWidth = rem.length;
      const ids = new Set(rem.map((a) => a.id));
      w = { rows: w.rows, cols: w.cols, arrows: w.arrows.filter((a) => !ids.has(a.id)) };
    }

    // --- Pass 3: static ray scan -> misleading (bait) arrows & opening set ---
    const firstMoveAmbiguity = removableArrows(board).length;
    let misleadingArrows = 0;
    for (const a of board.arrows) {
      const occ = occupancy(board, a.id);
      const { dr, dc } = DIRS[a.dir];
      let r = a.row + dr, c = a.col + dc, dist = 0, firstBlockerAt = -1;
      while (r >= 0 && r < board.rows && c >= 0 && c < board.cols) {
        dist++;
        if (occ.has(r + ',' + c)) { firstBlockerAt = dist; break; }
        r += dr; c += dc;
      }
      // Bait: blocked, but the first obstacle is close (<=2 cells) so at a glance
      // the arrow looks like it has a clear run to the edge -> likely mis-tap.
      if (firstBlockerAt >= 1 && firstBlockerAt <= 2) misleadingArrows++;
    }
    const expectedMistakes = Math.round(misleadingArrows * (1 + dependencyDepth / n));

    // --- Normalise metrics to ~[0,1] ---
    // ABSOLUTE caps (not /n): board size sets the ceiling (headroom for deep
    // chains and bait) while ordering tightness is the lever. A big LOOSE board
    // (shallow depth, wide parallel moves) still scores mid; only a tightly
    // ordered board reaches the top. tightnessN and ambiguity are already size-
    // independent. This makes the 1..10 score smooth and controllable.
    const tightnessN   = clamp01((2 - avgBranching) / 1.6);        // avg~1 => 1 (hard), >=2.6 => 0
    const forcedN      = clamp01(forcedChainLength / 6);           // long forced runs
    const bottleneckN  = clamp01(bottleneckArrows / 8);            // many single-choice steps
    const depthN       = clamp01(dependencyDepth / 8);             // deep serial dependency
    const misleadN     = clamp01(misleadingArrows / 8);            // bait arrows
    const ambiguityN   = clamp01(firstMoveAmbiguity / 6);          // openings to weigh
    const widthN       = clamp01((dependencyWidth - 1) / 8);       // wide parallelism => easier

    // --- Weighted difficulty (documented weights) ---
    const raw =
        2.0 * tightnessN     // few legal moves per step => tight ordering (strongest signal)
      + 1.6 * forcedN        // long forced chains are hard to read ahead
      + 1.2 * bottleneckN    // frequent single-choice bottlenecks
      + 1.8 * depthN         // deep serial dependency (unlock A => B => C ...)
      + 1.4 * misleadN       // bait arrows => wasted lives
      + 0.7 * ambiguityN     // many openings => harder to pick the right first move
      - 0.9 * widthN;        // wide parallelism => many safe moves => easier

    const score = Math.max(1, Math.min(10, Math.round(raw * SCORE_SCALE + SCORE_OFFSET)));

    return {
      score: score,
      band: scoreBand(score),
      metrics: {
        arrowCount: n,
        avgBranching: Math.round(avgBranching * 100) / 100,
        minBranching: minBranching,
        forcedChainLength: forcedChainLength,
        bottleneckArrows: bottleneckArrows,
        dependencyDepth: dependencyDepth,
        dependencyWidth: dependencyWidth,
        misleadingArrows: misleadingArrows,
        firstMoveAmbiguity: firstMoveAmbiguity,
        expectedMistakes: expectedMistakes,
        raw: Math.round(raw * 1000) / 1000,
        solvable: true,
      },
    };
  }

  // ---- Seeded RNG (Mulberry32) ---------------------------------------------

  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- Complexity heuristics (optional; scales puzzle intricacy by difficulty)
  // A "complexity profile" (opts.complexity) reweights which free cell the walk
  // steps to next, so higher difficulties naturally produce more intricate shapes
  // — longer continuous snakes and corridors (straight), multi-turn intertwined
  // paths (turn), emergent nested rectangles (ring) and dense/compact packing
  // (compact). It never changes the board size, snake lengths, coverage, solver or
  // rules. When absent (easier levels, pack <=Medium, challenges) the walk uses
  // its original momentum, so those levels are byte-identical to before.
  function chooseComplexStep(options, lastDir, w, rng, ctx) {
    const rows = ctx.rows, cols = ctx.cols, taken = ctx.taken, last = ctx.last;
    const weights = new Array(options.length);
    let total = 0;
    for (let i = 0; i < options.length; i++) {
      const o = options[i];
      let wt = 1;
      if (lastDir) {
        // Only "continue straight" or "turn 90°" are possible (reverse is taken).
        if (o.d === lastDir) wt += w.straight || 0; // long runs / corridors
        else wt += w.turn || 0;                      // multi-turn / intertwined
      }
      if (w.ring) {
        // Prefer staying on the same edge-distance "ring" -> emergent nested
        // rectangles (no template; just a mild bias).
        const eo = Math.min(o.r, o.c, rows - 1 - o.r, cols - 1 - o.c);
        const el = Math.min(last.r, last.c, rows - 1 - last.r, cols - 1 - last.c);
        if (eo === el) wt += w.ring;
      }
      if (w.compact) {
        // Hug already-filled cells (walls optionally count) -> dense packing,
        // compact regions, fewer isolated single cells, more interlocking.
        let nb = 0;
        for (let k = 0; k < DIR_NAMES.length; k++) {
          const d = DIR_NAMES[k];
          const rr = o.r + DIRS[d].dr, cc = o.c + DIRS[d].dc;
          if (rr === last.r && cc === last.c) continue;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) {
            if (w.hugWalls) nb += 1;
            continue;
          }
          if (taken.has(rr + ',' + cc)) nb += 1;
        }
        wt += w.compact * nb;
      }
      if (w.weave && ctx.owner) {
        // WEAVE: prefer cells touching MANY DISTINCT already-placed snakes, so the
        // walk threads along the borders of several neighbours at once (nested
        // corridors) instead of filling a pocket into one fat rectangular blob.
        // Counts distinct owner ids among the 4 neighbours (current walk cells are
        // unowned, so they don't count) -> more neighbouring snakes per snake.
        const seen = ctx._seen || (ctx._seen = new Set());
        seen.clear();
        for (let k = 0; k < DIR_NAMES.length; k++) {
          const d = DIR_NAMES[k];
          const rr = o.r + DIRS[d].dr, cc = o.c + DIRS[d].dc;
          const ow = ctx.owner.get(rr + ',' + cc);
          if (ow != null) seen.add(ow);
        }
        wt += w.weave * seen.size;
      }
      if (w.antiBlock && ctx.walkSet) {
        // ANTI-BLOCK: strongly penalise a step that would complete a 2x2 square out
        // of the CURRENT snake's own cells. That keeps snakes thin and corridor-like
        // instead of fattening into solid rectangular blobs (breaks large open
        // rectangles). Checks the four 2x2 squares containing the candidate cell;
        // if any has its other three cells already in this walk, the step is damped.
        const ws = ctx.walkSet;
        const has = function (rr, cc) { return ws.has(rr + ',' + cc); };
        const q = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
        let forms = false;
        for (let k = 0; k < 4; k++) {
          const dr = q[k][0], dc = q[k][1];
          if (has(o.r + dr, o.c) && has(o.r, o.c + dc) && has(o.r + dr, o.c + dc)) { forms = true; break; }
        }
        if (forms) wt *= w.antiBlock; // antiBlock in (0,1): damping factor
      }
      if (wt < 0.01) wt = 0.01;
      weights[i] = wt;
      total += wt;
    }
    let x = rng() * total;
    for (let i = 0; i < options.length; i++) {
      x -= weights[i];
      if (x <= 0) return options[i];
    }
    return options[options.length - 1];
  }

  // Decision-complexity metric: the AVERAGE number of legally-removable arrows at
  // each step of a deterministic greedy solve (same peel `grade` uses). Fewer
  // choices per step => each removal unlocks few others => longer dependency
  // chains, nested unlock sequences and tighter ordering. Returns Infinity if the
  // greedy peel stalls (defensive; solvable boards never do).
  function avgSolveChoices(board) {
    let current = createBoard(board.rows, board.cols, board.arrows);
    let sum = 0, steps = 0;
    while (current.arrows.length > 0) {
      const removable = removableArrows(current);
      if (removable.length === 0) return Infinity;
      sum += removable.length;
      steps += 1;
      removable.sort(function (a, b) { return a.id - b.id; });
      current = removeArrow(current, removable[0].id);
    }
    return steps ? sum / steps : 0;
  }

  // Number of weakly-connected components of the START dependency graph: A blocks
  // B when A's cells lie on B's straight head->edge ray. One component means every
  // snake is part of a single interlocked puzzle; more components means the board
  // splits into visually independent sub-puzzles a player can solve separately.
  // Union-find over blocker edges; O(snakes * ray length).
  function depClusterCount(board) {
    const parent = {};
    for (const a of board.arrows) parent[a.id] = a.id;
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    const owner = new Map();
    for (const a of board.arrows) for (const p of a.cells) owner.set(p.r + ',' + p.c, a.id);
    for (const b of board.arrows) {
      const d = DIRS[b.dir];
      let r = b.row + d.dr, c = b.col + d.dc;
      while (r >= 0 && r < board.rows && c >= 0 && c < board.cols) {
        const o = owner.get(r + ',' + c);
        if (o != null && o !== b.id) parent[find(o)] = find(b.id);
        r += d.dr; c += d.dc;
      }
    }
    const roots = new Set();
    for (const a of board.arrows) roots.add(find(a.id));
    return roots.size;
  }

  // Board QUADRANT (2x2) of a snake, by its head cell.
  function quadrantOf(board, a) {
    return (a.row < board.rows / 2 ? 0 : 1) * 2 + (a.col < board.cols / 2 ? 0 : 1);
  }

  // Quadrant INDEPENDENCE in [0,1]: for each of the four board quadrants, the
  // fraction of that quadrant's snakes that can be peeled using ONLY intra-quadrant
  // removals (all other snakes frozen). Reports the WORST quadrant. HIGH means some
  // quadrant is a self-contained local puzzle that a player can clear without ever
  // touching the rest of the board; LOW means every region needs removals from
  // other regions (forced cross-board play). Used to reject locally-solvable boards.
  function quadrantIndependence(board) {
    const qOf = new Map();
    const sizes = [0, 0, 0, 0];
    for (const a of board.arrows) { const q = quadrantOf(board, a); qOf.set(a.id, q); sizes[q]++; }
    let worst = 0;
    for (let Q = 0; Q < 4; Q++) {
      if (!sizes[Q]) continue;
      let cur = createBoard(board.rows, board.cols, board.arrows);
      let removed = 0, progress = true;
      while (progress) {
        progress = false;
        const rem = removableArrows(cur);
        for (const a of rem) {
          if (qOf.get(a.id) !== Q) continue;
          cur = removeArrow(cur, a.id); removed++; progress = true;
        }
      }
      const f = removed / sizes[Q];
      if (f > worst) worst = f;
    }
    return worst;
  }

  // Newman modularity of the undirected dependency graph under a fixed 3x3 spatial
  // partition (each snake assigned to a board-third by its head cell). LOW Q means
  // dependency edges cross board regions (global dependency) rather than staying
  // within a region (local "mini-puzzles"); high Q means strong community
  // separation. Used to SELECT the most globally-coupled candidate board. Cheap:
  // O(snakes * ray length). Returns 0 when there are no edges.
  function depModularity(board) {
    const owner = new Map();
    for (const a of board.arrows) for (const p of a.cells) owner.set(p.r + ',' + p.c, a.id);
    const rr3 = board.rows / 3, cc3 = board.cols / 3;
    const commOf = new Map(), deg = new Map();
    for (const a of board.arrows) {
      const reg = Math.min(2, Math.floor(a.row / rr3)) * 3 + Math.min(2, Math.floor(a.col / cc3));
      commOf.set(a.id, reg); deg.set(a.id, 0);
    }
    const seen = new Set();
    const edges = [];
    for (const b of board.arrows) {
      const d = DIRS[b.dir];
      let r = b.row + d.dr, c = b.col + d.dc;
      const local = new Set();
      while (r >= 0 && r < board.rows && c >= 0 && c < board.cols) {
        const o = owner.get(r + ',' + c);
        if (o != null && o !== b.id && !local.has(o)) {
          local.add(o);
          const key = o < b.id ? o + '-' + b.id : b.id + '-' + o;
          if (!seen.has(key)) { seen.add(key); edges.push([o, b.id]); }
        }
        r += d.dr; c += d.dc;
      }
    }
    const m = edges.length || 1;
    for (const e of edges) { deg.set(e[0], deg.get(e[0]) + 1); deg.set(e[1], deg.get(e[1]) + 1); }
    const Lc = {}, Kc = {};
    for (const [id, dg] of deg) { const c = commOf.get(id); Kc[c] = (Kc[c] || 0) + dg; }
    for (const e of edges) { const ca = commOf.get(e[0]), cb = commOf.get(e[1]); if (ca === cb) Lc[ca] = (Lc[ca] || 0) + 1; }
    let Q = 0;
    for (const c in Kc) { const l = Lc[c] || 0; Q += l / m - Math.pow((Kc[c] || 0) / (2 * m), 2); }
    return Q;
  }

  // Visual SYMMETRY score in [~0,1]: the strongest Pearson correlation of the
  // board's WALL pattern (the segments between adjacent cells that belong to
  // different snakes — i.e. the actual maze lines) with its horizontal, vertical
  // and 180-rotated reflections. ~1 => the maze lines read as a mirror/rotational
  // pattern (easy to parse); ~0 => asymmetric (the player must scan the whole
  // board). Wall-based (not boundary-degree) so it measures true reflective
  // symmetry, not mere uniformity. Relabel-invariant, O(cells).
  function boardSymmetry(board) {
    const R = board.rows, C = board.cols;
    const og = [];
    for (let r = 0; r < R; r++) og.push(new Array(C).fill(-1));
    for (const a of board.arrows) for (const p of a.cells) og[p.r][p.c] = a.id;
    // Vertical walls V[r][c] (c in 0..C-2) and horizontal walls H[r][c] (r in 0..R-2).
    const V = [], H = [];
    for (let r = 0; r < R; r++) { V.push([]); for (let c = 0; c < C - 1; c++) V[r].push(og[r][c] !== og[r][c + 1] ? 1 : 0); }
    for (let r = 0; r < R - 1; r++) { H.push([]); for (let c = 0; c < C; c++) H[r].push(og[r][c] !== og[r + 1][c] ? 1 : 0); }
    // Pearson of the concatenated wall vector vs a transform (given index maps).
    function corr(vMap, hMap) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
      for (let r = 0; r < R; r++) for (let c = 0; c < C - 1; c++) {
        const a = V[r][c], m = vMap(r, c), b = V[m[0]][m[1]];
        sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
      }
      for (let r = 0; r < R - 1; r++) for (let c = 0; c < C; c++) {
        const a = H[r][c], m = hMap(r, c), b = H[m[0]][m[1]];
        sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
      }
      const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
      if (va <= 0 || vb <= 0) return 1;
      return cov / Math.sqrt(va * vb);
    }
    const Hf = corr(function (r, c) { return [r, C - 2 - c]; }, function (r, c) { return [r, C - 1 - c]; });
    const Vf = corr(function (r, c) { return [R - 1 - r, c]; }, function (r, c) { return [R - 2 - r, c]; });
    const Rf = corr(function (r, c) { return [R - 1 - r, C - 2 - c]; }, function (r, c) { return [R - 2 - r, C - 1 - c]; });
    return Math.max(Hf, Vf, Rf);
  }

  // Average, over snakes, of each snake's LONGEST straight run (in cells). High =>
  // long parallel walls / 1-cell corridors (the dense Play-Store maze look); ~1.5
  // => constant zig-zag (chaotic, sparse-looking). Used to reject sparse boards.
  function snakeStraightness(board) {
    let sum = 0;
    for (const a of board.arrows) {
      const c = a.cells; let best = 1, cur = 1;
      for (let i = 2; i < c.length; i++) {
        if (c[i - 1].r - c[i - 2].r === c[i].r - c[i - 1].r &&
            c[i - 1].c - c[i - 2].c === c[i].c - c[i - 1].c) { cur++; if (cur > best) best = cur; }
        else cur = 1;
      }
      sum += best;
    }
    return board.arrows.length ? sum / board.arrows.length : 0;
  }

  // VISUAL-COMPLEXITY metrics (all cheap, O(cells)) — one score, computed from the
  // things the eye reads as "a dense maze" rather than "snakes on a board":
  //   turnRatio     = fraction of cells that are direction changes (bends) — local turns.
  //   interruptRatio= fraction of cells that break a straight line (bend/head/tail).
  //   wallDensity   = fraction of adjacent cell-pairs separated by a wall.
  //   weaveDensity  = fraction of cells touching >=3 DISTINCT other snakes (a snake
  //                   wrapping AROUND others, not running beside one).
  //   pocketDensity = fraction of cells walled on >=3 sides (small enclosed pockets).
  //   minRegion3    = the FEWEST interruptions in any 3x3 window (0 => a smooth,
  //                   visually empty 3x3 patch exists). Maximising this kills empty areas.
  //   corridor      = longest straight run (a long line that dominates the board).
  //   openSquare    = side of the largest all-straight square (a recognisable channel/rect).
  //   complexity    = the single weighted score to MAXIMISE.
  function visualMetrics(board) {
    const R = board.rows, C = board.cols, N = R * C;
    const og = [];
    for (let r = 0; r < R; r++) og.push(new Array(C).fill(-1));
    for (const a of board.arrows) for (const p of a.cells) og[p.r][p.c] = a.id;
    // through vs interrupt (bend/head/tail) cells; corridor; bends
    let corridor = 0, bends = 0;
    const open = [], intr = [];
    for (let r = 0; r < R; r++) { open.push(new Array(C).fill(0)); intr.push(new Array(C).fill(1)); }
    for (const a of board.arrows) {
      const c = a.cells; let best = 1, cur = 1;
      for (let i = 1; i < c.length; i++) {
        if (i >= 2 && c[i - 1].r - c[i - 2].r === c[i].r - c[i - 1].r &&
            c[i - 1].c - c[i - 2].c === c[i].c - c[i - 1].c) { cur++; if (cur > best) best = cur; }
        else if (i >= 2) cur = 1;
        if (i < c.length - 1) {
          const through = c[i].r - c[i - 1].r === c[i + 1].r - c[i].r && c[i].c - c[i - 1].c === c[i + 1].c - c[i].c;
          if (through) { open[c[i].r][c[i].c] = 1; intr[c[i].r][c[i].c] = 0; } // straight-through => not an interruption
          else bends++;
        }
      }
      if (best > corridor) corridor = best;
    }
    // largest all-through square (DP)
    let openSquare = 0;
    const dp = [];
    for (let r = 0; r < R; r++) { dp.push(new Array(C).fill(0)); for (let c = 0; c < C; c++) { if (open[r][c]) { dp[r][c] = (r && c) ? Math.min(dp[r - 1][c], dp[r][c - 1], dp[r - 1][c - 1]) + 1 : 1; if (dp[r][c] > openSquare) openSquare = dp[r][c]; } } }
    // per-cell wall count + weave (>=3 distinct neighbour snakes) + pockets (>=3 walls)
    const D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let weavePts = 0, pockets = 0, cross = 0, pairs = 0;
    const nb = new Map(); for (const a of board.arrows) nb.set(a.id, new Set());
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const id = og[r][c]; let walls = 0; const seen = {};
      for (let k = 0; k < 4; k++) {
        const rr = r + D[k][0], cc = c + D[k][1];
        if (rr < 0 || rr >= R || cc < 0 || cc >= C) { walls++; continue; }
        if (og[rr][cc] !== id) { walls++; if (!seen[og[rr][cc]]) { seen[og[rr][cc]] = 1; nb.get(id).add(og[rr][cc]); } }
      }
      let distinct = 0; for (const _ in seen) distinct++;
      if (distinct >= 3) weavePts++;
      if (walls >= 3) pockets++;
    }
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { if (c < C - 1) { pairs++; if (og[r][c] !== og[r][c + 1]) cross++; } if (r < R - 1) { pairs++; if (og[r][c] !== og[r + 1][c]) cross++; } }
    let ls = 0; for (const s of nb.values()) ls += s.size;
    const local = board.arrows.length ? ls / board.arrows.length : 0;
    // integral image of `intr` -> min interruptions in any 3x3 window (0 = empty patch)
    const II = []; for (let r = 0; r <= R; r++) II.push(new Array(C + 1).fill(0));
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) II[r + 1][c + 1] = intr[r][c] + II[r][c + 1] + II[r + 1][c] - II[r][c];
    let minRegion3 = 9;
    if (R >= 3 && C >= 3) { for (let r = 0; r + 3 <= R; r++) for (let c = 0; c + 3 <= C; c++) { const s = II[r + 3][c + 3] - II[r][c + 3] - II[r + 3][c] + II[r][c]; if (s < minRegion3) minRegion3 = s; } }
    else minRegion3 = 0;
    const turnRatio = bends / N, interruptRatio = II[R][C] / N, wallDensity = pairs ? cross / pairs : 0;
    const weaveDensity = weavePts / N, pocketDensity = pockets / N;
    // Single score to MAXIMISE. Reward turns/weave/pockets/wall interruptions and a
    // high MIN region-interruption (no empty patch); penalise long corridors and
    // large open squares (recognisable channels/rectangles).
    const complexity =
      1.2 * turnRatio + 1.0 * interruptRatio + 0.8 * wallDensity +
      2.0 * weaveDensity + 1.0 * pocketDensity + 0.30 * minRegion3 -
      0.25 * (corridor / Math.max(R, C)) - 0.8 * Math.max(0, openSquare - 2);
    return {
      corridor: corridor, openSquare: openSquare, local: local,
      turnRatio: turnRatio, interruptRatio: interruptRatio, wallDensity: wallDensity,
      weaveDensity: weaveDensity, pocketDensity: pocketDensity, minRegion3: minRegion3,
      complexity: complexity,
    };
  }

  // Direction name for the last step of a walk (tail -> head).
  function walkDir(cells) {
    const b = cells[cells.length - 1];
    const a = cells[cells.length - 2];
    return b.r < a.r ? 'up' : b.r > a.r ? 'down' : b.c < a.c ? 'left' : 'right';
  }

  // Decision-complexity ORIENTATION pass (harder difficulties). Reduces the number
  // of INITIALLY-removable arrows by flipping snakes end-for-end so their head
  // points into the board (blocked) instead of straight off an edge.
  //
  // Why this is safe and cheap: a flip reverses which cell is the head (and the
  // exit direction), but the snake occupies the exact same CELLS. Occupancy is
  // therefore unchanged, so a flip can only change THAT snake's own removability —
  // never any other snake's. Board dimensions, snake shapes/lengths, coverage, the
  // solver and the rules are all untouched. We greedily flip currently-removable
  // snakes to a blocked, cavity-free orientation, keeping the flip only if the
  // board remains solvable, until at most `maxFirstMoves` remain removable. Each
  // considered flip costs one solvability check (a solve); there are only a handful
  // of removable snakes, so this is far cheaper than resampling whole boards.
  function orientInward(rows, cols, snakes, cx) {
    const targetMax = cx && cx.maxFirstMoves ? cx.maxFirstMoves : 0;
    let arrows = snakes.map(cloneArrow);
    let board = { rows: rows, cols: cols, arrows: arrows };
    // Snapshot of the snakes removable up front. Flipping one never changes the
    // removability of the others (occupancy is unchanged), so a single pass over
    // this set suffices — each successful flip drops the removable count by one.
    const initiallyRemovable = removableArrows(board);
    let removableLeft = initiallyRemovable.length;
    for (let i = 0; i < initiallyRemovable.length && removableLeft > targetMax; i++) {
      const cur = initiallyRemovable[i];
      const idx = arrows.findIndex(function (x) { return x.id === cur.id; });
      const arr = arrows[idx];
      if (arr.cells.length < 2) continue; // single cell: flip changes nothing useful
      const rev = arr.cells.slice().reverse();
      if (isHeadInOwnCavity(rev)) continue; // flipped head would sit in its own pocket
      const flipped = createSnake(arr.id, rev, walkDir(rev));
      const trial = arrows.slice();
      trial[idx] = flipped;
      const tb = { rows: rows, cols: cols, arrows: trial };
      if (hasClearPath(tb, flipped)) continue; // still removable after flip -> no gain
      if (!isSolvable(tb)) continue;           // flip must not make the board unsolvable
      arrows = trial;
      board = tb;
      removableLeft -= 1; // this snake is no longer removable; others unaffected
    }
    return arrows;
  }

  // GLOBAL-DEPENDENCY orientation pass (harder difficulties). After orientInward
  // has made most snakes blocked, this re-points heads so a snake's straight
  // head->edge ray crosses as many DISTANT snakes as possible — turning short,
  // local "blocked by the next-door snake" dependencies into long, cross-board
  // ones. Because a snake's removability requires its WHOLE ray to the edge to be
  // clear, it depends on every snake along that ray; a long ray therefore makes it
  // wait on snakes far across the board, so a move on one side frequently unlocks
  // snakes on the other side (global, not local, unlocks).
  //
  // Same safety as orientInward: a flip only reverses which end is the head (and
  // its exit dir); CELLS never move, so occupancy — and thus every OTHER snake's
  // ray — is unchanged, and each applied flip is verified to keep the board
  // solvable. Scoring uses a fixed cell->owner map (valid throughout, since cells
  // are constant), so it is cheap; only applied flips pay a solvability check.
  function orientForRange(rows, cols, snakes, cx) {
    // Extra weight for a ray that reaches into a DIFFERENT board quadrant than the
    // head — steers dependencies across the board (forces cross-region unlocks and
    // makes long snakes block snakes far away). 1 = no cross-region bias.
    const crossW = cx && cx.crossRegion ? cx.crossRegion : 1;
    let arrows = snakes.map(cloneArrow);
    const owner = new Map();
    for (const a of arrows) for (const p of a.cells) owner.set(p.r + ',' + p.c, a.id);
    // Sum of distances of the DISTINCT other snakes crossed by the full head->edge
    // ray, each weighted UP when it lies in a different quadrant than the head.
    // More crossings + farther crossings + cross-region crossings => more, longer-
    // range, cross-board dependencies. A removable orientation (nothing on the ray)
    // scores 0, so blocked, far-reaching orientations are strongly preferred.
    function rayScore(id, hr, hc, dir) {
      const hq = (hr < rows / 2 ? 0 : 1) * 2 + (hc < cols / 2 ? 0 : 1);
      const d = DIRS[dir];
      let r = hr + d.dr, c = hc + d.dc, dist = 1, score = 0;
      const seen = new Set();
      while (r >= 0 && r < rows && c >= 0 && c < cols) {
        const o = owner.get(r + ',' + c);
        if (o != null && o !== id && !seen.has(o)) {
          seen.add(o);
          const cq = (r < rows / 2 ? 0 : 1) * 2 + (c < cols / 2 ? 0 : 1);
          score += dist * (cq !== hq ? crossW : 1);
        }
        r += d.dr; c += d.dc; dist += 1;
      }
      return score;
    }
    let board = { rows: rows, cols: cols, arrows: arrows };
    for (let i = 0; i < arrows.length; i++) {
      const arr = arrows[i];
      if (arr.cells.length < 2) continue;
      const sCur = rayScore(arr.id, arr.row, arr.col, arr.dir);
      const rev = arr.cells.slice().reverse();
      if (isHeadInOwnCavity(rev)) continue;
      const bdir = walkDir(rev);
      const bhead = rev[rev.length - 1];
      const sFlip = rayScore(arr.id, bhead.r, bhead.c, bdir);
      if (sFlip <= sCur) continue; // current orientation already reaches as far
      const flipped = createSnake(arr.id, rev, bdir);
      const trial = arrows.slice();
      trial[i] = flipped;
      const tb = { rows: rows, cols: cols, arrows: trial };
      if (!isSolvable(tb)) continue; // flip must not break solvability
      arrows = trial;
      board = tb;
    }
    return arrows;
  }

  // ---- Level generator (generate-and-verify) -------------------------------

  /**
   * Generate a solvable, non-trivial SNAKE level (generate-and-verify).
   *
   * Strategy: partition the whole grid into self-avoiding random walks
   * ("snakes"). Each snake's head is the walk's last cell and its direction is
   * the direction of the last step, so every arrow visually "flows" along its
   * own body — exactly the maze-of-lines look. Then VERIFY with the
   * deterministic solver; reject unsolvable or trivial candidates.
   * Seeded => reproducible.
   *
   * opts: { id, rows, cols, seed, minLen=2, maxLen=5,
   *         minDifficulty?, maxDifficulty?, maxAttempts=400,
   *         complexity? }  // optional weight profile (see chooseComplexStep)
   */
  function generateLevel(opts) {
    const rows = opts.rows;
    const cols = opts.cols;
    const minLen = Math.max(1, opts.minLen || 2);
    const maxLen = Math.max(minLen, opts.maxLen || 5);
    const rng = makeRng(opts.seed >>> 0);
    const maxAttempts = opts.maxAttempts || 400;
    // Optional complexity profile (harder difficulties). When absent the walk
    // uses its original momentum, so easier levels are byte-identical to before.
    // It only reweights the walk — full grid coverage, sizes, solver and rules
    // are unchanged.
    const cx = opts.complexity || null;

    function shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = list[i];
        list[i] = list[j];
        list[j] = tmp;
      }
      return list;
    }

    // Least-fragmented candidate seen (connectivity SELECTION; cx only).
    let best = null;
    // Closest-to-target candidate seen (difficulty targeting; Phase 2).
    let targetBest = null;
    const target = opts.targetDifficulty || null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const taken = new Set();
      const starts = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) starts.push({ r: r, c: c });
      if (cx && cx.centerOut) {
        // CENTER-OUT growth (harder difficulties): begin snakes near the middle
        // and work outward, so the dense, interlocked region forms in the centre
        // and the edges fill last. A small rng jitter keeps per-attempt variety
        // WITHOUT adding randomness overall (this is less random than a full
        // shuffle — it only biases the visiting order).
        const cr = (rows - 1) / 2, cc2 = (cols - 1) / 2;
        for (const s of starts) {
          s._k = Math.abs(s.r - cr) + Math.abs(s.c - cc2) + rng() * 1.5;
        }
        starts.sort(function (a, b) { return a._k - b._k; });
      } else {
        shuffle(starts);
      }

      const arrows = []; // raw walks; converted to snakes after merging
      // Cell -> committed-snake index, used only by the `weave` bias so the walk
      // can prefer threading past many DISTINCT existing snakes. Approximate (not
      // updated by the later stray-cell merge), which is fine for a soft bias.
      const owner = new Map();
      let ownerId = 0;

      for (const start of starts) {
        if (taken.has(start.r + ',' + start.c)) continue;
        // Self-avoiding random walk from `start` over free cells, with
        // MOMENTUM: prefer continuing straight, so snakes form long parallel
        // runs that hug each other (the tightly-packed reference look).
        // If the finished walk's head terminates into its own cavity/pocket,
        // REJECT only that snake and regenerate it from the same start (the
        // walk rules — and thus the momentum bias — are unchanged).
        // Target snake length within the EXISTING [minLen,maxLen] range. Harder
        // difficulties skew it toward maxLen (lenBias) -> longer continuous snakes
        // and fewer trivial single-cell snakes, WITHOUT enlarging the range.
        let frac = rng();
        if (cx && cx.lenBias) frac = Math.pow(frac, 1 - Math.min(0.95, cx.lenBias));
        const target = minLen + Math.floor(frac * (maxLen - minLen + 1));
        const maxWalkTries = 12;
        let walk = null;
        for (let wt = 0; wt < maxWalkTries; wt++) {
          walk = [start];
          const walkSet = new Set([start.r + ',' + start.c]); // this snake's cells (antiBlock)
          taken.add(start.r + ',' + start.c);
          let lastDir = null;
          while (walk.length < target) {
            const last = walk[walk.length - 1];
            const options = DIR_NAMES.map(function (d) {
              return {
                d: d,
                r: last.r + DIRS[d].dr,
                c: last.c + DIRS[d].dc,
              };
            }).filter(function (n) {
              return (
                n.r >= 0 && n.r < rows && n.c >= 0 && n.c < cols &&
                !taken.has(n.r + ',' + n.c)
              );
            });
            if (options.length === 0) break;
            let chosen = null;
            if (cx) {
              // Harder difficulties: reweight the step for more intricate shapes.
              chosen = chooseComplexStep(options, lastDir, cx, rng, {
                rows: rows, cols: cols, taken: taken, last: last, owner: owner, walkSet: walkSet,
              });
            } else {
              // Original momentum: continue straight, else a random free step.
              // Unchanged, so easier levels stay byte-identical.
              if (lastDir && rng() < 0.62) {
                chosen = options.find(function (o) { return o.d === lastDir; }) || null;
              }
              if (!chosen) chosen = options[Math.floor(rng() * options.length)];
            }
            walk.push({ r: chosen.r, c: chosen.c });
            taken.add(chosen.r + ',' + chosen.c);
            walkSet.add(chosen.r + ',' + chosen.c);
            lastDir = chosen.d;
          }
          if (!isHeadInOwnCavity(walk)) break; // good snake -> commit this candidate
          // Head terminates in its own cavity: discard ONLY this candidate walk,
          // free its cells, and generate another candidate for the same snake.
          for (const p of walk) taken.delete(p.r + ',' + p.c);
        }
        // Re-reserve the kept walk's cells (last try may have freed them).
        for (const p of walk) taken.add(p.r + ',' + p.c);
        // Guarantee the invariant even if every retry still ended in a self-cavity
        // (rare, on very tight boards): trim the head back to the last cavity-free
        // cell. Trimmed cells are freed and re-walked from their own later start
        // positions, so full board coverage is preserved (no other snake touched).
        while (walk.length > 1 && isHeadInOwnCavity(walk)) {
          const dropped = walk.pop();
          taken.delete(dropped.r + ',' + dropped.c);
        }
        arrows.push({ walk: walk });
        ownerId += 1;
        for (const p of walk) owner.set(p.r + ',' + p.c, ownerId); // for weave bias
      }

      // Absorb stray single-cell walks into a neighbouring snake's TAIL so the
      // maze reads as long continuous lines (fewer lonely stubs).
      let mergedSomething = true;
      while (mergedSomething) {
        mergedSomething = false;
        for (let i = arrows.length - 1; i >= 0; i--) {
          if (arrows[i].walk.length !== 1) continue;
          const cell = arrows[i].walk[0];
          const host = arrows.find(function (o) {
            if (o === arrows[i]) return false;
            const tail = o.walk[0];
            return Math.abs(tail.r - cell.r) + Math.abs(tail.c - cell.c) === 1;
          });
          if (host) {
            // Merging prepends `cell` to the host's TAIL. Skip the merge if that
            // would put the host's HEAD into a self-cavity (the added cell can
            // land in the head's straight exit path). The stray cell then stays
            // as its own single-cell snake (which never has a cavity), so the
            // no-head-in-cavity invariant holds and coverage is unchanged.
            host.walk.unshift(cell);
            if (isHeadInOwnCavity(host.walk)) {
              host.walk.shift(); // undo: keep the stray cell separate instead
            } else {
              arrows.splice(i, 1);
              mergedSomething = true;
            }
          }
        }
      }

      const snakes = [];
      let nextId = 1;
      for (const o of arrows) {
        const walk = o.walk;
        let dir;
        if (walk.length >= 2) {
          const a = walk[walk.length - 2];
          const b = walk[walk.length - 1];
          dir =
            b.r < a.r ? 'up' : b.r > a.r ? 'down' : b.c < a.c ? 'left' : 'right';
        } else {
          dir = DIR_NAMES[Math.floor(rng() * DIR_NAMES.length)];
        }
        snakes.push(createSnake(nextId++, walk, dir));
      }

      let outArrows = snakes;
      let board = createBoard(rows, cols, snakes);
      if (!isSolvable(board)) continue;

      // Reject "too trivial": if every arrow is removable from the start it's
      // a no-brainer. Require some ordering tension.
      if (snakes.length >= 3 && removableArrows(board).length >= snakes.length) continue;

      // Decision-complexity ORIENTATION (harder difficulties only). Flip snakes
      // end-for-end so fewer are removable at the start and more unlock only after
      // others leave — see orientInward. A flip changes only which end is the head
      // (and its exit direction); the snake's CELLS are untouched, so coverage,
      // sizes, board dimensions, the solver and the rules are all unchanged and the
      // board stays solvable. Easier levels (no cx) skip this and stay byte-
      // identical to before. Combined with the walk shaping (compact/turn, which
      // already minimises isolated snakes) this raises decision complexity without
      // enlarging the board or the snakes.
      if (cx) {
        outArrows = orientInward(rows, cols, snakes, cx);
        // Then bias the (already blocked) heads toward DISTANT, cross-quadrant
        // blockers so unlocks reach across the board instead of staying local.
        if (cx.globalRange) outArrows = orientForRange(rows, cols, outArrows, cx);
        board = createBoard(rows, cols, outArrows);
      }

      const difficulty = grade(board);
      if (opts.minDifficulty && difficulty < opts.minDifficulty) continue;
      if (opts.maxDifficulty && difficulty > opts.maxDifficulty) continue;

      const level = {
        id: opts.id || 'lvl',
        rows: rows,
        cols: cols,
        arrows: outArrows,
        difficulty: difficulty,
        optimalMoves: outArrows.length, // every snake is one tap
        seed: opts.seed >>> 0,
      };

      // PHASE 2 — PRODUCTION DIFFICULTY TARGETING (takes precedence). When a
      // targetDifficulty window is given, do NOT accept the first solvable board:
      // score it with evaluateDifficulty (1..10) and accept the first candidate
      // inside [min,max]. Otherwise remember the candidate whose score is CLOSEST
      // to the window and, if the budget runs out, return that. Deterministic:
      // evaluateDifficulty is pure and the attempt order is seeded.
      if (target) {
        const evald = evaluateDifficulty(board);
        level.difficultyScore = evald.score;
        level.difficultyBand = evald.band;
        level.difficultyMetrics = evald.metrics;
        if (evald.score >= target.min && evald.score <= target.max) return level;
        const dist =
          evald.score < target.min ? target.min - evald.score : evald.score - target.max;
        if (!targetBest || dist < targetBest.dist) targetBest = { level: level, dist: dist };
        continue; // keep searching for an in-band board
      }

      // Easier levels: first solvable, non-trivial, in-band board (unchanged).
      if (!cx) return level;

      // ORDERING-HARDNESS acceptance (harder difficulties). Do NOT take the first
      // solvable board. The board's SIZE, arrow COUNT and dense look are already
      // fixed by the spec and shaping; among candidates we keep the one that is
      // HARDEST TO SOLVE — deepest globally-connected dependency chain, fewest
      // obvious first moves, tightest move ordering. The board is NOT made looser
      // or emptier: the same visual-density gates below still HEAVILY penalise any
      // recognisable open channel / rectangle / empty 3x3 patch, so whitespace
      // never increases (the winning board looks the same, it just solves harder).
      const vm = visualMetrics(board);
      const bigOpen =
        (cx.maxOpenSquare != null && vm.openSquare > cx.maxOpenSquare) ||
        (cx.maxCorridor != null && vm.corridor > cx.maxCorridor) ||
        (cx.minRegion3 != null && vm.minRegion3 < cx.minRegion3);
      const ev = evaluateDifficulty(board).metrics; // deep pure ordering analysis
      const clusters = depClusterCount(board);
      const initRemovable = removableArrows(board).length; // obvious first moves
      // Higher = harder to solve. Our candidates are already deep (depth >> the
      // reference floor), so depth is only lightly weighted and the PRIMARY levers
      // are: FEWEST obvious first moves and TIGHTEST average branching — matching
      // the Play-Store profile. Long forced chains help; a fragmented (multi-
      // cluster) dependency graph is strongly rejected so the puzzle is one
      // globally-connected chain.
      const ordering =
          ev.dependencyDepth * 0.5          // deep serial dependency (already far above floor)
        + (2.6 - ev.avgBranching) * 4.0     // tight: few legal moves per step (primary)
        + ev.forcedChainLength * 0.8        // long forced chains
        - initRemovable * 3.0               // FEWEST obvious first moves (primary)
        - (clusters - 1) * 100;             // globally connected: single cluster
      const rank = ordering + vm.complexity * 0.02 - (bigOpen ? 1000 : 0);
      if (!best || rank > best.rank) best = { level: level, rank: rank };
    }
    // Phase 2: closest-to-target board if no exact in-band board was found.
    if (target) return targetBest ? targetBest.level : null;
    return best ? best.level : null; // highest visual-complexity candidate (cx)
  }

  // ---- Game state (lives, undo, win/lose) ----------------------------------

  function createGame(level, options) {
    options = options || {};
    return {
      board: createBoard(level.rows, level.cols, level.arrows),
      lives: options.lives || 3,
      removedStack: [], // arrows removed, for undo (most recent last)
      status: 'playing', // 'playing' | 'won' | 'lost'
      moves: 0,
    };
  }

  /**
   * Tap an arrow. Returns { state, result } where result is one of:
   * 'cleared' (legal), 'blocked' (illegal, life lost), 'won', 'lost',
   * 'ignored' (game over / unknown id).
   */
  function tapArrow(state, id) {
    if (state.status !== 'playing') return { state, result: 'ignored' };
    const arrow = state.board.arrows.find((a) => a.id === id);
    if (!arrow) return { state, result: 'ignored' };

    if (hasClearPath(state.board, arrow)) {
      const next = {
        board: removeArrow(state.board, id),
        lives: state.lives,
        removedStack: state.removedStack.concat([cloneArrow(arrow)]),
        status: state.status,
        moves: state.moves + 1,
      };
      if (isSolved(next.board)) {
        next.status = 'won';
        return { state: next, result: 'won' };
      }
      return { state: next, result: 'cleared' };
    }

    // illegal tap -> lose a life
    const lives = state.lives - 1;
    const next = {
      board: state.board,
      lives: lives,
      removedStack: state.removedStack,
      status: lives <= 0 ? 'lost' : 'playing',
      moves: state.moves + 1,
    };
    return { state: next, result: lives <= 0 ? 'lost' : 'blocked' };
  }

  /** Undo the last cleared arrow (does not refund lives). */
  function undo(state) {
    if (state.removedStack.length === 0) return { state, result: 'ignored' };
    const stack = state.removedStack.slice();
    const restored = stack.pop();
    return {
      state: {
        board: createBoard(state.board.rows, state.board.cols, [
          ...state.board.arrows,
          restored,
        ]),
        lives: state.lives,
        removedStack: stack,
        status: 'playing',
        moves: state.moves,
      },
      result: 'undone',
    };
  }

  /** A hint: any currently-removable arrow's id, or null. */
  function hint(state) {
    const removable = removableArrows(state.board);
    if (removable.length === 0) return null;
    removable.sort((a, b) => a.id - b.id);
    return removable[0].id;
  }

  return {
    DIRS,
    DIR_NAMES,
    createArrow,
    createSnake,
    createBoard,
    hasClearPath,
    headTerminatesInCavity,
    isHeadInOwnCavity,
    removableArrows,
    removeArrow,
    isSolved,
    solve,
    isSolvable,
    isSolvableBruteForce,
    isValidOrder,
    grade,
    evaluateDifficulty,
    makeRng,
    generateLevel,
    createGame,
    tapArrow,
    undo,
    hint,
  };
});
