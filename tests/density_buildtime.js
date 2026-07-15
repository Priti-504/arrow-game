// READ-ONLY. Simulates the real pack build (tier distribution 3 Hard / 6 Super
// Hard / 4 Nightmare) with the CURRENT vs the DENSEST-RELIABLE length config,
// using true 50-seed buildLevel loops, to check the <8s budget and no fallbacks.
const E = require('../assets/www/js/engine.js');
const B = (l) => E.createBoard(l.rows, l.cols, l.arrows);
const shape = { straight: 0.35, turn: 2.4, compact: 1.4, weave: 1.5, antiBlock: 0.18, centerOut: true, maxFirstMoves: 3 };

function buildOne(rows, cols, lo, hi, baseSeed) {
  for (let s = 0; s < 50; s++) {
    const l = E.generateLevel({ id: 'x', rows, cols, minLen: lo, maxLen: hi, seed: baseSeed + s, maxAttempts: 12, complexity: shape });
    if (!l) continue;
    const c = new Set(); for (const a of l.arrows) for (const p of a.cells) c.add(p.r + ',' + p.c);
    if (c.size === rows * cols && E.isSolvable(B(l))) return { l, seed: s };
  }
  return null; // fallback
}

// tier distribution mirrors the pack (bands 3/4/5 counts)
const PACK = [
  ['Hard', 11, 11, 3], ['Super Hard', 12, 12, 6], ['Nightmare', 13, 13, 4],
];
const CONFIGS = {
  current: { Hard: [2, 4], 'Super Hard': [2, 4], Nightmare: [3, 5] },
  densest: { Hard: [2, 3], 'Super Hard': [2, 3], Nightmare: [2, 4] },
};

for (const [name, cfg] of Object.entries(CONFIGS)) {
  const t0 = Date.now();
  let snakes = 0, fallbacks = 0, levels = 0, depth = 0, bad = 0, idx = 1;
  for (const [tier, r, c, count] of PACK) {
    const [lo, hi] = cfg[tier];
    for (let k = 0; k < count; k++) {
      const res = buildOne(r, c, lo, hi, 1000 * idx++);
      levels++;
      if (!res) { fallbacks++; continue; }
      snakes += res.l.arrows.length;
      depth += E.evaluateDifficulty(B(res.l)).metrics.dependencyDepth;
      const cov = new Set(); for (const a of res.l.arrows) for (const p of a.cells) cov.add(p.r + ',' + p.c);
      if (cov.size !== r * c || !E.isSolvable(B(res.l))) bad++;
    }
  }
  const ms = Date.now() - t0;
  console.log(name.padEnd(8) + ': ' + ms + 'ms  hardSnakes=' + snakes +
    ' avgSnakes/lvl=' + (snakes / levels).toFixed(1) +
    ' avgDepth=' + (depth / levels).toFixed(1) +
    ' fallbacks=' + fallbacks + ' invalid=' + bad +
    (ms < 8000 && fallbacks === 0 && bad === 0 ? '  [OK <8s, no fallback]' : '  [CONSTRAINT BROKEN]'));
}
