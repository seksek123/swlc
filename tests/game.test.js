/**
 * tests/game.test.js
 * Comprehensive automated verification suite for standalone swlc (Yacht Race Game):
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

const { getDistanceMeters, getBearing, checkLineCrossing } = require('../src/engine/lineCrossing');
const { CourseContext } = require('../src/engine/courseContext');
const GameEngine = require('../src/engine/gameEngine');
const hanShoreNode = require('../src/engine/hanRiverShore');
const {
  checkBoatMarkVisualCollision,
  checkBoatBoatVisualCollision,
  adjudicateBoatCollision
} = require('../src/engine/worldSailingRules');
const { generateRaceBriefing } = require('../src/engine/coachBriefing');
const { computeDemoAutopilotControls } = require('../src/engine/demoAutopilot');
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
    assert.strictEqual(ctx.isFullTrailMode, false, 'Default trail mode must be OFF on startup');
    assert.ok(ctx.marks.rc && ctx.marks.pin && ctx.marks.mark1 && ctx.marks.mark2 && ctx.marks.mark4);
    assert.strictEqual(ctx.marks.mark3, undefined, 'Unused mark3 must not be present in game context');
    const initialWind = ctx.windDirection;
    ctx.updateMark('mark1', 37.5640, 126.8815);
    assert.notStrictEqual(ctx.windDirection, initialWind, 'Wind must update when mark1 moves');

    const ctx2 = new CourseContext({ marksFile: marksPath });
    assert.strictEqual(ctx2.marks.mark1.lat, 37.5640);

    // 3. Rigid course rotation via compass across 8 directions + Han River safety + reset
    const rotCtx = new CourseContext();
    const baseRcPinDist = getDistanceMeters(rotCtx.marks.rc.lat, rotCtx.marks.rc.lon, rotCtx.marks.pin.lat, rotCtx.marks.pin.lon);
    const baseM1M4Dist = getDistanceMeters(rotCtx.marks.mark1.lat, rotCtx.marks.mark1.lon, rotCtx.marks.mark4.lat, rotCtx.marks.mark4.lon);
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 317.2]) {
      const rotated = rotCtx.rotateCourse(deg, { persist: false });
      assert.ok(rotated && rotated.marks);
      const actualBearing = rotCtx.calculateWindDirection();
      const diff = Math.abs(((actualBearing - deg + 540) % 360) - 180);
      assert.ok(diff <= 0.35, `Rotated bearing for ${deg}° must match within 0.35° (got ${actualBearing}°)`);
      const rcPinDist = getDistanceMeters(rotCtx.marks.rc.lat, rotCtx.marks.rc.lon, rotCtx.marks.pin.lat, rotCtx.marks.pin.lon);
      const m1M4Dist = getDistanceMeters(rotCtx.marks.mark1.lat, rotCtx.marks.mark1.lon, rotCtx.marks.mark4.lat, rotCtx.marks.mark4.lon);
      assert.ok(Math.abs(rcPinDist - baseRcPinDist) <= 1.0, `RC-Pin width must stay rigid at ${deg}°`);
      assert.ok(Math.abs(m1M4Dist - baseM1M4Dist) <= 1.0, `M1-M4 course length must stay rigid at ${deg}°`);
      for (const k of ['rc', 'pin', 'mark1', 'mark2', 'mark4']) {
        const obs = hanShoreNode.getDistanceToLandObstacleM(rotCtx.marks[k].lat, rotCtx.marks[k].lon);
        assert.ok(obs.distM >= 55.0, `Rotated mark ${k} at ${deg}° must stay in safe water (>=55m), got ${obs.distM.toFixed(1)}m (${obs.name})`);
      }
    }
    const baseDefaultM1Lat = new CourseContext().marks.mark1.lat;
    rotCtx.resetDefaultMarks();
    assert.strictEqual(rotCtx.marks.mark1.lat, baseDefaultM1Lat, 'resetDefaultMarks must restore exact default coordinates');

    console.log('✓ CourseContext rotation (360° river-safe rigid transform) & isomorphic hanRiverShore verified');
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
    env: { ...process.env, PORT: String(port), ENABLE_TUNNEL: 'false', DATA_DIR: tmpDir, ADMIN_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitFor(async () => {
      try { return (await httpRequest(port, 'GET', '/health')).status === 200; } catch (_) { return false; }
    }, 8000, 100);

    // 1. /health reports swlc & version
    const h = await httpRequest(port, 'GET', '/health');
    assert.strictEqual(h.json.app, 'swlc');
    assert.strictEqual(h.json.version, pkg.version);

    // 2. Local admin guard rejects forwarded remote IP & /api/admin/status reports mode
    const localAdminStatus = await httpRequest(port, 'GET', '/api/admin/status');
    assert.strictEqual(localAdminStatus.status, 200);
    assert.strictEqual(localAdminStatus.json.isLocal, true);
    assert.strictEqual(localAdminStatus.json.isAdmin, true);
    assert.strictEqual(localAdminStatus.json.adminKeyEnabled, false);

    const remoteAdminStatus = await httpRequest(port, 'GET', '/api/admin/status', null, { 'x-forwarded-for': '8.8.8.8' });
    assert.strictEqual(remoteAdminStatus.status, 200);
    assert.strictEqual(remoteAdminStatus.json.isLocal, false);
    assert.strictEqual(remoteAdminStatus.json.isAdmin, false);
    assert.strictEqual(remoteAdminStatus.json.adminKeyEnabled, false);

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

    const initTrailRes = await httpRequest(port, 'GET', '/api/game/trail-mode');
    assert.strictEqual(initTrailRes.status, 200);
    assert.strictEqual(initTrailRes.json.isFullTrailMode, false, 'Server must boot with trail mode OFF by default');

    const trailRes = await httpRequest(port, 'POST', '/api/game/trail-mode', { isFullTrailMode: true });
    assert.strictEqual(trailRes.status, 200);
    assert.strictEqual(trailRes.json.isFullTrailMode, true);

    // 4a. Compass course-direction rotation REST API & player alignment
    const rotRemoteDenied = await httpRequest(port, 'POST', '/api/game/course-direction', { directionDeg: 90 }, { 'x-forwarded-for': '8.8.8.8' });
    assert.strictEqual(rotRemoteDenied.status, 403);

    const rot90 = await httpRequest(port, 'POST', '/api/game/course-direction', { directionDeg: 90 });
    assert.strictEqual(rot90.status, 200);
    assert.ok(Math.abs(((rot90.json.windDirection - 90 + 540) % 360) - 180) <= 0.5, `Expected ~90° windDirection, got ${rot90.json.windDirection}`);
    const stAfterRot = await httpRequest(port, 'GET', '/api/game/state');
    const pLiveAfterRot = stAfterRot.json.players.find(p => p.id === 'p-live');
    assert.ok(pLiveAfterRot && Math.abs(((pLiveAfterRot.heading - 90 + 540) % 360) - 180) <= 2, 'Waiting boat heading must rotate with course');

    const rotReset = await httpRequest(port, 'POST', '/api/game/course-direction', { resetDefault: true });
    assert.strictEqual(rotReset.status, 200);
    assert.ok(Math.abs(((rotReset.json.windDirection - 317.2 + 540) % 360) - 180) <= 0.5);

    // 4b. Post-race/live Coach Briefing endpoint
    const briefRes = await httpRequest(port, 'GET', '/api/game/briefing');
    assert.strictEqual(briefRes.status, 200, 'GET /api/game/briefing must return HTTP 200');
    assert.strictEqual(briefRes.json.success, true);
    assert.ok(briefRes.json.briefing && Array.isArray(briefRes.json.briefing.boats), 'Briefing must include boats array');
    assert.ok(briefRes.json.briefing.boats.some(b => b.playerId === 'p-live'));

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
      const cacheHdr = (pageRes.headers['cache-control'] || '').toLowerCase();
      assert.ok(cacheHdr.includes('no-cache'), `${p} must return no-cache Cache-Control header, got '${cacheHdr}'`);
      for (const m of pageRes.text.matchAll(/(?:src|href)=["'](\/[^"']+)["']/gi)) {
        assetUrls.add(m[1]);
      }
    }
    for (const asset of assetUrls) {
      const aRes = await httpGetFollow(port, asset);
      assert.strictEqual(aRes.status, 200, `Asset ${asset} returned HTTP ${aRes.status}`);
    }

    // 6. WebSocket initial SERVER_VERSION, state & TICK_1HZ
    const { ws, messages } = await connectWs(port);
    try {
      const verMsg = await waitFor(() => messages.find(m => m.type === 'SERVER_VERSION'), 3000, 50);
      assert.strictEqual(verMsg.data.version, pkg.version, 'WS must emit SERVER_VERSION matching package.json');
      const initState = await waitFor(() => messages.find(m => m.type === 'GAME_STATE_UPDATE'), 3000, 50);
      assert.strictEqual(initState.data.isActive, true);
      const tick = await waitFor(() => messages.find(m => m.type === 'TICK_1HZ'), 3000, 50);
      assert.ok(tick.game && Array.isArray(tick.game.players));
    } finally {
      ws.close();
    }

    // 7. Live Demo Mode REST API (/api/game/demo/start, /api/game/control, /api/game/demo/stop)
    const demoStart = await httpRequest(port, 'POST', '/api/game/demo/start', { countdownSeconds: 6 });
    assert.strictEqual(demoStart.status, 200);
    assert.strictEqual(demoStart.json.isDemoMode, true);
    assert.strictEqual(demoStart.json.demoHeroId, 'demo_hero');
    assert.strictEqual(demoStart.json.state.courseType, 'L1');
    assert.strictEqual(demoStart.json.state.players.length, 3);
    const liveHero = demoStart.json.state.players.find(p => p.id === 'demo_hero');
    const liveAi1 = demoStart.json.state.players.find(p => p.id === 'demo_ai_1');
    const liveAi2 = demoStart.json.state.players.find(p => p.id === 'demo_ai_2');
    assert.ok(liveHero && liveHero.isDemoHero && !liveHero.isDemoGhost);
    assert.ok(liveAi1 && liveAi1.isDemoGhost && !liveAi1.isDemoHero);
    assert.ok(liveAi2 && liveAi2.isDemoGhost && !liveAi2.isDemoHero);

    const heroCtrlRes = await httpRequest(port, 'POST', '/api/game/control', {
      playerId: 'demo_hero',
      controls: { rudderAngle: -18, mainSheetAngle: 22, jibSheetAngle: 18, isGennakerHoisted: false }
    });
    assert.strictEqual(heroCtrlRes.status, 200);

    const demoStop = await httpRequest(port, 'POST', '/api/game/demo/stop', {});
    assert.strictEqual(demoStop.status, 200);
    assert.strictEqual(demoStop.json.isDemoMode, false);
    assert.strictEqual(demoStop.json.state.players.length, 0);

    console.log(`✓ Live Game Server HTTP + WS + Demo API (v${pkg.version}, ${assetUrls.size} assets) verified`);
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

async function testAdminKeyAuthServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yrg-auth-'));
  const port = await getFreePort();
  const ADMIN_SECRET = 'swlc-2026-pin';
  const remoteHeaders = { 'x-forwarded-for': '8.8.8.8' };

  const child = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(port), ENABLE_TUNNEL: 'false', DATA_DIR: tmpDir, ADMIN_KEY: ADMIN_SECRET },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    await waitFor(async () => {
      try { return (await httpRequest(port, 'GET', '/health')).status === 200; } catch (_) { return false; }
    }, 8000, 100);

    // 1. Localhost works identically with zero PIN required even when ADMIN_KEY is configured
    const localSt = await httpRequest(port, 'GET', '/api/admin/status');
    assert.strictEqual(localSt.status, 200);
    assert.strictEqual(localSt.json.isLocal, true);
    assert.strictEqual(localSt.json.isAdmin, true);
    assert.strictEqual(localSt.json.adminKeyEnabled, true);

    const localWind = await httpRequest(port, 'POST', '/api/game/wind', { speedKnots: 15 });
    assert.strictEqual(localWind.status, 200);
    assert.strictEqual(localWind.json.speedKnots, 15);

    // 2. Remote request without key is blocked
    const remNoKeySt = await httpRequest(port, 'GET', '/api/admin/status', null, remoteHeaders);
    assert.strictEqual(remNoKeySt.status, 200);
    assert.strictEqual(remNoKeySt.json.isLocal, false);
    assert.strictEqual(remNoKeySt.json.isAdmin, false);
    assert.strictEqual(remNoKeySt.json.adminKeyEnabled, true);

    const remStartNoKey = await httpRequest(port, 'POST', '/api/game/start', {}, remoteHeaders);
    assert.strictEqual(remStartNoKey.status, 403);
    assert.strictEqual(remStartNoKey.json.adminKeyEnabled, true);

    // 3. Remote request with wrong key fails verification and stays blocked
    const remVerifyWrong = await httpRequest(port, 'POST', '/api/admin/verify', { adminKey: 'wrong-key' }, remoteHeaders);
    assert.strictEqual(remVerifyWrong.status, 403);
    assert.strictEqual(remVerifyWrong.json.isAdmin, false);

    const remStartWrong = await httpRequest(port, 'POST', '/api/game/start', {}, { ...remoteHeaders, 'x-admin-key': 'wrong-key' });
    assert.strictEqual(remStartWrong.status, 403);

    // 4. Remote request with valid ADMIN_KEY passes verify, status, and all admin routes
    const remVerifyOk = await httpRequest(port, 'POST', '/api/admin/verify', { adminKey: ADMIN_SECRET }, remoteHeaders);
    assert.strictEqual(remVerifyOk.status, 200);
    assert.strictEqual(remVerifyOk.json.isAdmin, true);

    const remAuthHeaders = { ...remoteHeaders, 'x-admin-key': ADMIN_SECRET };
    const remOkSt = await httpRequest(port, 'GET', '/api/admin/status', null, remAuthHeaders);
    assert.strictEqual(remOkSt.status, 200);
    assert.strictEqual(remOkSt.json.isLocal, false);
    assert.strictEqual(remOkSt.json.isAdmin, true);

    const remWind = await httpRequest(port, 'POST', '/api/game/wind', { speedKnots: 12 }, remAuthHeaders);
    assert.strictEqual(remWind.status, 200);
    assert.strictEqual(remWind.json.speedKnots, 12);

    const remCourse = await httpRequest(port, 'POST', '/api/game/course', { courseType: 'L2' }, remAuthHeaders);
    assert.strictEqual(remCourse.status, 200);
    assert.strictEqual(remCourse.json.courseType, 'L2');

    const remDemoStart = await httpRequest(port, 'POST', '/api/game/demo/start', { countdownSeconds: 6 }, remAuthHeaders);
    assert.strictEqual(remDemoStart.status, 200);
    assert.strictEqual(remDemoStart.json.isDemoMode, true);

    const remDemoStop = await httpRequest(port, 'POST', '/api/game/demo/stop', {}, remAuthHeaders);
    assert.strictEqual(remDemoStop.status, 200);
    assert.strictEqual(remDemoStop.json.isDemoMode, false);

    const remRotOk = await httpRequest(port, 'POST', '/api/game/course-direction', { directionDeg: 45 }, remAuthHeaders);
    assert.strictEqual(remRotOk.status, 200);
    assert.ok(Math.abs(((remRotOk.json.windDirection - 45 + 540) % 360) - 180) <= 0.5);
    await httpRequest(port, 'POST', '/api/game/course-direction', { resetDefault: true }, remAuthHeaders);

    // 5. Remote WebSocket ADMIN_AUTH handshake & admin command authorization
    const { ws, messages } = await connectWs(port, remoteHeaders);
    try {
      await waitFor(() => messages.find(m => m.type === 'GAME_STATE_UPDATE'), 3000, 50);

      // Unauthenticated WS GAME_START -> ERROR
      messages.length = 0;
      ws.send(JSON.stringify({ type: 'GAME_START' }));
      const errMsg = await waitFor(() => messages.find(m => m.type === 'ERROR'), 3000, 50);
      assert.ok(errMsg.message);

      // Wrong key ADMIN_AUTH -> isAdmin: false
      messages.length = 0;
      ws.send(JSON.stringify({ type: 'ADMIN_AUTH', adminKey: 'bad' }));
      const badAuthRes = await waitFor(() => messages.find(m => m.type === 'ADMIN_AUTH_RESULT'), 3000, 50);
      assert.strictEqual(badAuthRes.data.isAdmin, false);

      // Valid key ADMIN_AUTH -> isAdmin: true
      messages.length = 0;
      ws.send(JSON.stringify({ type: 'ADMIN_AUTH', adminKey: ADMIN_SECRET }));
      const okAuthRes = await waitFor(() => messages.find(m => m.type === 'ADMIN_AUTH_RESULT'), 3000, 50);
      assert.strictEqual(okAuthRes.data.isAdmin, true);

      // Authenticated WS GAME_START -> COUNTDOWN_30S, reject rotation while active, then GAME_STOP -> STOPPED
      ws.send(JSON.stringify({ type: 'GAME_START' }));
      await waitFor(async () => (await httpRequest(port, 'GET', '/health')).json.gameStatus === 'COUNTDOWN_30S', 3000, 50);

      const activeRotErr = await httpRequest(port, 'POST', '/api/game/course-direction', { directionDeg: 180 }, remAuthHeaders);
      assert.strictEqual(activeRotErr.status, 400);
      assert.strictEqual(activeRotErr.json.error, 'RACE_ACTIVE');

      ws.send(JSON.stringify({ type: 'GAME_STOP' }));
      await waitFor(async () => (await httpRequest(port, 'GET', '/health')).json.gameStatus === 'STOPPED', 3000, 50);
    } finally {
      ws.close();
    }

    console.log('✓ ADMIN_KEY remote operator REST + WebSocket auth (and localhost zero-PIN parity) verified');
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

function movePointMeters(lat, lon, bearingDeg, distM) {
  const rad = (bearingDeg * Math.PI) / 180;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  return {
    lat: lat + (distM * Math.cos(rad)) / 111000,
    lon: lon + (distM * Math.sin(rad)) / (111000 * cosLat)
  };
}

function testCoursesAndHangangBus() {
  const expectedTargets = {
    L1: ['START', 'MARK1', 'MARK2', 'MARK4', 'MARK1', 'MARK2', 'FINISH'],
    L2: ['START', 'MARK1', 'MARK2', 'MARK4', 'MARK1', 'MARK2', 'MARK4', 'MARK1', 'MARK2', 'FINISH']
  };
  const expectedMarkOrder = {
    L1: ['mark1', 'mark2', 'mark4', 'mark1', 'mark2'],
    L2: ['mark1', 'mark2', 'mark4', 'mark1', 'mark2', 'mark4', 'mark1', 'mark2']
  };

  for (const courseCode of ['L1', 'L2']) {
    const ctx = new CourseContext();
    const ge = new GameEngine(ctx, () => {});
    try {
      ge.setGameMode(true);
      ge.setCourseType(courseCode);

      const state = ge.getGameState();
      assert.deepStrictEqual(
        state.courseLegs.map(l => l.target),
        expectedTargets[courseCode],
        `${courseCode} course legs must match expected sequence`
      );

      const p = ge.joinPlayer(`p-${courseCode}`, `Tester-${courseCode}`);
      ge.status = 'RACING';
      ge.startTime = Date.now() - 1000;
      p.status = 'RACING';

      // Cross start line from pre-start side toward M1 -> advances Leg 1 -> Leg 2
      const rc = ctx.marks.rc;
      const pin = ctx.marks.pin;
      const m1 = ctx.marks.mark1;
      const midLat = (rc.lat + pin.lat) / 2;
      const midLon = (rc.lon + pin.lon) / 2;
      const toM1Brg = getBearing(midLat, midLon, m1.lat, m1.lon);
      const preStart = movePointMeters(midLat, midLon, (toM1Brg + 180) % 360, 20);
      const postStart = movePointMeters(midLat, midLon, toM1Brg, 20);
      p.heading = Math.round(toM1Brg);
      p.lat = postStart.lat;
      p.lon = postStart.lon;
      ge.evaluateGameRules(p, { lat: preStart.lat, lon: preStart.lon, time: 100 }, { lat: postStart.lat, lon: postStart.lon, time: 200 });
      assert.strictEqual(p.leg, 2, `${courseCode}: forward start crossing must advance to Leg 2`);
      assert.strictEqual(p.hasPassedStart, true);

      // Simulate full sequential port-side rounding of every required mark
      const marks = expectedMarkOrder[courseCode];
      for (let i = 0; i < marks.length; i++) {
        const markKey = marks[i];
        const targetMark = ctx.marks[markKey];
        const expectedLegBefore = i + 2;
        assert.strictEqual(p.leg, expectedLegBefore, `${courseCode}: expected Leg ${expectedLegBefore} (${markKey}) before rounding`);

        // Before rounding M2 on Leg 4 AND on penultimate Leg (Leg 6/9), crossing Start/Finish line must trigger Gate penalty & NOT finish
        if (i === 2 || i === marks.length - 1) {
          p.lat = postStart.lat;
          p.lon = postStart.lon;
          ge.evaluateGameRules(p, { lat: preStart.lat, lon: preStart.lon, time: 300 + i }, { lat: postStart.lat, lon: postStart.lon, time: 350 + i });
          assert.notStrictEqual(p.status, 'FINISHED', `${courseCode}: must NOT finish prematurely on Leg ${expectedLegBefore}`);
          assert.strictEqual(p.isGatePenalized, true, `${courseCode}: crossing closed Gate on Leg ${expectedLegBefore} must set Gate penalty`);

          // Clear Gate penalty by sailing outside RC mark
          const outsidePre = movePointMeters(rc.lat, rc.lon, 35, 35);
          const outsidePost = movePointMeters(rc.lat, rc.lon, 55, 35);
          p.lat = outsidePost.lat;
          p.lon = outsidePost.lon;
          ge.evaluateGameRules(p, { lat: outsidePre.lat, lon: outsidePre.lon, time: 360 + i }, { lat: outsidePost.lat, lon: outsidePost.lon, time: 380 + i });
          assert.strictEqual(p.isGatePenalized, false, `${courseCode}: rounding outside RC must clear Gate penalty`);
        }

        // Strict Port-Rounding negative checks before genuine rounding
        if (i === 0) {
          // Approaching Mark 1 from SE (60m before Mark 1, ~313 deg relAngle) must NOT advance leg
          const seApproach = movePointMeters(targetMark.lat, targetMark.lon, (toM1Brg + 180) % 360, 60);
          p.heading = 317;
          p.lat = seApproach.lat;
          p.lon = seApproach.lon;
          ge.evaluateGameRules(p, { lat: seApproach.lat, lon: seApproach.lon, time: 450 }, { lat: seApproach.lat, lon: seApproach.lon, time: 460 });
          assert.strictEqual(p.leg, expectedLegBefore, `${courseCode}: SE approach before Mark 1 must NOT trigger rounding`);

          // Penalized boat at valid exit position must NOT trigger rounding until penalty clears
          const m2Tmp = ctx.marks.mark2;
          const hToM2 = getBearing(targetMark.lat, targetMark.lon, m2Tmp.lat, m2Tmp.lon);
          const exitTestPos = movePointMeters(targetMark.lat, targetMark.lon, (hToM2 + 90) % 360, 25);
          p.isPenalized = true;
          p.heading = Math.round(hToM2);
          p.lat = exitTestPos.lat;
          p.lon = exitTestPos.lon;
          ge.evaluateGameRules(p, { lat: exitTestPos.lat, lon: exitTestPos.lon, time: 470 }, { lat: exitTestPos.lat, lon: exitTestPos.lon, time: 480 });
          assert.strictEqual(p.leg, expectedLegBefore, `${courseCode}: penalized boat must NOT round mark before clearing penalty`);
          p.isPenalized = false;
        }
        if (i === 1) {
          // Being near Mark 1 (NNE of Mark 2) on Leg 3 must NOT prematurely round Mark 2
          const nearM1 = ctx.marks.mark1;
          p.heading = 210;
          p.lat = nearM1.lat;
          p.lon = nearM1.lon;
          ge.evaluateGameRules(p, { lat: nearM1.lat, lon: nearM1.lon, time: 490 }, { lat: nearM1.lat, lon: nearM1.lon, time: 495 });
          assert.strictEqual(p.leg, expectedLegBefore, `${courseCode}: position near Mark 1 must NOT prematurely round Mark 2`);
        }

        // Next target coordinate for realistic heading check
        const nextMarkKey = marks[i + 1];
        const nextPos = nextMarkKey
          ? ctx.marks[nextMarkKey]
          : { lat: midLat, lon: midLon };
        const headingTowardNext = getBearing(targetMark.lat, targetMark.lon, nextPos.lat, nextPos.lon);
        // Place boat 25m perpendicular on the port-clearing side so bearing from boat to mark is heading - 90° (= 270° relative = Port beam)
        const boatOffsetFromMarkBrg = (headingTowardNext + 90) % 360;
        const roundPos = movePointMeters(targetMark.lat, targetMark.lon, boatOffsetFromMarkBrg, 25);
        p.heading = Math.round(headingTowardNext);
        p.lat = roundPos.lat;
        p.lon = roundPos.lon;
        ge.evaluateGameRules(p, { lat: roundPos.lat, lon: roundPos.lon, time: 500 + i * 20 }, { lat: roundPos.lat, lon: roundPos.lon, time: 510 + i * 20 });
        assert.strictEqual(p.leg, expectedLegBefore + 1, `${courseCode}: port rounding ${markKey} must advance to Leg ${expectedLegBefore + 1}`);
      }

      assert.deepStrictEqual(p.marksRounded, marks, `${courseCode}: rounded marks must match exact sequence`);
      assert.strictEqual(p.leg, expectedTargets[courseCode].length, `${courseCode}: must now be on final FINISH leg`);

      // Cross Finish line on final leg -> must finish Race
      p.lat = postStart.lat;
      p.lon = postStart.lon;
      ge.evaluateGameRules(p, { lat: preStart.lat, lon: preStart.lon, time: 900 }, { lat: postStart.lat, lon: postStart.lon, time: 950 });
      assert.strictEqual(p.status, 'FINISHED', `${courseCode}: final Finish crossing must complete race`);
      assert.strictEqual(p.finishRank, 1);
      assert.strictEqual(ge.status, 'FINISHED');
    } finally {
      ge.destroy();
    }
  }

  // Hangang Bus checks: 1st bus AND subsequent buses must both have 17.6kts & 68m danger radius (-20%) + outer wake push
  const busCtx = new CourseContext();
  const busGe = new GameEngine(busCtx, () => {});
  try {
    busGe.setGameMode(true);
    const firstBus = busGe.hangangBuses[0];
    assert.strictEqual(firstBus.speedKnots, 17.6, 'First Hangang Bus speedKnots must be 17.6 (+10% from 16.0)');
    assert.strictEqual(firstBus.dangerRadiusM, 68.0, 'First Hangang Bus dangerRadiusM must be 68.0 (-20% from 85.0)');

    const secondBus = busGe.spawnHangangBus(0);
    assert.strictEqual(secondBus.speedKnots, 17.6, 'Subsequent Hangang Bus speedKnots must be 17.6');
    assert.strictEqual(secondBus.dangerRadiusM, 68.0, 'Subsequent Hangang Bus dangerRadiusM must be 68.0');

    const fullBus = busGe.getGameState().hangangBuses[0];
    const tickBus = busGe.getGameTickState().hangangBuses[0];
    assert.strictEqual(fullBus.speedKnots, 17.6);
    assert.strictEqual(fullBus.dangerRadiusM, 68.0);
    assert.strictEqual(tickBus.speedKnots, 17.6);
    assert.strictEqual(tickBus.dangerRadiusM, 68.0);

    // Place a player 10m from active bus center and run 1 physics step -> dragged at 17.6kts AND pushed out onto wake (>= 50m)
    const rider = busGe.joinPlayer('wake-rider', 'WakeRider');
    busGe.status = 'RACING';
    rider.status = 'RACING';
    const nearPos = movePointMeters(secondBus.lat, secondBus.lon, (secondBus.heading + 45) % 360, 10.0);
    rider.lat = nearPos.lat;
    rider.lon = nearPos.lon;
    busGe.updatePhysics(0.05);

    assert.strictEqual(rider.isDraggedByBus, true, 'Boat inside 68m radius must be caught by Hangang Bus wake');
    assert.strictEqual(rider.speedKnots, 17.6, 'Dragged boat speed must equal 17.6kts');
    const distAfterPush = getDistanceMeters(rider.lat, rider.lon, secondBus.lat, secondBus.lon);
    assert.ok(distAfterPush >= 50.0, `Boat caught near bus center must be offset to outer wake (>=50m), got ${distAfterPush.toFixed(1)}m`);
  } finally {
    busGe.destroy();
  }

  console.log('✓ L1 (7-leg) & L2 (10-leg) courses + Hangang Bus 17.6kts & 68m wake-push verified');
}

function testWorldSailingVisualCollisions() {
  const ctx = new CourseContext();
  const mark1 = ctx.marks.mark1;
  const rc = ctx.marks.rc;

  // 1. Visual tapered hull polygon vs Mark / RC (eliminate false RC hits!)
  const bowHitPos = movePointMeters(mark1.lat, mark1.lon, 180, 24.0); // mark is 24m north of boat center; bow extends 22m + 5m mark radius = 27m
  const bowHitCol = checkBoatMarkVisualCollision({ lat: bowHitPos.lat, lon: bowHitPos.lon, heading: 0 }, 'mark1', mark1);
  assert.strictEqual(bowHitCol.collided, true, 'Bow tip graphic must trigger visual mark collision at 24m');

  const rcNoFalseBowPos = movePointMeters(rc.lat, rc.lon, 180, 32.0); // RC 32m ahead of center (beyond bow 22 + rc 5.5 = 27.5m)
  const rcNoFalseBow = checkBoatMarkVisualCollision({ lat: rcNoFalseBowPos.lat, lon: rcNoFalseBowPos.lon, heading: 0 }, 'rc', rc);
  assert.strictEqual(rcNoFalseBow.collided, false, 'Boat 32m behind RC must NOT trigger false RC touch');

  const rcNoFalseBeamPos = movePointMeters(rc.lat, rc.lon, 90, 20.0); // RC 20m abeam (beyond beam 9.5 + rc 5.5 = 15m)
  const rcNoFalseBeam = checkBoatMarkVisualCollision({ lat: rcNoFalseBeamPos.lat, lon: rcNoFalseBeamPos.lon, heading: 0 }, 'rc', rc);
  assert.strictEqual(rcNoFalseBeam.collided, false, 'Boat passing RC 20m abeam must NOT trigger false RC touch');

  const beamHitPos = movePointMeters(mark1.lat, mark1.lon, 90, 12.0); // mark 12m west of beam (< 9.5 + 5.0 = 14.5m)
  const beamHitCol = checkBoatMarkVisualCollision({ lat: beamHitPos.lat, lon: beamHitPos.lon, heading: 0 }, 'mark1', mark1);
  assert.strictEqual(beamHitCol.collided, true, 'Beam contact at 12m must trigger visual mark collision');

  const beamSafePos = movePointMeters(mark1.lat, mark1.lon, 90, 25.0); // 25m abeam > 14.5m visual threshold
  const beamSafeCol = checkBoatMarkVisualCollision({ lat: beamSafePos.lat, lon: beamSafePos.lon, heading: 0 }, 'mark1', mark1);
  assert.strictEqual(beamSafeCol.collided, false, 'Standard 25m beam rounding must clear visual mark collision cleanly');

  // 2. Boat-to-boat visual collision + RRS Part 2 rules (wind from 0° North)
  const twdDeg = 0;
  const baseLat = 37.5610;
  const baseLon = 126.8815;

  // Rule 10: Opposite Tacks -> Port (hdg 45°) gives way to Starboard (hdg 315°)
  const stbdBoat = { id: 'S', name: 'StarboardBoat', lat: baseLat, lon: baseLon, heading: 315, leg: 2 };
  const portPos = movePointMeters(baseLat, baseLon, 90, 12);
  const portBoat = { id: 'P', name: 'PortBoat', lat: portPos.lat, lon: portPos.lon, heading: 45, leg: 2 };
  assert.strictEqual(checkBoatBoatVisualCollision(stbdBoat, portBoat).collided, true);
  const r10 = adjudicateBoatCollision(stbdBoat, portBoat, { twdDeg, marks: ctx.marks, now: 10000 });
  assert.strictEqual(r10.ruleCode, 'RRS-10');
  assert.strictEqual(r10.penalizedBoat.id, 'P');
  assert.strictEqual(r10.penaltyTargetDeg, 360);

  // Rule 11: Same Tack Overlapped -> Windward gives way to Leeward (both Starboard hdg 270°, wind 0° -> north is windward)
  const leeBoat = { id: 'L', name: 'LeewardBoat', lat: baseLat, lon: baseLon, heading: 270, leg: 2 };
  const windPos = movePointMeters(baseLat, baseLon, 0, 14);
  const windBoat = { id: 'W', name: 'WindwardBoat', lat: windPos.lat, lon: windPos.lon, heading: 270, leg: 2 };
  const r11 = adjudicateBoatCollision(leeBoat, windBoat, { twdDeg, marks: ctx.marks, now: 10000 });
  assert.strictEqual(r11.ruleCode, 'RRS-11');
  assert.strictEqual(r11.penalizedBoat.id, 'W');

  // Rule 12: Same Tack Not Overlapped -> Clear Astern gives way to Clear Ahead (both hdg 0°, 34m center gap -> bow +22 overlaps stern +18)
  const aheadPos = movePointMeters(baseLat, baseLon, 0, 34);
  const aheadBoat = { id: 'A', name: 'AheadBoat', lat: aheadPos.lat, lon: aheadPos.lon, heading: 0, leg: 2 };
  const asternBoat = { id: 'B', name: 'AsternBoat', lat: baseLat, lon: baseLon, heading: 0, leg: 2 };
  assert.strictEqual(checkBoatBoatVisualCollision(aheadBoat, asternBoat).collided, true);
  const r12 = adjudicateBoatCollision(aheadBoat, asternBoat, { twdDeg, marks: ctx.marks, now: 10000 });
  assert.strictEqual(r12.ruleCode, 'RRS-12');
  assert.strictEqual(r12.penalizedBoat.id, 'B');

  // Rule 13: While Tacking -> boat within TACKING_GRACE_MS penalized
  const now = 50000;
  const tackingBoat = { id: 'T', name: 'TackingBoat', lat: baseLat, lon: baseLon, heading: 350, leg: 2, lastTackChangeTime: now - 500 };
  const steadyPos = movePointMeters(baseLat, baseLon, 90, 12);
  const steadyBoat = { id: 'Q', name: 'SteadyBoat', lat: steadyPos.lat, lon: steadyPos.lon, heading: 315, leg: 2, lastTackChangeTime: 0 };
  const r13 = adjudicateBoatCollision(tackingBoat, steadyBoat, { twdDeg, marks: ctx.marks, now });
  assert.strictEqual(r13.ruleCode, 'RRS-13');
  assert.strictEqual(r13.penalizedBoat.id, 'T');

  // Rule 18: Mark-Room inside 110m zone -> outside boat penalized
  const insidePos = movePointMeters(mark1.lat, mark1.lon, 90, 35);
  const outsidePos = movePointMeters(mark1.lat, mark1.lon, 90, 52);
  const insideBoat = { id: 'IN', name: 'InsideBoat', lat: insidePos.lat, lon: insidePos.lon, heading: 0, leg: 2 };
  const outsideBoat = { id: 'OUT', name: 'OutsideBoat', lat: outsidePos.lat, lon: outsidePos.lon, heading: 0, leg: 2 };
  const r18 = adjudicateBoatCollision(insideBoat, outsideBoat, {
    twdDeg,
    marks: ctx.marks,
    now,
    courseLegs: [{ leg: 2, markKey: 'mark1' }]
  });
  assert.strictEqual(r18.ruleCode, 'RRS-18');
  assert.strictEqual(r18.penalizedBoat.id, 'OUT');

  // 3. Live GameEngine boat-to-boat collision, separation, 360° penalty & turn clearance
  const ge = new GameEngine(ctx, () => {});
  try {
    ge.setGameMode(true);
    const pStbd = ge.joinPlayer('col-s', 'StbdRacer');
    const pPort = ge.joinPlayer('col-p', 'PortRacer');
    ge.status = 'RACING';
    ge.startTime = Date.now() - 5000;
    const twd = ge.getCalculatedWindDirection();

    // Starboard boat heading TWD - 45°, Port boat heading TWD + 45° at 5m separation
    pStbd.status = 'RACING';
    pPort.status = 'RACING';
    pStbd.lat = 37.5612;
    pStbd.lon = 126.8810;
    pStbd.heading = Math.round((twd - 45 + 360) % 360);
    pStbd.headingFloat = pStbd.heading;
    pStbd.tack = 'STARBOARD';
    pStbd.speedKnots = 8.0;

    const nearPortPos = movePointMeters(pStbd.lat, pStbd.lon, 90, 5.0);
    pPort.lat = nearPortPos.lat;
    pPort.lon = nearPortPos.lon;
    pPort.heading = Math.round((twd + 45) % 360);
    pPort.headingFloat = pPort.heading;
    pPort.tack = 'PORT';
    pPort.speedKnots = 8.0;

    ge.updatePhysics(0.05);

    const sepDist = getDistanceMeters(pStbd.lat, pStbd.lon, pPort.lat, pPort.lon);
    assert.ok(sepDist > 15.0, `Colliding boats must be physically separated (>15m), got ${sepDist.toFixed(1)}m`);
    assert.strictEqual(pPort.isPenalized, true, 'Port boat must be penalized under RRS-10');
    assert.strictEqual(pPort.penaltyTargetDeg, 360, 'Boat-to-boat collision must assign unified 360° penalty');
    assert.strictEqual(pStbd.isPenalized, false, 'Starboard right-of-way boat must remain clean');
    assert.ok(pPort.incidentLog.some(i => i.ruleCode === 'RRS-10'), 'Port boat incidentLog must record RRS-10');

    // Verify <360° turn (250°) does NOT clear 360°, whereas >=360° turn (365°) DOES clear it
    pPort.penaltySignedDeg = 250;
    pPort.penaltyRotatedDeg = 250;
    pPort.rudderAngle = 35;
    // Move boats far apart so no new collision occurs during spin check
    const farPos = movePointMeters(pStbd.lat, pStbd.lon, 180, 300);
    pPort.lat = farPos.lat;
    pPort.lon = farPos.lon;
    ge.updatePhysics(0.05);
    assert.strictEqual(pPort.isPenalized, true, '250° rotation must NOT clear a 360° collision penalty');

    pPort.penaltySignedDeg = 365;
    pPort.penaltyRotatedDeg = 365;
    ge.updatePhysics(0.05);
    assert.strictEqual(pPort.isPenalized, false, 'Completing >=360° rotation must clear the 360° penalty');
    assert.strictEqual(pPort.penaltyTargetDeg, 360, 'Cleared boat penaltyTargetDeg must remain 360°');

    // Verify stationary boat (0kts) near mark does NOT falsely trigger RRS-31, whereas moving boat touching RC DOES
    pStbd.isPenalized = false;
    pStbd.lastPenaltyClearedTime = 0;
    pStbd.speedKnots = 0;
    pStbd.lat = bowHitPos.lat;
    pStbd.lon = bowHitPos.lon;
    pStbd.heading = 0;
    ge.evaluateGameRules(pStbd, { lat: bowHitPos.lat, lon: bowHitPos.lon, time: 100 }, { lat: bowHitPos.lat, lon: bowHitPos.lon, time: 200 });
    assert.strictEqual(pStbd.isPenalized, false, 'Stationary boat must not falsely trigger mark touch');

    // Verify OCS recovery across start line NEVER triggers Gate penalty
    const ocsRacer = ge.joinPlayer('ocs-free', 'OcsRecoverer');
    ge.status = 'RACING';
    ocsRacer.status = 'OCS';
    ocsRacer.isOcs = true;
    ocsRacer.hasPassedStart = false;
    ocsRacer.leg = 1;
    const midLat = (ctx.marks.rc.lat + ctx.marks.pin.lat) / 2;
    const midLon = (ctx.marks.rc.lon + ctx.marks.pin.lon) / 2;
    const toM1Brg = getBearing(midLat, midLon, ctx.marks.mark1.lat, ctx.marks.mark1.lon);
    const coursePt = movePointMeters(midLat, midLon, toM1Brg, 18);
    const prePt = movePointMeters(midLat, midLon, (toM1Brg + 180) % 360, 18);

    // Step 1: Return back across start line to pre-start side
    ocsRacer.heading = Math.round((toM1Brg + 180) % 360);
    ocsRacer.lat = prePt.lat;
    ocsRacer.lon = prePt.lon;
    ge.evaluateGameRules(ocsRacer, { lat: coursePt.lat, lon: coursePt.lon, time: 1000 }, { lat: prePt.lat, lon: prePt.lon, time: 1100 });
    assert.strictEqual(ocsRacer.isOcs, false, 'Returning to pre-start side must clear OCS');
    assert.strictEqual(ocsRacer.isGatePenalized, false, 'OCS return across start line must NOT trigger Gate rule');

    // Step 2: Cross forward cleanly -> valid start (Leg 2) with zero Gate penalty
    ocsRacer.heading = Math.round(toM1Brg);
    ocsRacer.lat = coursePt.lat;
    ocsRacer.lon = coursePt.lon;
    ge.evaluateGameRules(ocsRacer, { lat: prePt.lat, lon: prePt.lon, time: 1200 }, { lat: coursePt.lat, lon: coursePt.lon, time: 1300 });
    assert.strictEqual(ocsRacer.hasPassedStart, true);
    assert.strictEqual(ocsRacer.leg, 2, 'Restart after clearing OCS must advance cleanly to Leg 2');
    assert.strictEqual(ocsRacer.isGatePenalized, false, 'Restart after clearing OCS must NOT trigger Gate rule');
  } finally {
    ge.destroy();
  }

  console.log('✓ Visual hull/mark collisions (zero false RC), Gate-free OCS recovery & RRS (10/11/12/13/18/31 + 360°) verified');
}

function testCoachBriefingEngine() {
  const ctx = new CourseContext();
  const ge = new GameEngine(ctx, () => {});
  try {
    ge.setGameMode(true);
    const cleanWinner = ge.joinPlayer('b-win', 'AceSkipper');
    const fouledBoat = ge.joinPlayer('b-foul', 'RookieSkipper');
    ge.status = 'FINISHED';
    ge.startTime = Date.now() - 120000;

    cleanWinner.status = 'FINISHED';
    cleanWinner.finishRank = 1;
    cleanWinner.elapsedSeconds = '115.2';
    cleanWinner.stats = {
      ...ge._createEmptyPlayerStats(),
      racingTicks: 1000,
      totalSpeedSum: 11200,
      maxSpeedKnots: 18.6,
      totalDistanceM: 1850,
      optimalTrimTicks: 780,
      upwindTicks: 400,
      upwindVmgSum: 2400,
      downwindTicks: 450,
      downwindVmgSum: 5400,
      gennakerDownwindTicks: 380,
      startCrossDelaySec: 1.8,
      tackCount: 6,
      gybeCount: 2
    };

    fouledBoat.status = 'FINISHED';
    fouledBoat.finishRank = 2;
    fouledBoat.elapsedSeconds = '158.4';
    fouledBoat.incidentLog = [
      { timeSec: 22.4, ruleCode: 'RRS-10', category: 'BOAT_COLLISION', title: 'RRS 제10조 포트-스타보드 피항 의무 위반', detail: '반대 택 교차 중 포트 측에서 스타보드 정과 충돌', penaltyType: '360° 1회전 페널티' },
      { timeSec: 74.0, ruleCode: 'RRS-31', category: 'MARK_TOUCH', title: 'RRS 제31조 마크 터치 (Mark 1)', detail: 'Mark 1 접촉', penaltyType: '360° 1회전 페널티' }
    ];
    fouledBoat.stats = {
      ...ge._createEmptyPlayerStats(),
      racingTicks: 1000,
      totalSpeedSum: 8100,
      maxSpeedKnots: 14.2,
      totalDistanceM: 2120,
      optimalTrimTicks: 410,
      luffingTicks: 310,
      noGoTimeTotalSec: 7.5,
      noGoEntries: 3,
      heavyRudderTicks: 240,
      upwindTicks: 450,
      upwindVmgSum: 1950,
      downwindTicks: 400,
      downwindVmgSum: 3600,
      gennakerDownwindTicks: 100,
      gennakerUpwindMistakeTicks: 80,
      startCrossDelaySec: 8.2,
      tackCount: 16,
      gybeCount: 3
    };

    const raceBriefing = generateRaceBriefing(ge);
    assert.strictEqual(raceBriefing.totalPlayers, 2);
    assert.strictEqual(raceBriefing.finishedCount, 2);
    assert.strictEqual(raceBriefing.fleetPenaltyTotals.total, 2);
    assert.strictEqual(raceBriefing.fleetPenaltyTotals.rrsCollisions, 1);
    assert.strictEqual(raceBriefing.fleetPenaltyTotals.markTouches, 1);

    const winReport = raceBriefing.boats.find(b => b.playerId === 'b-win');
    const foulReport = raceBriefing.boats.find(b => b.playerId === 'b-foul');
    assert.ok(winReport && foulReport);
    assert.ok(winReport.gradeScore > foulReport.gradeScore, 'Clean winner must outscore heavily fouled boat');
    assert.strictEqual(winReport.penalties.length, 0);
    assert.strictEqual(foulReport.penalties.length, 2);
    assert.ok(foulReport.penalties.some(p => p.ruleCode === 'RRS-10'));
    assert.ok(foulReport.penalties.some(p => p.ruleCode === 'RRS-31'));
    assert.ok(winReport.strengths.length >= 2 && winReport.regrets.length >= 1 && winReport.improvements.length >= 3);
    assert.ok(foulReport.strengths.length >= 2 && foulReport.regrets.length >= 3 && foulReport.improvements.length >= 3);
    assert.ok(winReport.coachClosingNote.includes('총평') && foulReport.coachClosingNote.includes('총평'));
  } finally {
    ge.destroy();
  }

  console.log('✓ Olympic Head Coach post-race per-boat briefing engine verified');
}

async function testDemoModeEndToEndL1Race() {
  const ctx = new CourseContext();
  const ge = new GameEngine(ctx, () => {});
  try {
    const startState = ge.startDemoMode({ countdownSeconds: 4, restartDelayMs: 120 });
    // Clear timers so we run deterministic physics ticks in unit test
    ge.stopPhysicsLoop();
    if (ge.countdownInterval) {
      clearInterval(ge.countdownInterval);
      ge.countdownInterval = null;
    }

    assert.strictEqual(startState.isDemoMode, true);
    assert.strictEqual(startState.demoRoundNumber, 1);
    assert.strictEqual(startState.courseType, 'L1');
    assert.strictEqual(ge.players.size, 3);

    const hero = ge.players.get('demo_hero');
    const ai1 = ge.players.get('demo_ai_1');
    const ai2 = ge.players.get('demo_ai_2');
    assert.ok(hero && hero.isDemoHero && !hero.isDemoGhost && !hero.isDemoBot);
    assert.ok(ai1 && !ai1.isDemoHero && ai1.isDemoGhost && ai1.isDemoBot);
    assert.ok(ai2 && !ai2.isDemoHero && ai2.isDemoGhost && ai2.isDemoBot);

    // 1. Verify demo_hero is NEVER auto-steered inside gameEngine.js
    const initHeroCtrl = {
      rudder: hero.rudderAngle,
      main: hero.mainSheetAngle,
      jib: hero.jibSheetAngle,
      gen: hero.isGennakerHoisted
    };
    for (let i = 0; i < 8; i++) {
      ge.updatePhysics(0.05);
    }
    assert.strictEqual(hero.rudderAngle, initHeroCtrl.rudder, 'demo_hero rudder must remain untouched without remote control');
    assert.strictEqual(hero.mainSheetAngle, initHeroCtrl.main, 'demo_hero main sheet must remain untouched without remote control');
    assert.strictEqual(hero.jibSheetAngle, initHeroCtrl.jib, 'demo_hero jib sheet must remain untouched without remote control');
    assert.strictEqual(hero.isGennakerHoisted, initHeroCtrl.gen, 'demo_hero gennaker must remain untouched without remote control');
    assert.ok(
      ai1.rudderAngle !== initHeroCtrl.rudder || ai1.mainSheetAngle !== initHeroCtrl.main,
      'Ghost AI rivals must actively autopilot server-side'
    );

    // 2. Now simulate Dashboard Demo Remote sending synced GAME_CONTROL inputs at 10Hz over L1 course
    //    using serialized browser tick state (getGameTickState().players + marks) just like 06-demo-mode.js
    const heroMem = {};
    const demoCtrl = { rudderAngle: 0, mainSheetAngle: 64, jibSheetAngle: 58, isGennakerHoisted: false };
    const slewCtrl = (cur, target, maxStep) => {
      const diff = target - cur;
      return Math.abs(diff) <= maxStep ? target : cur + Math.sign(diff) * maxStep;
    };
    const m2Mark = ge.raceManager.marks.mark2;
    const rcMark = ge.raceManager.marks.rc;
    const pinMark = ge.raceManager.marks.pin;
    let gennakerOnTicks = 0;
    let gennakerOffTicks = 0;
    let illegalPreM2GenTicks = 0;
    let nearM2GenTicks = 0;
    let illegalGateCrossings = 0;
    let gatePenaltyTicks = 0;
    let serializedHasPassedStartSeen = false;
    const prevBoatPos = {
      [hero.id]: { lat: hero.lat, lon: hero.lon, leg: hero.leg },
      [ai1.id]: { lat: ai1.lat, lon: ai1.lon, leg: ai1.leg },
      [ai2.id]: { lat: ai2.lat, lon: ai2.lon, leg: ai2.leg }
    };
    let maxTicks = 12000;

    for (let tick = 0; tick < maxTicks; tick++) {
      if (ge.status === 'COUNTDOWN_30S' && tick > 0 && tick % 20 === 0) {
        ge.countdownSeconds--;
        if (ge.countdownSeconds <= 0) {
          ge.triggerStartGun();
        }
      }

      if (tick % 2 === 0 && hero.status !== 'FINISHED') {
        const tickSnap = ge.getGameTickState();
        const serHero = tickSnap.players.find(p => p.id === 'demo_hero');
        if (serHero && serHero.hasPassedStart) serializedHasPassedStartSeen = true;
        const plan = computeDemoAutopilotControls(serHero || hero, {
          gameStatus: tickSnap.status,
          countdownSeconds: tickSnap.countdownSeconds,
          courseType: ge.courseType,
          windDirection: tickSnap.wind.direction,
          windSpeed: tickSnap.wind.speedKnots,
          marks: startState.marks,
          hangangBuses: tickSnap.hangangBuses,
          players: tickSnap.players,
          memory: heroMem
        });
        demoCtrl.rudderAngle = slewCtrl(demoCtrl.rudderAngle, plan.rudderAngle, 3.0);
        demoCtrl.mainSheetAngle = slewCtrl(demoCtrl.mainSheetAngle, plan.mainSheetAngle, 3.5);
        demoCtrl.jibSheetAngle = slewCtrl(demoCtrl.jibSheetAngle, plan.jibSheetAngle, 3.5);
        demoCtrl.isGennakerHoisted = !!plan.isGennakerHoisted;
        ge.updatePlayerControl('demo_hero', {
          rudderAngle: Math.round(demoCtrl.rudderAngle),
          mainSheetAngle: Math.round(demoCtrl.mainSheetAngle),
          jibSheetAngle: Math.round(demoCtrl.jibSheetAngle),
          isGennakerHoisted: demoCtrl.isGennakerHoisted
        });
      }

      ge.updatePhysics(0.05);
      if (ge.status === 'RACING') {
        if (hero.status !== 'FINISHED') {
          if (hero.isGennakerHoisted) gennakerOnTicks++;
          else gennakerOffTicks++;
        }
        for (const b of [hero, ai1, ai2]) {
          const prev = prevBoatPos[b.id];
          if (rcMark && pinMark && prev && prev.leg >= 2 && prev.leg <= 6 && b.status !== 'FINISHED') {
            const cross = checkLineCrossing(
              { lat: prev.lat, lon: prev.lon, time: tick },
              { lat: b.lat, lon: b.lon, time: tick + 1 },
              rcMark,
              pinMark
            );
            if (cross && cross.crossed) illegalGateCrossings++;
          }
          if (b.isGatePenalized) gatePenaltyTicks++;
          prevBoatPos[b.id] = { lat: b.lat, lon: b.lon, leg: b.leg };

          if (b.status !== 'FINISHED' && b.isGennakerHoisted) {
            if (b.leg !== 4 && b.leg !== 7) illegalPreM2GenTicks++;
            if (m2Mark && getDistanceMeters(b.lat, b.lon, m2Mark.lat, m2Mark.lon) < 50) nearM2GenTicks++;
          }
        }
      } else {
        for (const b of [hero, ai1, ai2]) {
          prevBoatPos[b.id] = { lat: b.lat, lon: b.lon, leg: b.leg };
        }
      }

      if (hero.status === 'FINISHED' && ai1.status === 'FINISHED' && ai2.status === 'FINISHED') {
        break;
      }
    }

    assert.strictEqual(hero.name, '리모콘호', 'demo_hero must be named 리모콘호');
    assert.strictEqual(ai1.name, '데모1호', 'demo_ai_1 must be named 데모1호');
    assert.strictEqual(ai2.name, '데모2호', 'demo_ai_2 must be named 데모2호');
    assert.strictEqual(ai1.color, '#ff007f', '데모1호 must use vivid hot magenta');
    assert.strictEqual(ai2.color, '#ffaa00', '데모2호 must use vivid amber orange');
    assert.notStrictEqual(ai1.color, hero.color, '데모1호 color must differ from 리모콘호');
    assert.notStrictEqual(ai2.color, hero.color, '데모2호 color must differ from 리모콘호');
    assert.strictEqual(hero.hasPassedStart, true, 'demo_hero must start legally');
    assert.strictEqual(serializedHasPassedStartSeen, true, 'Serialized WebSocket tick state must include hasPassedStart=true for browser autopilot');
    assert.strictEqual(illegalGateCrossings, 0, `No Demo boat may cross closed Gate on Legs 2..6 (got ${illegalGateCrossings})`);
    assert.strictEqual(gatePenaltyTicks, 0, `No Demo boat may incur a Gate penalty (got ${gatePenaltyTicks} ticks)`);
    assert.deepStrictEqual(
      hero.marksRounded,
      ['mark1', 'mark2', 'mark4', 'mark1', 'mark2'],
      `demo_hero must complete all L1 marks in order (got ${JSON.stringify(hero.marksRounded)}, leg=${hero.leg}, ocs=${hero.isOcs}, pen=${hero.isPenalized}, gate=${hero.isGatePenalized})`
    );
    assert.strictEqual(hero.status, 'FINISHED', 'demo_hero must finish the L1 course via remote controls');
    assert.strictEqual(hero.finishRank, 1, `리모콘호 must finish #1 (got #${hero.finishRank})`);
    assert.strictEqual(
      (hero.incidentLog || []).length,
      0,
      `리모콘호 must finish with 0 fouls (got: ${JSON.stringify(hero.incidentLog)})`
    );
    const totalFleetFouls = [hero, ai1, ai2].reduce((sum, p) => sum + ((p.incidentLog || []).length), 0);
    assert.ok(
      totalFleetFouls <= 2,
      `Gentlemanly Demo fleet must have <= 2 total fouls (got ${totalFleetFouls}: hero=${hero.incidentLog.length}, ai1=${ai1.incidentLog.length}, ai2=${ai2.incidentLog.length})`
    );
    const optimalTrimRatio = (hero.stats.optimalTrimTicks || 0) / Math.max(1, hero.stats.racingTicks || 1);
    assert.ok(
      optimalTrimRatio >= 0.65,
      `리모콘호 must maintain >= 65% optimal trim via ideal laylines (got ${(optimalTrimRatio * 100).toFixed(1)}%)`
    );
    assert.ok(
      (hero.stats.tackCount || 0) <= 12,
      `리모콘호 must sail crisp ideal layline beats with <= 12 tacks (got ${hero.stats.tackCount})`
    );
    assert.ok(
      parseFloat(hero.elapsedSeconds) < parseFloat(ai1.elapsedSeconds) &&
      parseFloat(hero.elapsedSeconds) < parseFloat(ai2.elapsedSeconds),
      `리모콘호 (${hero.elapsedSeconds}s) must finish faster than 데모1호 (${ai1.elapsedSeconds}s) & 데모2호 (${ai2.elapsedSeconds}s)`
    );
    assert.ok(gennakerOnTicks > 10 && gennakerOffTicks > 10, '리모콘호 must deploy gennaker downwind and drop upwind');
    assert.strictEqual(illegalPreM2GenTicks, 0, `Gennaker must NEVER hoist outside Legs 4/7 (got ${illegalPreM2GenTicks} ticks)`);
    assert.strictEqual(nearM2GenTicks, 0, `Gennaker must NEVER hoist within 50m of Mark 2 before exiting (got ${nearM2GenTicks} ticks)`);
    for (const b of [hero, ai1, ai2]) {
      assert.strictEqual(b.status, 'FINISHED', `${b.name} must finish Demo L1 race`);
      assert.ok(
        parseFloat(b.elapsedSeconds) > 0 && parseFloat(b.elapsedSeconds) < 600,
        `${b.name} must finish under 10 minutes (< 600s), got ${b.elapsedSeconds}s`
      );
    }
    assert.ok(ai1.leg >= 4 || ai1.status === 'FINISHED', `AI-1 must actively progress through L1 (leg=${ai1.leg})`);
    assert.ok(ai2.leg >= 4 || ai2.status === 'FINISHED', `AI-2 must actively progress through L1 (leg=${ai2.leg})`);

    // 3. Verify infinite auto-restart loop after Demo race completes
    assert.strictEqual(ge.status, 'FINISHED', `All 3 Demo boats should finish (ai1=${ai1.status}, ai2=${ai2.status})`);
    assert.ok(ge.demoRestartTimeout !== null, 'Demo Mode must schedule next round automatically when finished');
    await new Promise(r => setTimeout(r, 250));
    ge.stopPhysicsLoop();
    if (ge.countdownInterval) {
      clearInterval(ge.countdownInterval);
      ge.countdownInterval = null;
    }
    assert.strictEqual(ge.isDemoMode, true, 'Demo Mode must remain active across auto-restart');
    assert.strictEqual(ge.demoRoundNumber, 2, `Demo Mode must auto-advance to Round 2 (got ${ge.demoRoundNumber})`);
    assert.strictEqual(ge.status, 'COUNTDOWN_30S', 'Restarted Demo round must enter countdown');
    assert.strictEqual(ge.players.size, 3, 'Restarted Demo round must spawn 3 yachts');
    assert.strictEqual(ge.players.get('demo_hero').leg, 1, 'Restarted Demo hero must reset cleanly to Leg 1');

    // 4. Verify stopping Demo Mode cancels infinite loop permanently
    const stoppedState = ge.stopDemoMode();
    assert.strictEqual(stoppedState.isDemoMode, false);
    assert.strictEqual(ge.demoRoundNumber, 0);
    assert.strictEqual(ge.demoRestartTimeout, null);
    assert.strictEqual(ge.players.size, 0);
    await new Promise(r => setTimeout(r, 180));
    assert.strictEqual(ge.isDemoMode, false, 'Stopped Demo Mode must NOT auto-restart');
    assert.strictEqual(ge.players.size, 0);
  } finally {
    ge.destroy();
  }

  console.log('✓ Demo Mode infinite L1 race loop (remote-only hero #1 + ghost AI rivals + clean exit) verified');
}

async function testDemoMarkTouchRecovery() {
  const ctx = new CourseContext();
  const ge = new GameEngine(ctx, () => {});
  try {
    ge.startDemoMode({ countdownSeconds: 4, restartDelayMs: 999999 });
    ge.stopPhysicsLoop();
    if (ge.countdownInterval) {
      clearInterval(ge.countdownInterval);
      ge.countdownInterval = null;
    }

    const hero = ge.players.get('demo_hero');
    const ai1 = ge.players.get('demo_ai_1');
    const m1 = ge.raceManager.marks.mark1;
    const heroMem = {};
    let penaltyInjected = false;
    let penaltyCleared = false;
    let roundedBeforeClear = false;

    for (let tick = 0; tick < 12000; tick++) {
      if (ge.status === 'COUNTDOWN_30S' && tick > 0 && tick % 20 === 0) {
        ge.countdownSeconds--;
        if (ge.countdownSeconds <= 0) {
          ge.triggerStartGun();
        }
      }

      if (tick % 2 === 0 && hero.status !== 'FINISHED') {
        const plan = computeDemoAutopilotControls(hero, {
          gameStatus: ge.status,
          countdownSeconds: ge.countdownSeconds,
          courseType: ge.courseType,
          windDirection: ge.windDirection,
          windSpeed: ge.windSpeed,
          marks: ge.raceManager.marks,
          hangangBuses: ge.hangangBuses,
          players: Array.from(ge.players.values()),
          memory: heroMem
        });
        ge.updatePlayerControl('demo_hero', {
          rudderAngle: plan.rudderAngle,
          mainSheetAngle: plan.mainSheetAngle,
          jibSheetAngle: plan.jibSheetAngle,
          isGennakerHoisted: plan.isGennakerHoisted
        });
      }

      if (!penaltyInjected && ge.status === 'RACING' && ai1.leg === 2 && m1) {
        const dM1 = getDistanceMeters(ai1.lat, ai1.lon, m1.lat, m1.lon);
        if (dM1 <= 55) {
          penaltyInjected = true;
          ai1.isPenalized = true;
          ai1.penaltyTargetDeg = 360;
          ai1.penaltySignedDeg = 0;
          ai1.penaltyRotatedDeg = 0;
          ai1.markTouchReason = 'RRS 제31조 마크 터치 (Mark 1)';
          ai1.lastHeadingFloat = ai1.headingFloat !== undefined ? ai1.headingFloat : ai1.heading;
          ge.syncPenaltyState(ai1);
        }
      }

      ge.updatePhysics(0.05);

      if (penaltyInjected && !penaltyCleared) {
        if (ai1.isPenalized) {
          if (ai1.leg !== 2 || ai1.marksRounded.length > 0) {
            roundedBeforeClear = true;
          }
        } else {
          penaltyCleared = true;
        }
      }

      if (ai1.status === 'FINISHED') break;
    }

    assert.strictEqual(penaltyInjected, true, 'Must reach Mark 1 zone on Leg 2 to inject RRS-31 test penalty');
    assert.strictEqual(penaltyCleared, true, '데모1호 must complete its 360° penalty turn after Mark 1 foul');
    assert.strictEqual(roundedBeforeClear, false, 'Penalized boat must NOT advance Leg 2 -> Leg 3 before clearing 360° penalty');
    assert.deepStrictEqual(
      ai1.marksRounded,
      ['mark1', 'mark2', 'mark4', 'mark1', 'mark2'],
      `데모1호 must still round all L1 marks on Port in order after penalty recovery (got ${JSON.stringify(ai1.marksRounded)})`
    );
    assert.strictEqual(ai1.status, 'FINISHED', '데모1호 must finish after recovering from mark-touch penalty');
    assert.ok(parseFloat(ai1.elapsedSeconds) < 600, `데모1호 post-penalty finish must stay < 600s (got ${ai1.elapsedSeconds}s)`);
    console.log(`✓ Demo Mode RRS-31 Mark-1 touch 360° recovery -> true Port rounding -> finish (${ai1.elapsedSeconds}s) verified`);
  } finally {
    ge.stopDemoMode();
    ge.destroy();
  }
}

function testDashboardAndRemoteHygiene() {
  const dashHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/dashboard/index.html'), 'utf8');
  const dashCss = fs.readFileSync(path.join(ROOT_DIR, 'public/dashboard/css/dashboard.css'), 'utf8');
  const remoteHtml = fs.readFileSync(path.join(ROOT_DIR, 'public/remote/index.html'), 'utf8');
  const jsFiles = ['01-map-and-bridges.js', '02-game-render.js', '03-qr-and-ws.js', '04-init.js', '05-how-to-play.js', '06-demo-mode.js'];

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
    combinedJs.includes('p.lengthPx = 36') &&
    combinedJs.includes('Math.sin(Math.PI * u) * 0.34') &&
    !combinedJs.includes('Math.sin(Math.PI * u) * 0.68'),
    'Dashboard must render bold, elongated Windy-style wind flow arrows at 50% reduced opacity (0.34 peak)'
  );
  assert.ok(
    combinedJs.includes('getHangangBusIconMetrics') &&
    combinedJs.includes('bus.dangerRadiusM || 68.0') &&
    combinedJs.includes('zIndexOffset: 880') &&
    (combinedJs.includes('zIndexOffset: 950') || combinedJs.includes('p.isDemoHero ? 970 : (p.isDemoGhost ? 905 : 950)')) &&
    combinedJs.includes("'17.6'") &&
    combinedJs.includes('let isFullTrailMode = false') &&
    combinedJs.includes('const maxDistM = 200.0') &&
    combinedJs.includes('200m 웨이크 (OFF)') &&
    combinedJs.includes('getLeaderboardPenaltyDetail'),
    'Dashboard must render 68m Hangang Bus, player zIndex > bus zIndex, trail OFF default (200m wake), and leaderboard foul details'
  );
  assert.ok(
    dashHtml.includes('항적 OFF') && dashHtml.includes('200m 웨이크 (OFF)'),
    'Dashboard HTML initial trail buttons must default to OFF (200m wake)'
  );
  assert.ok(
    combinedJs.includes('L1 코스 (Start➔M1➔M2➔M4➔M1➔M2➔피니시)') &&
    combinedJs.includes('L2 코스 (Start➔M1➔M2➔M4➔M1➔M2➔M4➔M1➔M2➔피니시)'),
    'Dashboard course summary must display exact L1 and L2 mark sequences'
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

  assert.ok(
    combinedJs.includes('zoomSnap: 0.25') &&
    combinedJs.includes('zoomDelta: 0.25') &&
    combinedJs.includes('wheelPxPerZoomLevel: 240'),
    'Map must support 4x finer fractional zooming (zoomSnap/zoomDelta 0.25, wheelPxPerZoomLevel 240)'
  );
  assert.ok(
    dashHtml.includes('id="btnHowToPlay"') &&
    dashHtml.includes('id="howToPlayModal"') &&
    dashHtml.includes('id="tutRemoteFrame"') &&
    dashHtml.includes('id="tutFingerCursor"') &&
    dashHtml.includes('id="tutSliderRudder"') &&
    dashHtml.includes('id="tutSliderMain"') &&
    dashHtml.includes('id="tutSliderJib"') &&
    dashHtml.includes('id="tutBtnGennaker"') &&
    dashHtml.includes('id="tutTrackJib"') &&
    dashHtml.includes('id="tutThumbJib"') &&
    dashHtml.includes('id="tutTrackMain"') &&
    dashHtml.includes('id="tutThumbMain"') &&
    dashHtml.includes('id="tutTrackRudder"') &&
    dashHtml.includes('id="tutThumbRudder"') &&
    dashHtml.includes('id="tutYachtSvg"') &&
    dashHtml.includes('rgba(2, 6, 23, 0.34)') &&
    dashHtml.includes('bg-slate-950/15 backdrop-blur-[1px]') &&
    dashHtml.includes('/dashboard/js/05-how-to-play.js') &&
    combinedJs.includes('openHowToPlayModal') &&
    combinedJs.includes('closeHowToPlayModal') &&
    combinedJs.includes('selectHowToPlayStep') &&
    combinedJs.includes('toggleHowToPlayAuto') &&
    combinedJs.includes('handleTutManualInput') &&
    combinedJs.includes('handleTutStepBtn') &&
    combinedJs.includes('handleTutRudderBtn') &&
    combinedJs.includes('handleTutGennakerClick'),
    'Dashboard must include 1:1 mobile remote replica inside How-To-Play popup with vertical jib/main & bottom rudder wheel'
  );
  assert.ok(
    dashHtml.includes('id="coachBriefingModal"') &&
    dashHtml.includes('id="btnCoachBriefing"') &&
    combinedJs.includes('openCoachBriefingModal') &&
    combinedJs.includes('closeCoachBriefingModal') &&
    combinedJs.includes('selectBriefingBoat') &&
    combinedJs.includes('penaltyTargetDeg'),
    'Dashboard must expose Coach Briefing modal, boat selector tabs, and unified 360° penalty display'
  );
  const demoJs = fs.readFileSync(path.join(ROOT_DIR, 'public/dashboard/js/06-demo-mode.js'), 'utf8');
  assert.ok(
    dashHtml.includes('id="btnDemoMode"') &&
    dashHtml.includes('id="qrAndDemoSlot"') &&
    dashHtml.includes('id="demoRemoteOverlay"') &&
    dashHtml.includes('id="demoRemoteShell"') &&
    dashHtml.includes('id="demoFingerCursor"') &&
    dashHtml.includes('/shared/demoAutopilot.js') &&
    dashHtml.includes('/dashboard/js/06-demo-mode.js') &&
    dashHtml.includes('리모콘호') &&
    demoJs.includes('리모콘호') &&
    !dashHtml.includes('최상급') && !dashHtml.includes('중상급') && !dashHtml.includes('중급') &&
    !demoJs.includes('최상급') && !demoJs.includes('중상급') && !demoJs.includes('중급') &&
    combinedJs.includes('toggleDemoMode') &&
    combinedJs.includes('syncDemoModeFromState') &&
    combinedJs.includes('isDemoGhost') &&
    combinedJs.includes('isDemoHero') &&
    combinedJs.includes('hullStrokeColor') &&
    combinedJs.includes("'0.68'") &&
    combinedJs.includes('stroke-dasharray'),
    'Dashboard must include Demo Mode button, 1:1 Remote overlay over QR box, clean 리모콘호/데모1호/데모2호 names without tier labels, and faded/dashed colored AI rival rendering'
  );

  assert.ok(
    dashHtml.includes('id="btnAdminAuth"') &&
    dashHtml.includes('id="adminAuthModal"') &&
    dashHtml.includes('id="adminKeyInput"') &&
    combinedJs.includes('hasAdminAccess') &&
    combinedJs.includes('getAdminHeaders') &&
    combinedJs.includes('fetchAdminStatus') &&
    combinedJs.includes('openAdminAuthModal') &&
    combinedJs.includes('closeAdminAuthModal') &&
    combinedJs.includes('submitAdminAuth') &&
    combinedJs.includes('clearAdminAuth') &&
    combinedJs.includes('handleAdminAuthButtonClick'),
    'Dashboard must include remote ADMIN_KEY PIN modal and access helper functions'
  );

  assert.ok(
    combinedJs.includes('SERVER_VERSION') &&
    combinedJs.includes('handleServerVersionInfo') &&
    combinedJs.includes('knownServerVersion') &&
    combinedJs.includes('window.location.reload'),
    'Dashboard must support auto-reload on SERVER_VERSION mismatch'
  );
  assert.ok(
    remoteHtml.includes('SERVER_VERSION') &&
    remoteHtml.includes('handleServerVersionInfo') &&
    remoteHtml.includes('knownServerVersion') &&
    remoteHtml.includes('window.location.reload'),
    'Remote controller must support auto-reload on SERVER_VERSION mismatch'
  );

  assert.ok(
    dashHtml.includes('id="windCompassDial"') &&
    dashHtml.includes('id="btnResetCourseDir"') &&
    combinedJs.includes('initWindCompassDrag') &&
    combinedJs.includes('resetCourseDirection') &&
    combinedJs.includes('applyCourseDirection') &&
    combinedJs.includes('SET_COURSE_DIRECTION') &&
    combinedJs.includes('isCourseRotatable'),
    'Dashboard must include interactive compass dial and course rotation controls'
  );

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
  assert.ok(
    remoteHtml.includes('lastSentControlKey') &&
    remoteHtml.includes('player.twaDeg') &&
    remoteHtml.includes('finishCoachBriefingContainer') &&
    remoteHtml.includes('penaltyTargetDeg'),
    'Remote must show unified 360° penalty progress and post-race coach briefing'
  );

  // 5. Versioning checks
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package-lock.json'), 'utf8'));
  assert.strictEqual(pkg.name, 'swlc');
  assert.ok(/^\d+\.\d+\.\d+$/.test(pkg.version), `package.json version must be valid semver, got ${pkg.version}`);
  assert.strictEqual(lock.version, pkg.version);
  assert.strictEqual(bumpVersion('0.0.1'), '0.0.2');
  assert.strictEqual(bumpVersion('0.0.9'), '0.1.0');

  console.log(`✓ Game-only Dashboard hygiene, Bridge pane, Wind flow layer, Remote UI & v${pkg.version} checks verified`);
}

async function run() {
  console.log('=== [TEST] Standalone swlc Verification ===\n');
  testCourseContextAndShore();
  testGameEngineUnits();
  testCoursesAndHangangBus();
  testWorldSailingVisualCollisions();
  testCoachBriefingEngine();
  await testDemoModeEndToEndL1Race();
  await testDemoMarkTouchRecovery();
  await testLiveGameServer();
  await testAdminKeyAuthServer();
  testDashboardAndRemoteHygiene();
  console.log('\n>>> ALL SWLC VERIFICATION TESTS PASSED (100%)! <<<\n');
}

run().catch(err => {
  console.error('\n❌ SWLC TEST FAILED:', err);
  process.exit(1);
});
