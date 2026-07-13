/* TEMPORARY measurement sandbox — NOT production. Does not modify engine.js.
 * Only difference between ORIGINAL and EXPERIMENT: the straight-momentum
 * probability. EXPERIMENT decays it by current straight-run length:
 *   runLen<=4 -> 0.62 | 5 -> 0.45 | 6 -> 0.25 | >=7 -> 0.10
 * Everything else (target length, solver, validation, merge, board size) identical.
 */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');
const { DIRS, DIR_NAMES, makeRng, createSnake, createBoard, isSolvable,
        removableArrows, grade } = E;

function genLevel(opts, decay) {
  const rows = opts.rows, cols = opts.cols;
  const minLen = Math.max(1, opts.minLen || 2);
  const maxLen = Math.max(minLen, opts.maxLen || 5);
  const rng = makeRng(opts.seed >>> 0);
  const maxAttempts = opts.maxAttempts || 400;
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = list[i]; list[i] = list[j]; list[j] = t;
    }
    return list;
  }
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const taken = new Set();
    const starts = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) starts.push({ r, c });
    shuffle(starts);
    const arrows = [];
    for (const start of starts) {
      if (taken.has(start.r + ',' + start.c)) continue;
      const target = minLen + Math.floor(rng() * (maxLen - minLen + 1));
      const walk = [start];
      taken.add(start.r + ',' + start.c);
      let lastDir = null;
      let runLen = 0;
      while (walk.length < target) {
        const last = walk[walk.length - 1];
        const options = DIR_NAMES.map(function (d) {
          return { d, r: last.r + DIRS[d].dr, c: last.c + DIRS[d].dc };
        }).filter(function (n) {
          return n.r >= 0 && n.r < rows && n.c >= 0 && n.c < cols && !taken.has(n.r + ',' + n.c);
        });
        if (options.length === 0) break;
        // ---- ONLY CHANGE: momentum probability (decay for experiment) ----
        let p = 0.62;
        if (decay) {
          if (runLen === 5) p = 0.45;
          else if (runLen === 6) p = 0.25;
          else if (runLen >= 7) p = 0.10;
        }
        let chosen = null;
        if (lastDir && rng() < p) chosen = options.find(function (o) { return o.d === lastDir; }) || null;
        if (!chosen) chosen = options[Math.floor(rng() * options.length)];
        walk.push({ r: chosen.r, c: chosen.c });
        taken.add(chosen.r + ',' + chosen.c);
        runLen = (lastDir && chosen.d === lastDir) ? runLen + 1 : 1;
        lastDir = chosen.d;
      }
      arrows.push({ walk });
    }
    let merged = true;
    while (merged) {
      merged = false;
      for (let i = arrows.length - 1; i >= 0; i--) {
        if (arrows[i].walk.length !== 1) continue;
        const cell = arrows[i].walk[0];
        const host = arrows.find(function (o) {
          if (o === arrows[i]) return false;
          const tail = o.walk[0];
          return Math.abs(tail.r - cell.r) + Math.abs(tail.c - cell.c) === 1;
        });
        if (host) { host.walk.unshift(cell); arrows.splice(i, 1); merged = true; }
      }
    }
    const snakes = [];
    let nextId = 1;
    for (const o of arrows) {
      const walk = o.walk;
      let dir;
      if (walk.length >= 2) {
        const a = walk[walk.length - 2], b = walk[walk.length - 1];
        dir = b.r < a.r ? 'up' : b.r > a.r ? 'down' : b.c < a.c ? 'left' : 'right';
      } else dir = DIR_NAMES[Math.floor(rng() * DIR_NAMES.length)];
      snakes.push(createSnake(nextId++, walk, dir));
    }
    const board = createBoard(rows, cols, snakes);
    if (!isSolvable(board)) continue;
    const startRemovable = removableArrows(board).length;
    if (snakes.length >= 3 && startRemovable >= snakes.length) continue;
    const difficulty = grade(board);
    return { id: opts.id || 'lvl', rows, cols, arrows: snakes, difficulty,
             optimalMoves: snakes.length, seed: opts.seed >>> 0 };
  }
  return null;
}

const SPECS = L.SPECS;
function buildLevelX(index, decay) {
  const spec = index <= SPECS.length ? SPECS[index - 1] : SPECS[SPECS.length - 1];
  let lvl = null;
  for (let s = 0; s < 50 && !lvl; s++) {
    lvl = genLevel({ id: 'lvl-' + index, rows: spec.rows, cols: spec.cols,
      minLen: spec.minLen, maxLen: spec.maxLen, seed: 1000 * index + s }, decay);
  }
  return lvl;
}

// validate replica (decay=false) === engine.generateLevel
function eqArrows(a, b) {
  if (!a || !b || a.arrows.length !== b.arrows.length) return false;
  return JSON.stringify(a.arrows.map(x => [x.cells, x.dir])) === JSON.stringify(b.arrows.map(x => [x.cells, x.dir]));
}
let vOk = 0, vTot = 0;
for (let i = 1; i <= 40; i++) {
  const spec = i <= SPECS.length ? SPECS[i - 1] : SPECS[SPECS.length - 1];
  for (let s = 0; s < 3; s++) {
    const o = { id: 'v', rows: spec.rows, cols: spec.cols, minLen: spec.minLen, maxLen: spec.maxLen, seed: 1000 * i + s };
    vTot++;
    const a = genLevel(o, false), b = E.generateLevel(o);
    if ((a === null && b === null) || eqArrows(a, b)) vOk++; // both-null is a consistent match
  }
}
console.log('REPLICA VALIDATION (decay=false vs engine.generateLevel): ' + vOk + '/' + vTot + ' identical');
if (vOk !== vTot) { console.log('!! replica mismatch — aborting'); process.exit(1); }

function runInfo(cells) {
  // max straight run (cells) and terminal straight run (cells after final bend)
  if (cells.length === 1) return { maxRun: 1, termRun: 1 };
  const steps = [];
  for (let i = 1; i < cells.length; i++) steps.push([cells[i].r - cells[i - 1].r, cells[i].c - cells[i - 1].c]);
  let maxSteps = 1, cur = 1;
  for (let i = 1; i < steps.length; i++) {
    if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) cur++; else cur = 1;
    if (cur > maxSteps) maxSteps = cur;
  }
  let termSteps = 1;
  for (let i = steps.length - 1; i >= 1; i--) {
    if (steps[i][0] === steps[i - 1][0] && steps[i][1] === steps[i - 1][1]) termSteps++; else break;
  }
  return { maxRun: maxSteps + 1, termRun: termSteps + 1 };
}

function run(decay) {
  const a = { boards: 0, snakes: 0, cellsum: 0, longest: 0, termSum: 0, maxRunSum: 0,
              over6: 0, over8: 0, bboxSum: 0, boardsSolvable: 0, diff: {} };
  for (let i = 1; i <= 500; i++) {
    const lvl = buildLevelX(i, decay);
    if (!lvl) continue;
    a.boards++;
    const board = createBoard(lvl.rows, lvl.cols, lvl.arrows);
    a.boardsSolvable += isSolvable(board) ? 1 : 0;
    a.diff[lvl.difficulty] = (a.diff[lvl.difficulty] || 0) + 1;
    for (const s of lvl.arrows) {
      const n = s.cells.length;
      a.snakes++; a.cellsum += n; if (n > a.longest) a.longest = n;
      const ri = runInfo(s.cells);
      a.termSum += ri.termRun; a.maxRunSum += ri.maxRun;
      if (ri.maxRun >= 6) a.over6++;
      if (ri.maxRun >= 8) a.over8++;
      let minR = 1e9, maxR = -1e9, minC = 1e9, maxC = -1e9;
      for (const p of s.cells) { minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r); minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c); }
      a.bboxSum += (maxR - minR + 1) + (maxC - minC + 1);
    }
  }
  return a;
}

const O = run(false), X = run(true);
function diffLine(a) { return [1,2,3,4,5].map(k => k + ':' + (100 * (a.diff[k] || 0) / a.boards).toFixed(1) + '%').join('  '); }
function red(o, x) { return o ? (100 * (o - x) / o).toFixed(1) + '%' : 'n/a'; }
console.log('\n=============== 500 boards each (buildLevel 1..500) ===============');
console.log('boards: orig=' + O.boards + ' exp=' + X.boards + ' | snakes: orig=' + O.snakes + ' exp=' + X.snakes);
console.log('\n1. AVG snake length:        orig=' + (O.cellsum / O.snakes).toFixed(3) + '  exp=' + (X.cellsum / X.snakes).toFixed(3));
console.log('2. LONGEST snake:           orig=' + O.longest + '  exp=' + X.longest);
console.log('3. AVG terminal straight:   orig=' + (O.termSum / O.snakes).toFixed(3) + '  exp=' + (X.termSum / X.snakes).toFixed(3));
console.log('4. OVERSIZED / long-arm snakes:');
console.log('   maxStraightRun>=6:  orig=' + O.over6 + ' (' + (100*O.over6/O.snakes).toFixed(2) + '%)  exp=' + X.over6 + ' (' + (100*X.over6/X.snakes).toFixed(2) + '%)  reduction=' + red(O.over6, X.over6));
console.log('   maxStraightRun>=8:  orig=' + O.over8 + ' (' + (100*O.over8/O.snakes).toFixed(2) + '%)  exp=' + X.over8 + ' (' + (100*X.over8/X.snakes).toFixed(2) + '%)  reduction=' + red(O.over8, X.over8));
console.log('   mean maxStraightRun: orig=' + (O.maxRunSum/O.snakes).toFixed(3) + '  exp=' + (X.maxRunSum/X.snakes).toFixed(3));
console.log('   mean bbox (w+h):     orig=' + (O.bboxSum/O.snakes).toFixed(3) + '  exp=' + (X.bboxSum/X.snakes).toFixed(3) + '  reduction=' + red(O.bboxSum/O.snakes, X.bboxSum/X.snakes));
console.log('5. DIFFICULTY (% boards):   orig  ' + diffLine(O));
console.log('                            exp   ' + diffLine(X));
console.log('6. SOLVABILITY:             orig=' + O.boardsSolvable + '/' + O.boards + '  exp=' + X.boardsSolvable + '/' + X.boards);
