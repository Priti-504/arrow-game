/* TEMPORARY lean measurement — decay generator only, 500 boards.
 * No replica validation, no difficulty (grade), no original comparison.
 * grade() is dropped (buildLevel never filters on it and it consumes no RNG,
 * so boards are unchanged); isSolvable stays — it is part of GENERATION, not
 * measurement (dropping it would yield unsolvable boards). */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');
const { DIRS, DIR_NAMES, makeRng, createSnake, createBoard, isSolvable, removableArrows } = E;

// toggle the ONLY variable under test: momentum rule. Measurement is unchanged.
const MODE = process.argv[2] || 'decay';
const DECAY = MODE !== 'original';

function genLevel(opts) { // decay generator
  const rows = opts.rows, cols = opts.cols;
  const minLen = Math.max(1, opts.minLen || 2);
  const maxLen = Math.max(minLen, opts.maxLen || 5);
  const rng = makeRng(opts.seed >>> 0);
  const maxAttempts = opts.maxAttempts || 400;
  function shuffle(list) { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = list[i]; list[i] = list[j]; list[j] = t; } return list; }
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const taken = new Set(); const starts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) starts.push({ r, c });
    shuffle(starts); const arrows = [];
    for (const start of starts) {
      if (taken.has(start.r + ',' + start.c)) continue;
      const target = minLen + Math.floor(rng() * (maxLen - minLen + 1));
      const walk = [start]; taken.add(start.r + ',' + start.c);
      let lastDir = null, runLen = 0;
      while (walk.length < target) {
        const last = walk[walk.length - 1];
        const options = DIR_NAMES.map(d => ({ d, r: last.r + DIRS[d].dr, c: last.c + DIRS[d].dc }))
          .filter(n => n.r >= 0 && n.r < rows && n.c >= 0 && n.c < cols && !taken.has(n.r + ',' + n.c));
        if (options.length === 0) break;
        let p = 0.62;
        if (DECAY) { if (runLen === 5) p = 0.45; else if (runLen === 6) p = 0.25; else if (runLen >= 7) p = 0.10; }
        let chosen = null;
        if (lastDir && rng() < p) chosen = options.find(o => o.d === lastDir) || null;
        if (!chosen) chosen = options[Math.floor(rng() * options.length)];
        walk.push({ r: chosen.r, c: chosen.c }); taken.add(chosen.r + ',' + chosen.c);
        runLen = (lastDir && chosen.d === lastDir) ? runLen + 1 : 1;
        lastDir = chosen.d;
      }
      arrows.push({ walk });
    }
    let m = true;
    while (m) { m = false; for (let i = arrows.length - 1; i >= 0; i--) { if (arrows[i].walk.length !== 1) continue; const cell = arrows[i].walk[0]; const host = arrows.find(o => { if (o === arrows[i]) return false; const t = o.walk[0]; return Math.abs(t.r - cell.r) + Math.abs(t.c - cell.c) === 1; }); if (host) { host.walk.unshift(cell); arrows.splice(i, 1); m = true; } } }
    const snakes = []; let id = 1;
    for (const o of arrows) { const w = o.walk; let dir; if (w.length >= 2) { const a = w[w.length - 2], b = w[w.length - 1]; dir = b.r < a.r ? 'up' : b.r > a.r ? 'down' : b.c < a.c ? 'left' : 'right'; } else dir = DIR_NAMES[Math.floor(rng() * DIR_NAMES.length)]; snakes.push(createSnake(id++, w, dir)); }
    const board = createBoard(rows, cols, snakes);
    if (!isSolvable(board)) continue;
    const sr = removableArrows(board).length;
    if (snakes.length >= 3 && sr >= snakes.length) continue;
    return { rows, cols, arrows: snakes };
  }
  return null;
}
const SPECS = L.SPECS;
function buildLevelX(index) {
  const spec = index <= SPECS.length ? SPECS[index - 1] : SPECS[SPECS.length - 1];
  let lvl = null;
  for (let s = 0; s < 50 && !lvl; s++) lvl = genLevel({ rows: spec.rows, cols: spec.cols, minLen: spec.minLen, maxLen: spec.maxLen, seed: 1000 * index + s });
  return lvl;
}

// classify one snake: bend structure + runs
function classify(cells) {
  const n = cells.length;
  if (n === 1) return { maxRun: 1, termRun: 1, U: false };
  const steps = [];
  for (let i = 1; i < n; i++) steps.push([cells[i].r - cells[i - 1].r, cells[i].c - cells[i - 1].c]);
  let maxSteps = 1, cur = 1;
  for (let i = 1; i < steps.length; i++) { if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) cur++; else cur = 1; if (cur > maxSteps) maxSteps = cur; }
  let termSteps = 1;
  for (let i = steps.length - 1; i >= 1; i--) { if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) termSteps++; else break; }
  // bends + rotational dirs (for U detection: last two bends same rotational direction)
  const bendDir = [];
  for (let i = 1; i < steps.length; i++) {
    if (steps[i][0] !== steps[i - 1][0] || steps[i][1] !== steps[i - 1][1]) {
      const px = steps[i - 1][1], py = steps[i - 1][0], nx = steps[i][1], ny = steps[i][0];
      bendDir.push(Math.sign(px * ny - py * nx));
    }
  }
  const mB = bendDir.length;
  const U = mB >= 2 && bendDir[mB - 1] === bendDir[mB - 2]; // last two bends turn the same way => U/loop-ish
  return { maxRun: maxSteps + 1, termRun: termSteps + 1, U };
}

let snakes = 0, over6 = 0, over8 = 0, uEnd = 0, termSum = 0, bboxSum = 0, boards = 0, maxRunSum = 0;
for (let i = 1; i <= 500; i++) {
  const lvl = buildLevelX(i);
  if (!lvl) continue;
  boards++;
  for (const s of lvl.arrows) {
    snakes++;
    const c = classify(s.cells);
    if (c.maxRun >= 6) over6++;
    if (c.maxRun >= 8) over8++;
    if (c.U) uEnd++;
    termSum += c.termRun; maxRunSum += c.maxRun;
    let minR = 1e9, maxR = -1e9, minC = 1e9, maxC = -1e9;
    for (const p of s.cells) { minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r); minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c); }
    bboxSum += (maxR - minR + 1) + (maxC - minC + 1);
  }
}
const pct = x => (100 * x / snakes).toFixed(2) + '%';
console.log((DECAY ? 'DECAY' : 'ORIGINAL') + ' generator — ' + boards + ' boards, ' + snakes + ' snakes');
console.log('Oversized perimeter snakes (maxStraightRun>=6): ' + over6 + '  (' + pct(over6) + ')');
console.log('   of which >=8 cells:                          ' + over8 + '  (' + pct(over8) + ')');
console.log('   mean max straight run:                       ' + (maxRunSum / snakes).toFixed(3) + ' cells');
console.log('   mean bounding-box (w+h):                     ' + (bboxSum / snakes).toFixed(3));
console.log('U-shaped endings (last two bends same turn dir): ' + uEnd + '  (' + pct(uEnd) + ')');
console.log('Average terminal run length:                     ' + (termSum / snakes).toFixed(3) + ' cells');
