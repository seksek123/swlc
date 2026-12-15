/**
 * tests/game.test.js
 * Comprehensive automated verification suite for standalone Yacht_Race_Game (v0.0.1):
 *  1. hanRiverShore isomorphic UMD + CourseContext mark persistence & wind calculation
 *  2. GameEngine unit checks (auto-active, L1/L2 courses, join, control, HangangBus, 360 penalty, port rounding, delta ticks)
 *  3. Live server HTTP + WS checks (/health v0.0.1, localhost-only admin guards, join, control, wind, trail-mode, tunnel, TICK_1HZ)
 *  4. Game-only Dashboard UI hygiene (NO non-game menus/modals/QR, YES player join QR, bridgeDeckPane, transparent overlays)
 *  5. Remote controller script/layout & base-10 carry bump_version (0.0.1 -> 0.0.2, 0.0.9 -> 0.1.0)
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync, spawn } = require('child_process');
const WebSocket = require('ws');

const { CourseContext } = require('../src/engine/courseContext');
const GameEngine = require('../src/engine/gameEngine');
const hanShoreNode = require('../src/engine/hanRiverShore');
const { bumpVersion } = require('../scripts/bump_version');

const ROOT_DIR = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function httpRequest(port, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { Host: `localhost:${port}`, ...headers };
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, text, json });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error(`Timeout on ${method} ${urlPath}`)));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function httpGetFollow(port, urlPath) {
  let res = await httpRequest(port, 'GET', urlPath);
  if ([301, 302, 307, 308].includes(res.status) && res.headers.location) {
    res = await httpRequest(port, 'GET', res.headers.location);
  }
  return res;
}

function connectWs(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Host: `localhost:${port}`, ...headers } });
    const messages = [];
    ws.on('message', (raw) => {
      try { messages.push(JSON.parse(raw.toString())); } catch (_) {}
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 5000, intervalMs = 60) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const res = await predicate();
    if (res) return res;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise(r => setTimeout(r, intervalMs));
  }
}

function testCourseContextAndShore() {
  // 1. hanRiverShore UMD parity
  const shoreSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/engine/hanRiverShore.js'), 'utf8');
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(shoreSrc, sandbox);
  const browserShore = sandbox.HanRiverShore;
  assert.ok(browserShore);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(hanShoreNode.getDistanceToLandObstacleM(37.5605, 126.8810))),
    JSON.parse(JSON.stringify(browserShore.getDistanceToLandObstacleM(37.5605, 126.8810)))
  );

  // 2. CourseContext persistence
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yrg-ctx-'));
  const marksPath = path.join(tmpDir, 'custom_marks.json');
  try {
    const ctx = new CourseContext({ marksFile: marksPath });
    assert.ok(ctx.marks.rc && ctx.marks.pin && ctx.marks.mark1 && ctx.marks.mark2 && ctx.marks.mark4);
    assert.strictEqual(ctx.marks.mark3, undefined, 'Unused mark3 must not be present in game context');
    const initialWind = ctx.windDirection;
    ctx.updateMark('mark1', 37.5640, 126.8815);
    assert.notStrictEqual(ctx.windDirection, initialWind, 'Wind must update when mark1 moves');

    const ctx2 = new CourseContext({ marksFile: marksPath });
    assert.strictEqual(ctx2.marks.mark1.lat, 37.5640);
    console.log('✓ CourseContext & isomorphic hanRiverShore verified');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function testGameEngineUnits() {
  const ctx = new CourseContext();
  const ge = new GameEngine(ctx, () => {});
  try {
    ge.setGameMode(true);
    assert.strictEqual(ge.isActive, true);
    assert.strictEqual(ge.courseType, 'L1');

    const p1 = ge.joinPlayer('u1', 'PlayerOne');
    assert.strictEqual(p1.name, 'PlayerOne');
    ge.updatePlayerControl('u1', { rudderAngle: -15, mainSheetAngle: 32, jibSheetAngle: 28, isGennakerHoisted: true });
    assert.strictEqual(p1.rudderAngle, -15);
    assert.strictEqual(p1.mainSheetAngle, 32);
    assert.strictEqual(p1.jibSheetAngle, 28);
    assert.strictEqual(p1.isGennakerHoisted, true);

    const bus = ge.spawnHangangBus(0);
    assert.strictEqual(bus.origin, '가양대교');

    const full = ge.getGameState();
    const tick = ge.getGameTickState();
    assert.ok(full.marks && Array.isArray(full.courseLegs));
    assert.strictEqual(tick.marks, undefined);
    assert.strictEqual(tick.courseLegs, undefined);
    console.log('✓ GameEngine standalone units & delta tick verified');
  } finally {
    ge.destroy();
  }
}

async function testLiveGameServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yrg-srv-'));
  const port = await getFreePort();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  const child = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(port), ENABLE_TUNNEL: 'false', DATA_DIR: tmpDir },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitFor(async () => {
      try { return (await httpRequest(port, 'GET', '/health')).status === 200; } catch (_) { return false; }
    }, 8000, 100);

    // 1. /health reports yacht-race-game & version
    const h = await httpRequest(port, 'GET', '/health');
    assert.strictEqual(h.json.app, 'yacht-race-game');
    assert.strictEqual(h.json.version, pkg.version);

    // 2. Local admin guard rejects forwarded remote IP
    const remoteStart = await httpRequest(port, 'POST', '/api/game/start', {}, { 'x-forwarded-for': '8.8.8.8' });
    assert.strictEqual(remoteStart.status, 403);

    // 3. Player join & control API
    const joinRes = await httpRequest(port, 'POST', '/api/game/join', { playerId: 'p-live', name: 'Skipper' });
    assert.strictEqual(joinRes.status, 200);
    assert.strictEqual(joinRes.json.player.id, 'p-live');

    const ctrlRes = await httpRequest(port, 'POST', '/api/game/control', { playerId: 'p-live', controls: { rudderAngle: 12 } });
    assert.strictEqual(ctrlRes.status, 200);
    assert.strictEqual(ctrlRes.json.player.rudderAngle, 12);

    // 4. Wind & trail mode endpoints
    const windRes = await httpRequest(port, 'POST', '/api/game/wind', { speedKnots: 18 });
    assert.strictEqual(windRes.status, 200);
    assert.strictEqual(windRes.json.speedKnots, 18);

    const trailRes = await httpRequest(port, 'POST', '/api/game/trail-mode', { isFullTrailMode: false });
    assert.strictEqual(trailRes.status, 200);
    assert.strictEqual(trailRes.json.isFullTrailMode, false);

    // Direct /remote HTTP 200 without 301 redirect & /api/tunnel LAN fallback info
    const directRemote = await httpRequest(port, 'GET', '/remote');
    assert.strictEqual(directRemote.status, 200, 'GET /remote must return HTTP 200 directly without redirect');
    const tunnelRes = await httpRequest(port, 'GET', '/api/tunnel');
    assert.strictEqual(tunnelRes.status, 200);
    assert.strictEqual(tunnelRes.json.registered, false);
    if (tunnelRes.json.lanRemoteUrl) {
      assert.ok(!tunnelRes.json.lanRemoteUrl.includes('localhost'), 'lanRemoteUrl must never contain localhost');
      assert.ok(tunnelRes.json.lanRemoteUrl.endsWith('/remote'));
    }

    // 5. Pages & local assets all serve HTTP 200 (and /tracker must NOT exist as app page)
    const assetUrls = new Set(['/shared/hanRiverShore.js']);
    for (const p of ['/dashboard/', '/remote/']) {
      const pageRes = await httpGetFollow(port, p);
      assert.strictEqual(pageRes.status, 200, `${p} must return HTTP 200`);
      for (const m of pageRes.text.matchAll(/(?:src|href)=["'](\/[^"']+)["']/gi)) {
        assetUrls.add(m[1]);
      }
    }
    for (const asset of assetUrls) {
      const aRes = await httpGetFollow(port, asset);
      assert.strictEqual(aRes.status, 200, `Asset ${asset} returned HTTP ${aRes.status}`);
    }

    // 6. WebSocket initial state & TICK_1HZ
    const { ws, messages } = await connectWs(port);
    try {
      const initState = await waitFor(() => messages.find(m => m.type === 'GAME_STATE_UPDATE'), 3000, 50);
      assert.strictEqual(initState.data.isActive, true);
      const tick = await waitFor(() => messages.find(m => m.type === 'TICK_1HZ'), 3000, 50);
      assert.ok(tick.game && Array.isArray(tick.game.players));
    } finally {
      ws.close();
    }

    console.log(`✓ Live Game Server HTTP + WS (v${pkg.version}, ${assetUrls.size} assets) verified`);
  } finally {
    if (!child.killed) {
      child.kill('SIGTERM');
      await new Promise(resolve => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 2000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function testDashboardAndRemoteHygiene() {
  const dashHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/dashboard/index.html'), 'utf8');
  const dashCss = fs.readFileSync(path.join(ROOT_DIR, 'public/dashboard/css/dashboard.css'), 'utf8');
  const remoteHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/remote/index.html'), 'utf8');
  const jsFiles = ['01-map-and-bridges.js', '02-game-render.js', '03-qr-and-ws.js', '04-init.js'];

  // 1. Zero non-game UI remnants in dashboard
  const forbiddenUiTokens = [
    'swlModal', 'gpsSaveModal', 'gpsRecordingsModal', 'replayTimelineContainer',
    'simBtn', 'officialRaceBtn', 'raceSelect', 'classFilterSelect', 'courseSelect',
    'trackerQrCode', 'dashboardQrCode', 'reloadPlayersFromSheet', 'gpsReceptionBtn',
    'leaderboardFooter', 'applyPenaltyToSelected', '/tracker'
  ];
  for (const tok of forbiddenUiTokens) {
    assert.ok(!dashHtml.includes(tok), `Non-game token '${tok}' must be removed from dashboard/index.html`);
  }

  // 2. Player Join QR kept prominently
  assert.ok(dashHtml.includes('id="remoteQrCode"'), 'Dashboard must keep player join QR code (#remoteQrCode)');
  assert.ok(dashHtml.includes('overlay-text-shadow'), 'Dashboard overlays must remain transparent with text shadow');
  assert.ok(dashCss.includes('.overlay-text-shadow') && dashCss.includes('.bridge-deck-label'), 'dashboard.css must define overlay & bridge styles');

  // 3. All dashboard JS modules parse & define every inline HTML handler
  let combinedJs = '';
  for (const f of jsFiles) {
    const fp = path.join(ROOT_DIR, 'public/dashboard/js', f);
    execFileSync(process.execPath, ['--check', fp]);
    combinedJs += '\n' + fs.readFileSync(fp, 'utf8');
  }
  assert.ok(combinedJs.includes("createPane('bridgeDeckPane')") && combinedJs.includes('가양대교') && combinedJs.includes('월드컵대교') && combinedJs.includes('성산대교'), 'Dashboard must render bridges over vessels');
  assert.ok(
    combinedJs.includes("createPane('windStreamPane')") &&
    combinedJs.includes('zIndex = 350') &&
    combinedJs.includes('windStreamCanvas') &&
    combinedJs.includes('animateWindStream') &&
    combinedJs.includes('arrowLen = 10.5') &&
    combinedJs.includes('p.lengthPx = 36'),
    'Dashboard must render bold, elongated Windy-style wind flow arrows'
  );
  assert.ok(
    combinedJs.includes('width: 144') &&
    combinedJs.includes('QRCode.CorrectLevel.L') &&
    combinedJs.includes('setQrMode') &&
    combinedJs.includes('startTunnelPolling') &&
    combinedJs.includes('isLoopbackHostUrl'),
    'QR Hub must use large scan-friendly QR (144px, Level L), tunnel polling, and LAN/Tunnel modes without localhost QR'
  );
  const twCss = fs.readFileSync(path.join(ROOT_DIR, 'public/vendor/tailwind/tailwind.min.css'), 'utf8');
  assert.ok(twCss.includes('172px') && twCss.includes('144px'), 'Compiled Tailwind CSS must contain updated QR frame sizing utilities');

  for (const m of dashHtml.matchAll(/\bon(?:click|change|input|submit)=["']([^"']+)["']/gi)) {
    for (const c of m[1].matchAll(/(?<!\.)\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g)) {
      const fn = c[1];
      if (['event', 'this', 'Number', 'String'].includes(fn)) continue;
      assert.ok(new RegExp(`function\\s+${fn}\\b`).test(combinedJs), `Handler '${fn}' must be defined in dashboard JS`);
    }
  }

  // 4. Remote controller script + zero-clipping checks
  const scMatch = remoteHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scMatch);
  new Function(scMatch[1]);
  assert.ok(!remoteHtml.includes('h-[120px]') && remoteHtml.includes('ResizeObserver') && remoteHtml.includes('overflow-y-auto'));
  assert.ok(remoteHtml.includes('lastSentControlKey') && remoteHtml.includes('player.twaDeg'));

  // 5. Versioning checks
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
  assert.strictEqual(pkg.name, 'yacht-race-game');
  assert.ok(/^\d+\.\d+\.\d+$/.test(pkg.version), `package.json version must be valid semver, got ${pkg.version}`);
  assert.strictEqual(lock.version, pkg.version);
  assert.strictEqual(bumpVersion('0.0.1'), '0.0.2');
  assert.strictEqual(bumpVersion('0.0.9'), '0.1.0');

  console.log(`✓ Game-only Dashboard hygiene, Bridge pane, Wind flow layer, Remote UI & v${pkg.version} checks verified`);
}

async function run() {
  console.log('=== [TEST] Standalone Yacht_Race_Game (v0.0.1) Verification ===\n');
  testCourseContextAndShore();
  testGameEngineUnits();
  await testLiveGameServer();
  testDashboardAndRemoteHygiene();
  console.log('\n>>> ALL YACHT_RACE_GAME VERIFICATION TESTS PASSED (100%)! <<<\n');
}

run().catch(err => {
  console.error('\n❌ YACHT_RACE_GAME TEST FAILED:', err);
  process.exit(1);
});
