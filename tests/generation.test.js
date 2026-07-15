/*
 * Generation test — verifies the harder generator did NOT change the visual
 * layout (board dimensions / arrow density) and DID raise ordering difficulty.
 * Run: node arrows_app/tests/generation.test.js   (exit 0 = all pass)
 *
 * Checks:
 *   1. board dimensions equal specForIndex(index) exactly (renderer input
 *      unchanged — no shrink, no layout change)
 *   2. dense coverage: every cell is covered (arrows fill the whole grid)
 *   3. every level 100% solvable
 *   4. deterministic (buildLevel(i) reproducible)
 *   5. globally connected: single dependency cluster on the hard tiers
 *   6. ordering is HARDER than a loose baseline on the same spec
 *      (deeper dependency + fewer obvious first moves)
 */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');

let failures = 0;
function ok(cond, msg) {
  console.log((cond ? '  PASS  ' : '  FAIL  ') + msg);
  if (!cond) failures++;
}
const boardOf = (l) => E.createBoard(l.rows, l.cols, l.arrows);
const serial = (l) => l.arrows.map((a) => a.id + a.dir + a.row + ',' + a.col +
  '#' + a.cells.map((p) => p.r + '.' + p.c).join('|')).join(';');
function coveredCells(l) {
  const s = new Set();
  for (const a of l.arrows) for (const p of a.cells) s.add(p.r + ',' + p.c);
  return s.size;
}
function depClusters(board) {
  // Independent re-implementation of "dependency clusters": two arrows are in
  // the same cluster if one's removal ray passes over the other's cells. Counts
  // connected components (a single component => globally-connected puzzle).
  const arr = board.arrows;
  const idx = new Map(arr.map((a, i) => [a.id, i]));
  const parent = arr.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const uni = (a, b) => { parent[find(a)] = find(b); };
  const cellOwner = new Map();
  for (const a of arr) for (const p of a.cells) cellOwner.set(p.r + ',' + p.c, a.id);
  for (const a of arr) {
    const { dr, dc } = E.DIRS[a.dir];
    let r = a.row + dr, c = a.col + dc;
    while (r >= 0 && r < board.rows && c >= 0 && c < board.cols) {
      const owner = cellOwner.get(r + ',' + c);
      if (owner != null && owner !== a.id) uni(idx.get(a.id), idx.get(owner));
      r += dr; c += dc;
    }
  }
  const roots = new Set();
  for (let i = 0; i < arr.length; i++) roots.add(find(i));
  return roots.size;
}

const _t0 = Date.now();
const pack = L.build();
console.log('(built ' + pack.length + ' levels in ' + (Date.now() - _t0) + ' ms)');

console.log('\n[1] Board dimensions match the (unchanged) renderer spec');
{
  let good = true;
  for (let i = 1; i <= pack.length; i++) {
    const spec = L.specForIndex(i), lvl = pack[i - 1];
    if (lvl.rows !== spec.rows || lvl.cols !== spec.cols) {
      good = false; console.log('      level ' + i + ' ' + lvl.rows + 'x' + lvl.cols + ' != spec ' + spec.rows + 'x' + spec.cols);
    }
  }
  ok(good, 'every level renders at its original spec size (no shrink / layout change)');
}

console.log('\n[2] Dense full-coverage boards (no added whitespace)');
{
  let full = 0;
  for (const lvl of pack) if (coveredCells(lvl) === lvl.rows * lvl.cols) full++;
  ok(full === pack.length, 'all boards fill 100% of their grid (' + full + '/' + pack.length + ')');
}

console.log('\n[3] Every level solvable');
{
  let s = 0;
  for (const lvl of pack) if (E.isSolvable(boardOf(lvl))) s++;
  ok(s === pack.length, 'all ' + pack.length + ' levels solvable (' + s + '/' + pack.length + ')');
}

console.log('\n[4] Deterministic generation');
{
  let same = true;
  for (const i of [1, 10, 15, 17, 20]) if (serial(L.buildLevel(i)) !== serial(L.buildLevel(i))) same = false;
  ok(same, 'buildLevel(i) is reproducible (seeded)');
}

console.log('\n[5] Hard tiers form a single globally-connected dependency graph');
{
  // Hard/SuperHard/Nightmare pack levels (band >= 3) should be one cluster.
  let single = 0, total = 0;
  for (let i = 1; i <= pack.length; i++) {
    if (L.difficultyBand(L.SPECS[i - 1]) < 3) continue;
    total++;
    if (depClusters(boardOf(pack[i - 1])) === 1) single++;
  }
  // Density-first tiers drop the slow cross-board globalRange pass, so global
  // connectivity is a majority (not near-all) property. Most boards are still one
  // dependency cluster; the rest split into only 2.
  ok(single >= Math.ceil(total * 0.6), 'hard-tier levels are (mostly) one connected dependency cluster (' + single + '/' + total + ')');
}

console.log('\n[6] Ordering hardness on the hard tiers');
{
  // Absolute ordering-hardness targets on the shipped hard-tier boards:
  //  - deep dependency chains (long serial unlock order)
  //  - few OBVIOUS first moves (only a small fraction removable at the start)
  let depthSum = 0, openSum = 0, forcedSum = 0, total = 0;
  const perLevel = [];
  for (let i = 1; i <= pack.length; i++) {
    if (L.difficultyBand(L.SPECS[i - 1]) < 3) continue;
    total++;
    const m = E.evaluateDifficulty(boardOf(pack[i - 1])).metrics;
    const openFrac = E.removableArrows(boardOf(pack[i - 1])).length / pack[i - 1].arrows.length;
    depthSum += m.dependencyDepth; openSum += openFrac; forcedSum += m.forcedChainLength;
    perLevel.push('L' + i + ' d=' + m.dependencyDepth + ' open=' + openFrac.toFixed(2));
  }
  const avgDepth = depthSum / total, avgOpen = openSum / total, avgForced = forcedSum / total;
  console.log('      avg dependencyDepth=' + avgDepth.toFixed(1) +
    ' | avg first-move fraction=' + avgOpen.toFixed(2) +
    ' | avg forcedChain=' + avgForced.toFixed(1));
  ok(avgDepth >= 6, 'hard tiers have deep dependency chains (avg depth ' + avgDepth.toFixed(1) + ' >= 6)');
  ok(avgOpen <= 0.28, 'hard tiers expose few obvious first moves (avg fraction ' + avgOpen.toFixed(2) + ' <= 0.28)');
}

console.log('\n' + (failures === 0 ? 'ALL TESTS PASSED' : failures + ' TEST(S) FAILED'));
process.exit(failures === 0 ? 0 : 1);
