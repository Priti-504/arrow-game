/* TEMPORARY analysis — does NOT modify engine.js or any production code.
 * Tests the proposed cavity rule (directional ray from head into OWN body)
 * against the 3 spec examples, and measures rejection rate over 1000 boards. */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');
const { DIRS } = E;

// ---- PROPOSED VALIDATION (the whole thing) --------------------------------
// A snake is INVALID iff the straight ray from its head, in its exit
// direction, hits one of the snake's OWN cells before leaving the board.
// (Reaches the edge => terminates toward open space => VALID.)
function headTerminatesInCavity(snake, rows, cols) {
  const own = new Set(snake.cells.map(p => p.r + ',' + p.c));
  const { dr, dc } = DIRS[snake.dir];
  let r = snake.row + dr, c = snake.col + dc;
  while (r >= 0 && r < rows && c >= 0 && c < cols) {
    if (own.has(r + ',' + c)) return true;   // walled in by itself
    r += dr; c += dc;
  }
  return false;                              // ray escaped to the edge
}

// ---- Verify against the 3 spec examples -----------------------------------
// Build each example as an explicit snake (cells tail->head, dir = head exit).
function snake(cells, dir) {
  return { cells, dir, row: cells[cells.length - 1].r, col: cells[cells.length - 1].c };
}
const P = (r, c) => ({ r, c });

// INVALID #1: rectangle loop, head parked inside pointing DOWN at bottom wall.
// 5x6 grid. Body = full border of rows0..3 cols0..5; head at (2,3) 'down'.
(function () {
  const cells = [];
  for (let c = 0; c <= 5; c++) cells.push(P(0, c));      // top
  for (let r = 1; r <= 3; r++) cells.push(P(r, 5));      // right
  for (let c = 4; c >= 0; c--) cells.push(P(3, c));      // bottom
  cells.push(P(2, 0), P(1, 0));                          // left back up
  cells.push(P(2, 3));                                   // head inside
  const s = snake(cells, 'down');
  console.log('EX1 rectangle, head inside pointing down  -> INVALID? ',
    headTerminatesInCavity(s, 5, 6));
})();

// INVALID #2: small pocket, head pointing into it (hits far wall).
//   # # #
//   # v .
//   # # #     head at (1,1) 'down' -> hits (2,1) own body
(function () {
  const cells = [P(0,0),P(0,1),P(0,2),P(1,2),P(2,2),P(2,1),P(2,0),P(1,0),P(1,1)];
  const s = snake(cells, 'down');
  console.log('EX2 pocket, head into pocket              -> INVALID? ',
    headTerminatesInCavity(s, 3, 3));
})();

// VALID: C opening right, head at top-right pointing RIGHT toward the edge.
//   > . .        (head at (0,0) pointing right, body goes down then along bottom)
//   # . .
//   # # #
(function () {
  const cells = [P(2,0),P(1,0),P(0,0)];                  // build up left col
  // extend head to the right end so it clearly exits right:
  const cells2 = [P(2,2),P(2,1),P(2,0),P(1,0),P(0,0),P(0,1),P(0,2)];
  const s = snake(cells2, 'right');
  console.log('EX3 C open right, head exits right        -> VALID?   ',
    !headTerminatesInCavity(s, 3, 3));
})();

// ---- Measure rejection rate over 1000 boards ------------------------------
let total = 0, rejected = 0;
let byLen = {}, rejByLen = {};
for (let i = 1; i <= 1000; i++) {
  const lvl = L.buildLevel(i);
  if (!lvl) continue;
  for (const a of lvl.arrows) {
    total++;
    const len = a.cells.length;
    byLen[len] = (byLen[len] || 0) + 1;
    if (headTerminatesInCavity(a, lvl.rows, lvl.cols)) {
      rejected++;
      rejByLen[len] = (rejByLen[len] || 0) + 1;
    }
  }
}
console.log('\nOver 1000 boards:');
console.log('  snakes total : ' + total);
console.log('  would reject : ' + rejected + '  (' + (100*rejected/total).toFixed(2) + '% of snakes)');
console.log('\n  rejection by snake length:');
Object.keys(byLen).map(Number).sort((a,b)=>a-b).forEach(len => {
  const r = rejByLen[len] || 0, n = byLen[len];
  console.log('    len ' + String(len).padStart(2) + ': ' + String(r).padStart(4) + ' / ' +
    String(n).padStart(5) + '  (' + (100*r/n).toFixed(1) + '%)');
});
