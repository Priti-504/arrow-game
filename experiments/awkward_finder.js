/* TEMPORARY analysis — does not modify any production code.
 * Uses the REAL generator (levels.buildLevel -> engine.generateLevel).
 * Flags snakes matching the 4 "visually awkward" conditions, emits a tiny
 * ASCII diagram + seed + reasons, and clusters the matches. */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');
const { DIRS } = E;

const ARROW = { up: '^', down: 'v', left: '<', right: '>' };

function classifySnake(cells, dir, rows, cols) {
  const n = cells.length;
  const head = cells[n - 1];
  const d = DIRS[dir];
  const exit = { r: head.r + d.dr, c: head.c + d.dc };
  const key = p => p.r + ',' + p.c;
  const set = new Set(cells.map(key));
  const inBoard = p => p.r >= 0 && p.r < rows && p.c >= 0 && p.c < cols;

  // steps + bends
  const steps = [];
  for (let i = 1; i < n; i++) steps.push([cells[i].r - cells[i - 1].r, cells[i].c - cells[i - 1].c]);
  const bendDir = [];
  for (let i = 1; i < steps.length; i++) {
    if (steps[i][0] !== steps[i - 1][0] || steps[i][1] !== steps[i - 1][1]) {
      const px = steps[i - 1][1], py = steps[i - 1][0], nx = steps[i][1], ny = steps[i][0];
      bendDir.push(Math.sign(px * ny - py * nx));
    }
  }
  const mB = bendDir.length;
  let category;
  if (n === 1 || mB === 0) category = 'Straight';
  else if (mB === 1) category = 'L-turn';
  else if (mB >= 3) category = 'Spiral';
  else category = bendDir[mB - 1] === bendDir[mB - 2] ? 'U-shape' : 'S-shape';

  // terminal / max straight run
  let termSteps = 1;
  for (let i = steps.length - 1; i >= 1; i--) { if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) termSteps++; else break; }
  let maxSteps = steps.length ? 1 : 0, cur = 1;
  for (let i = 1; i < steps.length; i++) { if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) cur++; else cur = 1; if (cur > maxSteps) maxSteps = cur; }
  const termRun = n === 1 ? 1 : termSteps + 1;
  const maxRun = n === 1 ? 1 : maxSteps + 1;

  // bbox
  let minR = 1e9, maxR = -1e9, minC = 1e9, maxC = -1e9;
  for (const p of cells) { minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r); minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c); }
  const bbox = (maxR - minR + 1) + (maxC - minC + 1);

  // self-touch (non-consecutive adjacency => loop/fold)
  let selfTouch = false;
  for (let i = 0; i < n && !selfTouch; i++)
    for (let j = i + 2; j < n && !selfTouch; j++)
      if (Math.abs(cells[i].r - cells[j].r) + Math.abs(cells[i].c - cells[j].c) === 1) selfTouch = true;

  // head neighbors that are own body, excluding the incoming cell
  const incoming = n >= 2 ? key(cells[n - 2]) : null;
  let ownNbr = 0;
  for (const k of Object.keys(DIRS)) {
    const nb = { r: head.r + DIRS[k].dr, c: head.c + DIRS[k].dc };
    if (inBoard(nb) && set.has(key(nb)) && key(nb) !== incoming) ownNbr++;
  }

  // ---- 4 awkward conditions ----
  const reasons = [];
  const facesOwn = inBoard(exit) && set.has(key(exit));
  if (facesOwn) reasons.push('head_faces_own_body(<=1cell)');
  if (category === 'U-shape' && (facesOwn || ownNbr >= 1)) reasons.push('head_inner_U');
  if (selfTouch && ownNbr >= 2) reasons.push('head_in_rect_loop');
  if (termRun >= 5 && mB >= 1 && bbox >= 12) reasons.push('terminal_run_on_perimeter');

  return { reasons, category, termRun, maxRun, bbox, minR, maxR, minC, maxC };
}

function ascii(cells, dir, exit) {
  let minR = 1e9, maxR = -1e9, minC = 1e9, maxC = -1e9;
  const all = cells.concat([exit]);
  for (const p of all) { minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r); minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c); }
  const H = maxR - minR + 1, W = maxC - minC + 1;
  const g = Array.from({ length: H }, () => Array(W).fill('.'));
  for (const p of cells) g[p.r - minR][p.c - minC] = '#';
  const head = cells[cells.length - 1];
  g[head.r - minR][head.c - minC] = ARROW[dir];
  return g.map(row => '   ' + row.join(' ')).join('\n');
}

const boards = 1000;
const matches = [];
const reasonCount = {};
let totalSnakes = 0;
for (let i = 1; i <= boards; i++) {
  const lvl = L.buildLevel(i);
  if (!lvl) continue;
  const seed = lvl.seed;
  for (const a of lvl.arrows) {
    totalSnakes++;
    const c = classifySnake(a.cells, a.dir, lvl.rows, lvl.cols);
    if (c.reasons.length === 0) continue;
    c.reasons.forEach(r => reasonCount[r] = (reasonCount[r] || 0) + 1);
    const d = DIRS[a.dir];
    const head = a.cells[a.cells.length - 1];
    const exit = { r: head.r + d.dr, c: head.c + d.dc };
    const sig = c.category + ' | ' + c.reasons.slice().sort().join(',');
    matches.push({ index: i, seed, dir: a.dir, cells: a.cells, reasons: c.reasons, category: c.category,
                   termRun: c.termRun, sig, ascii: ascii(a.cells, a.dir, exit) });
  }
}

console.log('Boards: ' + boards + ' | snakes: ' + totalSnakes + ' | matches: ' + matches.length +
            ' (' + (100 * matches.length / totalSnakes).toFixed(2) + '% of snakes)');
console.log('\nPer-condition counts:');
Object.entries(reasonCount).sort((a, b) => b[1] - a[1]).forEach(([r, n]) =>
  console.log('  ' + r.padEnd(30) + n + '  (' + (100 * n / totalSnakes).toFixed(2) + '% of snakes)'));

// cluster by signature
const clusters = {};
for (const m of matches) (clusters[m.sig] = clusters[m.sig] || []).push(m);
const top = Object.entries(clusters).sort((a, b) => b[1].length - a[1].length).slice(0, 5);

console.log('\n================ 5 MOST COMMON AWKWARD TOPOLOGIES ================');
top.forEach(([sig, list], idx) => {
  console.log('\n#' + (idx + 1) + '  [' + list.length + ' snakes, ' + (100 * list.length / matches.length).toFixed(1) + '% of matches]  ' + sig);
  for (const ex of list.slice(0, 2)) {
    console.log('   seed=' + ex.seed + '  dir=' + ex.dir + '  termRun=' + ex.termRun);
    console.log('   cells=' + JSON.stringify(ex.cells.map(p => [p.r, p.c])));
    console.log('   why: ' + ex.reasons.join(', '));
    console.log(ex.ascii);
  }
});
