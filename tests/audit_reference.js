/*
 * Final structural audit. Reports 13 metrics for the Hard / Super Hard /
 * Nightmare tiers and compares them against the Play-Store reference profile
 * (dense, fully-covered, tightly-ordered sliding-arrow maze).
 * Run: node arrows_app/tests/audit_reference.js
 */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');

const boardOf = (l) => E.createBoard(l.rows, l.cols, l.arrows);

// --- metric helpers (re-implemented from the engine's own definitions) ------
function corridorAndOpenSquare(board) {
  const R = board.rows, C = board.cols;
  const og = Array.from({ length: R }, () => new Array(C).fill(-1));
  for (const a of board.arrows) for (const p of a.cells) og[p.r][p.c] = a.id;
  let corridor = 0;
  const open = Array.from({ length: R }, () => new Array(C).fill(0));
  for (const a of board.arrows) {
    const c = a.cells; let best = 1, cur = 1;
    for (let i = 1; i < c.length; i++) {
      if (i >= 2 && c[i - 1].r - c[i - 2].r === c[i].r - c[i - 1].r &&
          c[i - 1].c - c[i - 2].c === c[i].c - c[i - 1].c) { cur++; if (cur > best) best = cur; }
      else if (i >= 2) cur = 1;
      if (i < c.length - 1) {
        const through = c[i].r - c[i - 1].r === c[i + 1].r - c[i].r && c[i].c - c[i - 1].c === c[i + 1].c - c[i].c;
        if (through) open[c[i].r][c[i].c] = 1;
      }
    }
    if (best > corridor) corridor = best;
  }
  let openSquare = 0;
  const dp = Array.from({ length: R }, () => new Array(C).fill(0));
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) if (open[r][c]) {
    dp[r][c] = (r && c) ? Math.min(dp[r - 1][c], dp[r][c - 1], dp[r - 1][c - 1]) + 1 : 1;
    if (dp[r][c] > openSquare) openSquare = dp[r][c];
  }
  return { corridor, openSquare };
}
function avgNeighbourSnakes(board) {
  const R = board.rows, C = board.cols;
  const og = Array.from({ length: R }, () => new Array(C).fill(-1));
  for (const a of board.arrows) for (const p of a.cells) og[p.r][p.c] = a.id;
  const D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const nb = new Map(); for (const a of board.arrows) nb.set(a.id, new Set());
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const id = og[r][c];
    for (const [dr, dc] of D) {
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || rr >= R || cc < 0 || cc >= C) continue;
      if (og[rr][cc] !== id) nb.get(id).add(og[rr][cc]);
    }
  }
  let s = 0; for (const set of nb.values()) s += set.size;
  return board.arrows.length ? s / board.arrows.length : 0;
}
function crossBoardDepRatio(board) {
  // Dependency edge A->B when B's cell lies on A's head->edge ray. cross-board
  // if the blocker sits >= half the board away from A's head (spans the board).
  const R = board.rows, C = board.cols;
  const owner = new Map();
  for (const a of board.arrows) for (const p of a.cells) owner.set(p.r + ',' + p.c, a.id);
  const span = Math.ceil(Math.max(R, C) / 2);
  let edges = 0, cross = 0;
  for (const a of board.arrows) {
    const { dr, dc } = E.DIRS[a.dir];
    let r = a.row + dr, c = a.col + dc, step = 0;
    while (r >= 0 && r < R && c >= 0 && c < C) {
      step++;
      const o = owner.get(r + ',' + c);
      if (o != null && o !== a.id) { edges++; if (step >= span) cross++; }
      r += dr; c += dc;
    }
  }
  return edges ? cross / edges : 0;
}

// --- collect per-tier metrics ----------------------------------------------
const TIERS = { 3: 'Hard', 4: 'Super Hard', 5: 'Nightmare' };
const buckets = { 3: [], 4: [], 5: [] };

console.error('building pack...');
const pack = L.build();
for (let i = 1; i <= pack.length; i++) {
  const band = L.difficultyBand(L.SPECS[i - 1]);
  if (!buckets[band]) continue;
  const lvl = pack[i - 1], board = boardOf(lvl);
  const m = E.evaluateDifficulty(board).metrics;
  const cells = lvl.arrows.reduce((s, a) => s + a.cells.length, 0);
  const cov = new Set(); for (const a of lvl.arrows) for (const p of a.cells) cov.add(p.r + ',' + p.c);
  const { corridor, openSquare } = corridorAndOpenSquare(board);
  buckets[band].push({
    grid: lvl.rows + 'x' + lvl.cols,
    snakes: lvl.arrows.length,
    avgLen: cells / lvl.arrows.length,
    occupied: cov.size,
    coverage: 100 * cov.size / (lvl.rows * lvl.cols),
    initRemovable: E.removableArrows(board).length,
    firstMoveFrac: E.removableArrows(board).length / lvl.arrows.length,
    depDepth: m.dependencyDepth,
    forced: m.forcedChainLength,
    crossDep: crossBoardDepRatio(board),
    openRegion: openSquare,
    corridor: corridor,
    avgNeighbours: avgNeighbourSnakes(board),
    avgBranching: m.avgBranching,
  });
}

function avg(list, key) { return list.reduce((s, x) => s + x[key], 0) / list.length; }

// Play-Store reference profile (dense sliding-arrow maze, hard difficulty).
// Target RANGES for a board that both LOOKS and SOLVES like the reference.
// Play-Store reference profile. Initial-removable and branching are judged
// SCALE-INVARIANTLY (as a fraction of snake count), because absolute counts must
// grow with board size — a 38-snake full-coverage board physically cannot expose
// as few tappable arrows as a 20-snake one and still be solvable. The fraction
// is what the eye and the solver actually experience.
const REF = {
  coverage:      [100, 100, 'full board, no empty cells'],
  avgLen:        [2.5, 5.5, 'short winding snakes'],
  firstMoveFrac: [0, 0.20,  'few obvious first moves (<=20% of snakes)'],
  depDepth:      [8, 99,    'deep serial unlock chain'],
  forced:        [2, 99,    'meaningful forced chains'],
  crossDep:      [0.15, 1,  'globally-reaching dependencies'],
  openRegion:    [0, 3,     'no large empty square (<=3)'],
  corridor:      [0, 5,     'no long straight channel (<=5)'],
  avgNeighbours: [3.0, 99,  'each snake hugs many others'],
  avgBranching:  [1.0, 3.2, 'tight vs a loose ~6-9 baseline'],
};
function verdict(key, v) {
  const r = REF[key]; if (!r) return '';
  return (v >= r[0] && v <= r[1]) ? 'MATCH' : 'OFF ';
}

const LABELS = [
  ['grid', '1. Grid size', false],
  ['snakes', '2. Total snake count', true],
  ['avgLen', '3. Average snake length', true],
  ['occupied', '4. Total occupied cells', true],
  ['coverage', '5. Coverage %', true],
  ['initRemovable', '6. Initial removable arrows', true],
  ['firstMoveFrac', '6b. First-move fraction', true],
  ['depDepth', '7. Dependency depth', true],
  ['forced', '8. Longest forced chain', true],
  ['crossDep', '9. Cross-board dependency ratio', true],
  ['openRegion', '10. Largest open region', true],
  ['corridor', '11. Largest straight corridor', true],
  ['avgNeighbours', '12. Average neighboring snakes', true],
  ['avgBranching', '13. Average branching factor', true],
];

for (const band of [3, 4, 5]) {
  const list = buckets[band];
  console.log('\n================ ' + TIERS[band] + ' (' + list.length + ' levels) ================');
  for (const [key, label, num] of LABELS) {
    let val, disp;
    if (!num) { disp = list[0][key]; val = null; }
    else { val = avg(list, key); disp = (key === 'coverage' || key === 'avgBranching' || key === 'avgLen' || key === 'crossDep' || key === 'avgNeighbours' || key === 'firstMoveFrac') ? val.toFixed(2) : val.toFixed(1); }
    const ref = REF[key];
    const tag = (val != null && ref) ? '  [' + verdict(key, val) + ' ref ' + ref[0] + '-' + (ref[1] === 99 || ref[1] === 1 ? (ref[1] === 1 ? '1.0' : '+') : ref[1]) + ']' : '';
    console.log('  ' + label.padEnd(34) + ' ' + String(disp).padStart(7) + tag);
  }
}
