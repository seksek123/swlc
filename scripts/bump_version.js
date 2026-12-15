/**
 * scripts/bump_version.js
 * Base-10 carry version bumper for yacht-race-game.
 *
 * Versioning policy:
 *  - Starts from 0.0.1
 *  - Each update increments the last digit by 1
 *  - Whenever a segment reaches >= 10, it resets to 0 and carries +1 to the segment on its left
 *    (e.g. 0.0.1 -> 0.0.2, 0.0.9 -> 0.1.0, 0.9.9 -> 1.0.0)
 *
 * Usage:
 *   node scripts/bump_version.js [--dry-run]
 */

const fs = require('fs');
const path = require('path');

function bumpVersion(versionStr) {
  const m = String(versionStr || '').trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) {
    throw new Error(`Invalid version string: '${versionStr}' (expected major.minor.patch)`);
  }
  let major = parseInt(m[1], 10);
  let minor = parseInt(m[2], 10);
  let patch = parseInt(m[3], 10) + 1;

  if (patch >= 10) {
    patch = 0;
    minor += 1;
  }
  if (minor >= 10) {
    minor = 0;
    major += 1;
  }
  return `${major}.${minor}.${patch}`;
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const root = path.resolve(__dirname, '..');
  const pkgPath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const oldVer = pkg.version;
  const newVer = bumpVersion(oldVer);

  console.log(`[Version] ${oldVer} -> ${newVer}${dryRun ? ' (dry-run)' : ''}`);
  if (dryRun) return;

  pkg.version = newVer;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = newVer;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = newVer;
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  }
}

if (require.main === module) {
  main();
}

module.exports = { bumpVersion };
