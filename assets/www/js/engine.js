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
   *         minDifficulty?, maxDifficulty?, maxAttempts=400 }
   */
  function generateLevel(opts) {
    const rows = opts.rows;
    const cols = opts.cols;
    const minLen = Math.max(1, opts.minLen || 2);
    const maxLen = Math.max(minLen, opts.maxLen || 5);
    const rng = makeRng(opts.seed >>> 0);
    const maxAttempts = opts.maxAttempts || 400;

    function shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = list[i];
        list[i] = list[j];
        list[j] = tmp;
      }
      return list;
    }

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const taken = new Set();
      const starts = [];
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++) starts.push({ r: r, c: c });
      shuffle(starts);

      const arrows = []; // raw walks; converted to snakes after merging

      for (const start of starts) {
        if (taken.has(start.r + ',' + start.c)) continue;
        // Self-avoiding random walk from `start` over free cells, with
        // MOMENTUM: prefer continuing straight, so snakes form long parallel
        // runs that hug each other (the tightly-packed reference look).
        // If the finished walk's head terminates into its own cavity/pocket,
        // REJECT only that snake and regenerate it from the same start (the
        // walk rules — and thus the momentum bias — are unchanged).
        const target = minLen + Math.floor(rng() * (maxLen - minLen + 1));
        const maxWalkTries = 12;
        let walk = null;
        for (let wt = 0; wt < maxWalkTries; wt++) {
          walk = [start];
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
            if (lastDir && rng() < 0.62) {
              chosen = options.find(function (o) { return o.d === lastDir; }) || null;
            }
            if (!chosen) chosen = options[Math.floor(rng() * options.length)];
            walk.push({ r: chosen.r, c: chosen.c });
            taken.add(chosen.r + ',' + chosen.c);
            lastDir = chosen.d;
          }
          if (!headTerminatesInCavity(walk, rows, cols)) break; // good snake
          // Reject this snake: free its cells and retry from the same start.
          for (const p of walk) taken.delete(p.r + ',' + p.c);
        }
        // Re-reserve the kept walk's cells (last try may have freed them).
        for (const p of walk) taken.add(p.r + ',' + p.c);
        arrows.push({ walk: walk });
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
            host.walk.unshift(cell);
            arrows.splice(i, 1);
            mergedSomething = true;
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

      const board = createBoard(rows, cols, snakes);
      if (!isSolvable(board)) continue;

      // Reject "too trivial": if every arrow is removable from the start it's
      // a no-brainer. Require some ordering tension.
      const startRemovable = removableArrows(board).length;
      if (snakes.length >= 3 && startRemovable >= snakes.length) continue;

      const difficulty = grade(board);
      if (opts.minDifficulty && difficulty < opts.minDifficulty) continue;
      if (opts.maxDifficulty && difficulty > opts.maxDifficulty) continue;

      return {
        id: opts.id || 'lvl',
        rows: rows,
        cols: cols,
        arrows: snakes,
        difficulty: difficulty,
        optimalMoves: snakes.length, // every snake is one tap
        seed: opts.seed >>> 0,
      };
    }
    return null; // caller should widen params or change seed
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
    removableArrows,
    removeArrow,
    isSolved,
    solve,
    isSolvable,
    isSolvableBruteForce,
    isValidOrder,
    grade,
    makeRng,
    generateLevel,
    createGame,
    tapArrow,
    undo,
    hint,
  };
});
