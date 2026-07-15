/*
 * READ-ONLY analysis. Does NOT modify the generator. Sweeps the current
 * generate-and-verify parameter space (snake length + shaping) at the FIXED tier
 * board sizes to find the densest configuration that stays reliable, and reports
 * the metrics the task asks for. Run: node arrows_app/tests/density_analysis.js
 */
const E = require('../assets/www/js/engine.js');
const B = (l) => E.createBoard(l.rows, l.cols, l.arrows);

const CALLS = 24;           // generateLevel calls sampled per config
const MAXATT = 12;          // same attempt budget buildLevel uses
const SEED_LOOP = 50;       // buildLevel tries up to this many seeds

const baseShape = { straight: 0.35, turn: 2.4, compact: 1.4, weave: 1.5, antiBlock: 0.18, centerOut: true, maxFirstMoves: 3 };

// Fixed tier board sizes (NOT increased).
const TIERS = [
  { name: 'Hard', rows: 11, cols: 11 },
  { name: 'Super Hard', rows: 12, cols: 12 },
  { name: 'Nightmare', rows: 13, cols: 13 },
];

// Length combos (density lever) + a few shaping variants on the shape column.
const LEN_COMBOS = [[2, 3], [2, 4], [2, 5], [3, 5], [3, 6]];
const SHAPE_VARIANTS = {
  base: baseShape,
  hiWeave: Object.assign({}, baseShape, { weave: 2.0, compact: 1.6 }),
  loWeave: Object.assign({}, baseShape, { weave: 0.6, compact: 0.8 }),
  noShape: null,
};

function sample(rows, cols, minLen, maxLen, cx, tag) {
  let ok = 0, tMs = 0;
  let snk = 0, len = 0, depth = 0, branch = 0, firstRem = 0, cov = 0;
  for (let s = 0; s < CALLS; s++) {
    const t0 = Date.now();
    const l = E.generateLevel({ id: 'a', rows, cols, minLen, maxLen, seed: 424242 + s * 7, maxAttempts: MAXATT, complexity: cx });
    tMs += Date.now() - t0;
    if (!l) continue;
    const b = B(l);
    const c = new Set(); for (const a of l.arrows) for (const p of a.cells) c.add(p.r + ',' + p.c);
    const full = c.size === rows * cols;
    if (!E.isSolvable(b) || !full) continue; // count only valid, fully-covered, solvable
    ok++; cov += full ? 1 : 0;
    const m = E.evaluateDifficulty(b).metrics;
    snk += l.arrows.length;
    len += l.arrows.reduce((a, x) => a + x.cells.length, 0) / l.arrows.length;
    depth += m.dependencyDepth; branch += m.avgBranching;
    firstRem += E.removableArrows(b).length;
  }
  const p = ok / CALLS;
  const avgCall = tMs / CALLS;
  return {
    tag, p, fallbackRisk: Math.pow(1 - p, SEED_LOOP),
    estBuildMs: p > 0 ? avgCall / p : Infinity, avgCall,
    snakes: ok ? snk / ok : 0, len: ok ? len / ok : 0,
    depth: ok ? depth / ok : 0, branch: ok ? branch / ok : 0,
    firstRem: ok ? firstRem / ok : 0,
  };
}

for (const t of TIERS) {
  console.log('\n================ ' + t.name + '  ' + t.rows + 'x' + t.cols + ' (fixed) ================');
  console.log('config            succ  fallbk  snakes  len   depth  branch  1stRem  call   estBuild');
  const rows = [];
  // length sweep (base shaping)
  for (const [lo, hi] of LEN_COMBOS) {
    const r = sample(t.rows, t.cols, lo, hi, baseShape, 'len' + lo + '-' + hi + ' base');
    rows.push(r);
  }
  // shaping variants on the densest reliable length (2-4)
  for (const key of ['hiWeave', 'loWeave', 'noShape']) {
    const r = sample(t.rows, t.cols, 2, 4, SHAPE_VARIANTS[key], 'len2-4 ' + key);
    rows.push(r);
  }
  for (const r of rows) {
    console.log(
      r.tag.padEnd(17),
      (r.p * 100).toFixed(0).padStart(3) + '%',
      (r.fallbackRisk < 1e-4 ? '  ~0  ' : r.fallbackRisk.toExponential(1)).padStart(7),
      r.snakes.toFixed(1).padStart(6),
      r.len.toFixed(2).padStart(5),
      r.depth.toFixed(1).padStart(6),
      r.branch.toFixed(2).padStart(6),
      r.firstRem.toFixed(1).padStart(6),
      (r.avgCall.toFixed(0) + 'ms').padStart(7),
      (r.estBuildMs === Infinity ? 'n/a' : r.estBuildMs.toFixed(0) + 'ms').padStart(9)
    );
  }
}
console.log('\n(succ = per-call success rate; fallbk = P(all ' + SEED_LOOP + ' seeds fail); estBuild = expected ms to build one level)');
