/**
 * tests/run_all.js
 * Sequential test runner for Yacht_Race_Game
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const suites = [
  path.join(ROOT, 'src/engine/lineCrossing.test.js'),
  path.join(ROOT, 'tests/game.test.js')
];

for (const suite of suites) {
  execFileSync(process.execPath, [suite], { stdio: 'inherit', cwd: ROOT });
}
