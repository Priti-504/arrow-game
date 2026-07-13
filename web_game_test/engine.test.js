/*
 * Engine test suite for the bundled web game (assets/www/js/engine.js).
 * Run: node web_game_test/engine.test.js
 * Includes the critical greedy-solver-vs-brute-force-oracle check.
 */
(function () {
  'use strict';
  const E = require('../assets/www/js/engine.js');

  let passed = 0, failed = 0;
  const failures = [];
  const assert = (c, m) => { if (c) passed++; else { failed++; failures.push(m || 'assertion failed'); } };
  const eq = (a, b, m) => assert(a === b, (m || 'eq') + ` (expected ${b}, got ${a})`);
  const test = (name, fn) => { try { fn(); } catch (e) { failed++; failures.push(name + ' THREW: ' + (e && e.stack ? e.stack : e)); } };

  const A = E.createArrow;
  const B = E.createBoard;

  test('hasClearPath: lone edge arrow is clear', () => {
    const board = B(3, 3, [A(1, 0, 1, 'up')]);
    assert(E.hasClearPath(board, board.arrows[0]), 'lone arrow clear');
  });

  test('removableArrows finds only unblocked', () => {
    const board = B(3, 3, [A(1, 2, 0, 'up'), A(2, 1, 0, 'left')]);
    eq(E.removableArrows(board).map((a) => a.id).sort().join(','), '2', 'only #2');
  });

  test('solve returns valid ordered solution', () => {
    const board = B(3, 3, [A(1, 2, 0, 'up'), A(2, 1, 0, 'left')]);
    const order = E.solve(board);
    assert(order && E.isValidOrder(board, order), 'order legal');
    eq(order.join(','), '2,1', '#2 before #1');
  });

  test('mutual block is unsolvable', () => {
    const board = B(3, 3, [A(1, 1, 0, 'right'), A(2, 1, 1, 'left')]);
    eq(E.solve(board), null, 'unsolvable');
  });

  test('greedy solver agrees with brute-force oracle on 500 random boards', () => {
    const rng = E.makeRng(123456);
    let mismatches = 0, solvable = 0;
    for (let i = 0; i < 500; i++) {
      const rows = 2 + Math.floor(rng() * 3);
      const cols = 2 + Math.floor(rng() * 3);
      const n = 1 + Math.floor(rng() * Math.min(rows * cols, 6));
      const cells = [];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push([r, c]);
      for (let k = cells.length - 1; k > 0; k--) { const j = Math.floor(rng() * (k + 1)); const t = cells[k]; cells[k] = cells[j]; cells[j] = t; }
      const arrows = [];
      for (let a = 0; a < n; a++) { const [r, c] = cells[a]; arrows.push(A(a + 1, r, c, E.DIR_NAMES[Math.floor(rng() * 4)])); }
      const board = B(rows, cols, arrows);
      const g = E.isSolvable(board), o = E.isSolvableBruteForce(board);
      if (g !== o) mismatches++;
      if (g) { solvable++; if (!E.isValidOrder(board, E.solve(board))) mismatches++; }
    }
    eq(mismatches, 0, 'greedy == oracle on every board');
    assert(solvable > 0, 'some boards solvable');
  });

  test('generateLevel: solvable, non-trivial, reproducible', () => {
    const opts = { rows: 5, cols: 5, minLen: 2, maxLen: 4, seed: 42 };
    const a = E.generateLevel(opts), b = E.generateLevel(opts);
    assert(a && E.isSolvable(B(a.rows, a.cols, a.arrows)), 'solvable');
    eq(JSON.stringify(a), JSON.stringify(b), 'reproducible');
  });

  // ---------- snake-arrow tests ----------
  const S = E.createSnake;

  test('createSnake validates contiguity and overlap', () => {
    const ok = S(1, [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 1, c: 1 }], 'down');
    eq(ok.row, 1, 'head row'); eq(ok.col, 1, 'head col'); eq(ok.cells.length, 3, 'len 3');
    let threw = false;
    try { S(2, [{ r: 0, c: 0 }, { r: 2, c: 0 }], 'up'); } catch (e) { threw = true; }
    assert(threw, 'non-contiguous throws');
    threw = false;
    try { S(3, [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 0 }], 'up'); } catch (e) { threw = true; }
    assert(threw, 'self-overlap throws');
  });

  test('snake body blocks another arrow\'s exit ray', () => {
    // Snake #1 occupies (1,0)-(1,1)-(1,2) heading right (clear to the edge).
    // Arrow #2 at (2,1) points up: blocked by snake #1's middle cell.
    const snake = S(1, [{ r: 1, c: 0 }, { r: 1, c: 1 }, { r: 1, c: 2 }], 'right');
    const solo = A(2, 2, 1, 'up');
    const board = B(3, 3, [snake, solo]);
    assert(E.hasClearPath(board, board.arrows[0]), 'snake exits right');
    assert(!E.hasClearPath(board, board.arrows[1]), 'solo blocked by snake body');
    const order = E.solve(board);
    assert(order && E.isValidOrder(board, order), 'solvable in order');
    eq(order.join(','), '1,2', 'snake first, then solo');
  });

  test('own body never blocks own head ray', () => {
    // U-shaped snake whose head ray crosses columns its own tail occupies.
    const u = S(1, [
      { r: 0, c: 0 }, { r: 1, c: 0 }, { r: 2, c: 0 },
      { r: 2, c: 1 }, { r: 1, c: 1 },
    ], 'up');
    const board = B(3, 3, [u]);
    assert(E.hasClearPath(board, board.arrows[0]), 'own tail does not block');
  });

  test('greedy solver agrees with oracle on 300 random snake boards', () => {
    let mismatches = 0, solvable = 0, generated = 0;
    for (let i = 0; i < 300; i++) {
      const lvl = E.generateLevel({
        rows: 4, cols: 4, minLen: 2, maxLen: 4, seed: 9000 + i, maxAttempts: 40,
      });
      if (!lvl) continue; // some seeds may not converge; that's fine
      generated++;
      const board = B(lvl.rows, lvl.cols, lvl.arrows);
      const g = E.isSolvable(board), o = E.isSolvableBruteForce(board);
      if (g !== o) mismatches++;
      if (g) { solvable++; if (!E.isValidOrder(board, E.solve(board))) mismatches++; }
      // occupancy must be disjoint (a full partition never overlaps)
      const seen = new Set();
      for (const a of lvl.arrows) for (const p of a.cells) {
        const k = p.r + ',' + p.c;
        if (seen.has(k)) mismatches++;
        seen.add(k);
      }
    }
    assert(generated > 100, 'enough snake boards generated (' + generated + ')');
    eq(mismatches, 0, 'greedy == oracle on every snake board');
    assert(solvable > 0, 'some snake boards solvable');
  });

  test('game flow works with snakes (win + undo restores whole snake)', () => {
    const s1 = S(1, [{ r: 2, c: 0 }, { r: 2, c: 1 }], 'right');
    const s2 = S(2, [{ r: 0, c: 2 }, { r: 1, c: 2 }, { r: 2, c: 2 }], 'down');
    let g = E.createGame({ rows: 3, cols: 3, arrows: [s1, s2] });
    let r = E.tapArrow(g, 1);
    eq(r.result, 'blocked', 'snake 1 blocked by snake 2 body');
    r = E.tapArrow(r.state, 2);
    eq(r.result, 'cleared', 'snake 2 exits down');
    const u = E.undo(r.state);
    eq(u.state.board.arrows.length, 2, 'undo restores snake');
    eq(u.state.board.arrows.find((a) => a.id === 2).cells.length, 3, 'restored with full body');
    r = E.tapArrow(r.state, 1);
    eq(r.result, 'won', 'clearing last snake wins');
  });

  test('game: win, life loss, undo', () => {
    let g = E.createGame({ rows: 3, cols: 3, arrows: [A(1, 0, 0, 'up')] });
    eq(E.tapArrow(g, 1).result, 'won', 'single clear wins');
    g = E.createGame({ rows: 3, cols: 3, arrows: [A(1, 2, 0, 'up'), A(2, 0, 0, 'up')] });
    let r = E.tapArrow(g, 1); eq(r.result, 'blocked', 'blocked'); eq(r.state.lives, 2, 'life lost');
    r = E.tapArrow(r.state, 1); r = E.tapArrow(r.state, 1); eq(r.result, 'lost', 'lost at 0');
    g = E.createGame({ rows: 3, cols: 3, arrows: [A(1, 0, 0, 'up'), A(2, 0, 2, 'up')] });
    r = E.tapArrow(g, 1); const u = E.undo(r.state); eq(u.state.board.arrows.length, 2, 'undo restores');
  });

  console.log(`\nEngine tests: ${passed} passed, ${failed} failed.`);
  if (failed) { failures.forEach((f) => console.log('  ✗ ' + f)); process.exitCode = 1; }
  else console.log('✓ All engine tests passed.');
})();
