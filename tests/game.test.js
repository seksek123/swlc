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

const { getDistanceMeters, getBearing } = require('../src/engine/lineCrossing');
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

        // Before rounding M2 on last lap (intermediate leg < totalLegs - 1), crossing Start/Finish line must trigger Gate penalty & NOT finish
        if (i === 2) {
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

  // Hangang Bus checks: 1st bus AND subsequent buses must both have 17.6kts & 85m danger radius + outer wake push
  const busCtx = new CourseContext();
  const busGe = new GameEngine(busCtx, () => {});
  try {
    busGe.setGameMode(true);
    const firstBus = busGe.hangangBuses[0];
    assert.strictEqual(firstBus.speedKnots, 17.6, 'First Hangang Bus speedKnots must be 17.6 (+10% from 16.0)');
    assert.strictEqual(firstBus.dangerRadiusM, 85.0, 'First Hangang Bus dangerRadiusM must be 85.0');

    const secondBus = busGe.spawnHangangBus(0);
    assert.strictEqual(secondBus.speedKnots, 17.6, 'Subsequent Hangang Bus speedKnots must be 17.6');
    assert.strictEqual(secondBus.dangerRadiusM, 85.0, 'Subsequent Hangang Bus dangerRadiusM must be 85.0');

    const fullBus = busGe.getGameState().hangangBuses[0];
    const tickBus = busGe.getGameTickState().hangangBuses[0];
    assert.strictEqual(fullBus.speedKnots, 17.6);
    assert.strictEqual(fullBus.dangerRadiusM, 85.0);
    assert.strictEqual(tickBus.speedKnots, 17.6);
    assert.strictEqual(tickBus.dangerRadiusM, 85.0);

    // Place a player 10m from active bus center and run 1 physics step -> dragged at 17.6kts AND pushed out onto wake (>= 60m)
    const rider = busGe.joinPlayer('wake-rider', 'WakeRider');
    busGe.status = 'RACING';
    rider.status = 'RACING';
    const nearPos = movePointMeters(secondBus.lat, secondBus.lon, (secondBus.heading + 45) % 360, 10.0);
    rider.lat = nearPos.lat;
    rider.lon = nearPos.lon;
    busGe.updatePhysics(0.05);

    assert.strictEqual(rider.isDraggedByBus, true, 'Boat inside 85m radius must be caught by Hangang Bus wake');
    assert.strictEqual(rider.speedKnots, 17.6, 'Dragged boat speed must equal 17.6kts');
    const distAfterPush = getDistanceMeters(rider.lat, rider.lon, secondBus.lat, secondBus.lon);
    assert.ok(distAfterPush >= 60.0, `Boat caught near bus center must be offset to outer wake (>=60m), got ${distAfterPush.toFixed(1)}m`);
  } finally {
    busGe.destroy();
  }

  console.log('✓ L1 (7-leg) & L2 (10-leg) courses + Hangang Bus 17.6kts & 85m wake-push verified');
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
    combinedJs.includes('p.lengthPx = 36') &&
    combinedJs.includes('Math.sin(Math.PI * u) * 0.34') &&
    !combinedJs.includes('Math.sin(Math.PI * u) * 0.68'),
    'Dashboard must render bold, elongated Windy-style wind flow arrows at 50% reduced opacity (0.34 peak)'
  );
  assert.ok(
    combinedJs.includes('getHangangBusIconMetrics') &&
    combinedJs.includes('bus.dangerRadiusM || 85.0') &&
    combinedJs.includes('zIndexOffset: 880') &&
    combinedJs.includes('zIndexOffset: 950') &&
    combinedJs.includes("'17.6'"),
    'Dashboard must render proportional Hangang Bus + 85m danger circle, 17.6kt label, and player zIndex > bus zIndex'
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
  testCoursesAndHangangBus();
  await testLiveGameServer();
  testDashboardAndRemoteHygiene();
  console.log('\n>>> ALL YACHT_RACE_GAME VERIFICATION TESTS PASSED (100%)! <<<\n');
}

run().catch(err => {
  console.error('\n❌ YACHT_RACE_GAME TEST FAILED:', err);
  process.exit(1);
});
