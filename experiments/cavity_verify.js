/* Verify the LIVE modified engine: after the per-walk retry, how many final
 * snakes still terminate into their own cavity, and are all boards still
 * solvable? Uses engine.headTerminatesInCavity on each snake's cells. */
const E = require('../assets/www/js/engine.js');
const L = require('../assets/www/js/levels.js');

let total = 0, cavity = 0, boards = 0, unsolvable = 0, fallbackish = 0;
for (let i = 1; i <= 1000; i++) {
  const lvl = L.buildLevel(i);
  if (!lvl) continue;
  boards++;
  const board = E.createBoard(lvl.rows, lvl.cols, lvl.arrows);
  if (!E.isSolvable(board)) unsolvable++;
  for (const a of lvl.arrows) {
    total++;
    if (E.headTerminatesInCavity(a.cells, lvl.rows, lvl.cols)) cavity++;
  }
}
console.log('boards          : ' + boards);
console.log('snakes total    : ' + total);
console.log('cavity snakes   : ' + cavity + '  (' + (100*cavity/total).toFixed(3) + '%)');
console.log('unsolvable brds : ' + unsolvable);
