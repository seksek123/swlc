/**
 * server.js
 * Standalone Real-time Multiplayer Yacht Race Game Server (SWLC)
 *
 * - Game Mode always active from startup
 * - Express static serving (/dashboard, /remote, /vendor, /fonts, /shared)
 * - Game REST API + WebSocket 20Hz physics / 1Hz delta state sync
 * - Cloudflare Quick Tunnel QR URL support for mobile remote controllers
 */

const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');

// Automatically load .env file if present
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envConfig = fs.readFileSync(envPath, 'utf8');
  envConfig.split('\n').forEach(line => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const idx = trimmed.indexOf('=');
      if (idx !== -1) {
        const k = trimmed.substring(0, idx).trim();
        const v = trimmed.substring(idx + 1).trim();
        if (!process.env[k]) process.env[k] = v;
      }
    }
  });
}

const { CourseContext } = require('./src/engine/courseContext');
const GameEngine = require('./src/engine/gameEngine');
const TunnelService = require('./src/services/tunnelService');
const pkg = require('./package.json');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = (process.env.ADMIN_KEY || '').trim();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const MARKS_FILE = path.join(DATA_DIR, 'custom_marks.json');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const connectedClients = new Set();

// Localhost-only administrator check for race operations
function isLoopbackAddress(ip) {
  if (!ip) return false;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function isLocalHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  const host = hostHeader.trim().toLowerCase();
  if (host.includes('trycloudflare.com')) return false;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
}

function isLocalAdminRequest(req) {
  if (!req || !req.headers) return false;
  if (
    req.headers['cf-connecting-ip'] ||
    req.headers['cf-ray'] ||
    req.headers['x-forwarded-for'] ||
    req.headers['x-forwarded-host']
  ) {
    return false;
  }
  const clientIp = (req.socket && req.socket.remoteAddress) || req.ip;
  return isLoopbackAddress(clientIp) && isLocalHostHeader(req.headers['host']);
}

function extractAdminKeyFromReq(req) {
  if (!req || !req.headers) return '';
  const headerKey = req.headers['x-admin-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  if (Array.isArray(headerKey) && typeof headerKey[0] === 'string' && headerKey[0].trim()) {
    return headerKey[0].trim();
  }
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && /^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, '').trim();
  }
  return '';
}

function isValidAdminKey(providedKey) {
  if (!ADMIN_KEY || typeof providedKey !== 'string') return false;
  const candidate = providedKey.trim();
  if (!candidate) return false;
  const expectedBuf = Buffer.from(ADMIN_KEY, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

function isAdminRequest(req) {
  return isLocalAdminRequest(req) || isValidAdminKey(extractAdminKeyFromReq(req));
}

function requireLocalAdmin(req, res, next) {
  if (!isAdminRequest(req)) {
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      adminKeyEnabled: Boolean(ADMIN_KEY),
      message: ADMIN_KEY
        ? '게임 운영 권한이 필요합니다. 로컬 서버(localhost)에서 접속하거나 대시보드에서 운영자 PIN(ADMIN_KEY)을 인증하세요.'
        : '게임의 시작 및 운영 권한은 로컬 서버 PC(localhost)에서만 가능합니다. (원격 관람 모드)'
    });
  }
  next();
}
const requireAdmin = requireLocalAdmin;

// Tunnel Service for mobile remote controller access
const tunnelService = new TunnelService({
  port: PORT,
  onUrl: (info) => {
    console.log('[Tunnel] Public URL ready:', info.remoteUrl || info.tunnelUrl);
    broadcast({ type: 'TUNNEL_STATUS', data: info });
  }
});

// Middleware & Direct Page Routes (Registered BEFORE express.static so /remote never 301-redirects)
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.get('/shared/hanRiverShore.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'src', 'engine', 'hanRiverShore.js'));
});
app.get('/shared/demoAutopilot.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'src', 'engine', 'demoAutopilot.js'));
});

app.get('/', (req, res) => res.redirect('/dashboard/'));
app.get(['/dashboard', '/dashboard/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'dashboard', 'index.html'));
});
app.get(['/remote', '/remote/'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'remote', 'index.html'));
});
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    const normalized = filePath.replace(/\\/g, '/');
    if (!normalized.includes('/vendor/') && /\.(html|js|css)$/i.test(normalized)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

// Initialize Course Context & Game Engine (Always Active)
const courseContext = new CourseContext({ marksFile: MARKS_FILE });
const gameEngine = new GameEngine(courseContext, (payload) => broadcast(payload));
gameEngine.setGameMode(true);

// Health & Tunnel Info
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    app: pkg.name,
    version: pkg.version,
    gameStatus: gameEngine.status,
    courseType: gameEngine.courseType,
    playerCount: gameEngine.players.size,
    uptimeSec: Math.round(process.uptime())
  });
});

app.get('/api/tunnel', (req, res) => {
  res.json({ success: true, ...tunnelService.getInfo() });
});

app.get('/api/admin/status', (req, res) => {
  res.json({
    success: true,
    isLocal: isLocalAdminRequest(req),
    isAdmin: isAdminRequest(req),
    adminKeyEnabled: Boolean(ADMIN_KEY)
  });
});

app.post('/api/admin/verify', (req, res) => {
  const provided = (req.body && typeof req.body.adminKey === 'string')
    ? req.body.adminKey
    : extractAdminKeyFromReq(req);

  if (isLocalAdminRequest(req)) {
    return res.json({
      success: true,
      isLocal: true,
      isAdmin: true,
      adminKeyEnabled: Boolean(ADMIN_KEY)
    });
  }

  if (!ADMIN_KEY) {
    return res.status(403).json({
      success: false,
      error: 'ADMIN_KEY_NOT_CONFIGURED',
      isLocal: false,
      isAdmin: false,
      adminKeyEnabled: false,
      message: '서버에 원격 운영자 키(ADMIN_KEY)가 설정되어 있지 않습니다.'
    });
  }

  if (isValidAdminKey(provided)) {
    return res.json({
      success: true,
      isLocal: false,
      isAdmin: true,
      adminKeyEnabled: true
    });
  }

  return res.status(403).json({
    success: false,
    error: 'INVALID_ADMIN_KEY',
    isLocal: false,
    isAdmin: false,
    adminKeyEnabled: true,
    message: '운영자 PIN(ADMIN_KEY)이 올바르지 않습니다.'
  });
});

// Game API Endpoints
app.get('/api/game/state', (req, res) => {
  res.json({ success: true, ...gameEngine.getGameState() });
});

app.get('/api/game/briefing', (req, res) => {
  const briefing = gameEngine.getRaceBriefing();
  res.json({ success: !!briefing, briefing });
});

app.post('/api/game/start', requireLocalAdmin, (req, res) => {
  gameEngine.startGameCountdown();
  res.json({ success: true, status: gameEngine.status, countdownSeconds: gameEngine.countdownSeconds });
});

app.post('/api/game/stop', requireLocalAdmin, (req, res) => {
  gameEngine.stopGame();
  res.json({ success: true, status: gameEngine.status, state: gameEngine.getGameState() });
});

app.post('/api/game/reset', requireLocalAdmin, (req, res) => {
  if (gameEngine.status === 'COUNTDOWN_30S' || gameEngine.status === 'RACING') {
    return res.status(400).json({ success: false, error: '게임이 정지(Stop) 상태일 때만 대기/리셋이 가능합니다.' });
  }
  gameEngine.resetGame();
  res.json({ success: true, status: gameEngine.status, state: gameEngine.getGameState() });
});

// Demo Mode API (L1 3-boat showcase: 1 remote-synced hero + 2 faded dashed AI rivals)
app.post('/api/game/demo/start', requireLocalAdmin, (req, res) => {
  const state = gameEngine.startDemoMode(req.body || {});
  res.json({
    success: true,
    isDemoMode: true,
    demoHeroId: gameEngine.demoHeroId,
    state
  });
});

app.post('/api/game/demo/stop', requireLocalAdmin, (req, res) => {
  const state = gameEngine.stopDemoMode();
  res.json({
    success: true,
    isDemoMode: false,
    state
  });
});

app.post('/api/game/course', requireLocalAdmin, (req, res) => {
  const { courseType } = req.body || {};
  if (courseType !== 'L1' && courseType !== 'L2') {
    return res.status(400).json({ success: false, error: 'INVALID_COURSE', message: '코스는 L1 또는 L2만 선택할 수 있습니다.' });
  }
  gameEngine.setCourseType(courseType);
  res.json({ success: true, courseType: gameEngine.courseType, state: gameEngine.getGameState() });
});

app.post('/api/game/wind', requireLocalAdmin, (req, res) => {
  const { speedKnots } = req.body || {};
  const nextSpeed = courseContext.setWindSpeed(speedKnots);
  gameEngine.windSpeed = nextSpeed;
  gameEngine.windDirection = courseContext.windDirection;
  gameEngine.broadcastGameState();
  res.json({ success: true, speedKnots: nextSpeed, direction: courseContext.windDirection });
});

app.post('/api/game/course-direction', requireLocalAdmin, (req, res) => {
  if (gameEngine.status === 'COUNTDOWN_30S' || gameEngine.status === 'RACING') {
    return res.status(400).json({
      success: false,
      error: 'RACE_ACTIVE',
      message: '카운트다운 또는 경기 진행 중에는 경기장 방향을 회전할 수 없습니다.'
    });
  }

  const body = req.body || {};
  let result = null;
  if (body.resetDefault === true) {
    result = courseContext.resetDefaultMarks();
  } else {
    const dir = Number(body.directionDeg);
    if (!Number.isFinite(dir)) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_DIRECTION',
        message: '유효한 경기장 방위각(0°~359°)이 필요합니다.'
      });
    }
    result = courseContext.rotateCourse(dir, { persist: body.persist !== false });
  }

  gameEngine.windDirection = courseContext.windDirection;
  gameEngine.repositionWaitingPlayers();
  broadcast({ type: 'MARKS_UPDATED', marks: courseContext.marks, windDirection: courseContext.windDirection });
  gameEngine.broadcastGameState();
  res.json({ success: true, marks: result.marks, windDirection: result.windDirection });
});

app.get('/api/game/trail-mode', (req, res) => {
  res.json({ success: true, isFullTrailMode: courseContext.isFullTrailMode });
});

app.post('/api/game/trail-mode', requireLocalAdmin, (req, res) => {
  const { isFullTrailMode } = req.body || {};
  if (typeof isFullTrailMode === 'boolean') {
    courseContext.setTrailMode(isFullTrailMode);
    broadcast({ type: 'TRAIL_MODE_UPDATE', data: { isFullTrailMode: courseContext.isFullTrailMode } });
    gameEngine.broadcastGameState();
  }
  res.json({ success: true, isFullTrailMode: courseContext.isFullTrailMode });
});

app.post('/api/game/spawn-bus', requireLocalAdmin, (req, res) => {
  const { direction } = req.body || {};
  let dirArg = direction;
  if (direction === undefined || direction === null) {
    dirArg = Math.random() < 0.5 ? 'G_TO_W' : 'W_TO_G';
  }
  const bus = gameEngine.spawnHangangBus(dirArg);
  res.json({ success: true, bus });
});

app.post('/api/game/join', (req, res) => {
  const { playerId, name } = req.body || {};
  const player = gameEngine.joinPlayer(playerId || `p_${Date.now()}`, name);
  res.json({ success: true, player });
});

app.post('/api/game/control', (req, res) => {
  const { playerId, controls } = req.body || {};
  gameEngine.updatePlayerControl(playerId, controls || {});
  const player = gameEngine.players.get(playerId) || null;
  res.json({ success: !!player, player });
});

// Buoy Marks API
app.get('/api/marks', (req, res) => {
  res.json({
    success: true,
    marks: courseContext.marks,
    windDirection: courseContext.windDirection,
    windSpeed: courseContext.windSpeed
  });
});

app.post('/api/marks', requireLocalAdmin, (req, res) => {
  if (gameEngine.status === 'COUNTDOWN_30S' || gameEngine.status === 'RACING') {
    return res.status(400).json({
      success: false,
      error: 'RACE_ACTIVE',
      message: '카운트다운 또는 경기 진행 중에는 부표 위치를 이동할 수 없습니다.'
    });
  }
  const { markKey, lat, lon } = req.body || {};
  if (!courseContext.updateMark(markKey, lat, lon)) {
    return res.status(400).json({ success: false, error: 'INVALID_MARK', message: '유효하지 않은 마크 또는 좌표입니다.' });
  }
  gameEngine.windDirection = courseContext.windDirection;
  broadcast({ type: 'MARKS_UPDATED', marks: courseContext.marks, windDirection: courseContext.windDirection });
  gameEngine.broadcastGameState();
  res.json({ success: true, marks: courseContext.marks, windDirection: courseContext.windDirection });
});

// WebSocket Server Connections

wss.on('connection', (ws, req) => {
  connectedClients.add(ws);
  ws.send(JSON.stringify({ type: 'SERVER_VERSION', data: { version: pkg.version } }));
  ws.send(JSON.stringify({ type: 'TUNNEL_STATUS', data: tunnelService.getInfo() }));
  ws.send(JSON.stringify({ type: 'GAME_STATE_UPDATE', data: gameEngine.getGameState() }));

  const isLocalWs = isLocalAdminRequest(req);
  let isAdminWs = isLocalWs || isValidAdminKey(extractAdminKeyFromReq(req));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ADMIN_AUTH') {
        if (isLocalWs || isValidAdminKey(msg.adminKey)) {
          isAdminWs = true;
          ws.send(JSON.stringify({ type: 'ADMIN_AUTH_RESULT', data: { isAdmin: true, isLocal: isLocalWs } }));
        } else {
          isAdminWs = isLocalWs;
          ws.send(JSON.stringify({ type: 'ADMIN_AUTH_RESULT', data: { isAdmin: isAdminWs, isLocal: isLocalWs, error: 'INVALID_ADMIN_KEY' } }));
        }
      } else if (msg.type === 'ADMIN_LOGOUT') {
        isAdminWs = isLocalWs;
        ws.send(JSON.stringify({ type: 'ADMIN_AUTH_RESULT', data: { isAdmin: isAdminWs, isLocal: isLocalWs } }));
      } else if (msg.type === 'GAME_JOIN') {
        ws.gamePlayerId = msg.playerId;
        gameEngine.joinPlayer(msg.playerId, msg.name);
      } else if (msg.type === 'GAME_CONTROL') {
        if (isAdminWs || (ws.gamePlayerId && ws.gamePlayerId === msg.playerId)) {
          gameEngine.updatePlayerControl(msg.playerId, msg.controls);
        }
      } else if (msg.type === 'GAME_LEAVE') {
        if (isAdminWs || (ws.gamePlayerId && ws.gamePlayerId === msg.playerId)) {
          gameEngine.removePlayer(msg.playerId);
        } else {
          ws.send(JSON.stringify({ type: 'ERROR', message: '본인 플레이어만 퇴장시킬 수 있습니다.' }));
        }
      } else if (msg.type === 'GAME_START') {
        if (isAdminWs) gameEngine.startGameCountdown();
        else ws.send(JSON.stringify({ type: 'ERROR', message: '게임 시작 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
      } else if (msg.type === 'GAME_STOP') {
        if (isAdminWs) gameEngine.stopGame();
        else ws.send(JSON.stringify({ type: 'ERROR', message: '게임 정지 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
      } else if (msg.type === 'GAME_RESET') {
        if (!isAdminWs) {
          ws.send(JSON.stringify({ type: 'ERROR', message: '게임 리셋 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
        } else if (gameEngine.status === 'COUNTDOWN_30S' || gameEngine.status === 'RACING') {
          ws.send(JSON.stringify({ type: 'ERROR', message: '게임이 정지되었을 때만 대기/리셋이 가능합니다.' }));
        } else {
          gameEngine.resetGame();
        }
      } else if (msg.type === 'SET_COURSE_TYPE' || msg.type === 'GAME_SET_COURSE') {
        if (isAdminWs) gameEngine.setCourseType(msg.courseType);
        else ws.send(JSON.stringify({ type: 'ERROR', message: '코스 설정 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
      } else if (msg.type === 'SET_TRAIL_MODE') {
        if (!isAdminWs) {
          ws.send(JSON.stringify({ type: 'ERROR', message: '항적 모드 변경 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
        } else if (msg.isFullTrailMode !== undefined) {
          courseContext.setTrailMode(msg.isFullTrailMode);
          broadcast({ type: 'TRAIL_MODE_UPDATE', data: { isFullTrailMode: courseContext.isFullTrailMode } });
          gameEngine.broadcastGameState();
        }
      } else if (msg.type === 'SET_COURSE_DIRECTION') {
        if (!isAdminWs) {
          ws.send(JSON.stringify({ type: 'ERROR', message: '경기장 방향 회전 권한은 로컬 서버(localhost) 또는 운영자 인증(ADMIN_KEY)이 필요합니다.' }));
        } else if (gameEngine.status === 'COUNTDOWN_30S' || gameEngine.status === 'RACING') {
          ws.send(JSON.stringify({ type: 'ERROR', message: '카운트다운 또는 경기 진행 중에는 경기장 방향을 회전할 수 없습니다.' }));
        } else {
          if (msg.resetDefault === true) {
            courseContext.resetDefaultMarks();
          } else if (Number.isFinite(Number(msg.directionDeg))) {
            courseContext.rotateCourse(Number(msg.directionDeg), { persist: Boolean(msg.persist) });
          }
          gameEngine.windDirection = courseContext.windDirection;
          gameEngine.repositionWaitingPlayers();
          broadcast({ type: 'MARKS_UPDATED', marks: courseContext.marks, windDirection: courseContext.windDirection });
          gameEngine.broadcastGameState();
        }
      }
    } catch (err) {
      console.warn('[WebSocket] Invalid message:', err.message);
    }
  });

  ws.on('close', () => {
    connectedClients.delete(ws);
    if (ws.gamePlayerId) {
      const p = gameEngine.players.get(ws.gamePlayerId);
      if (p) {
        p.isHibernating = true;
      }
    }
  });

  ws.on('error', (err) => {
    console.warn('[WebSocket] Error:', err.message);
  });
});

function broadcast(payload) {
  let dataStr = null;
  for (const client of connectedClients) {
    if (client.readyState === WebSocket.OPEN) {
      if (client.bufferedAmount > 2 * 1024 * 1024) {
        try { client.terminate(); } catch (_) {}
        connectedClients.delete(client);
        continue;
      }
      if (payload.type === 'GAME_TICK' && client.bufferedAmount > 256 * 1024) {
        continue;
      }
      try {
        if (!dataStr) dataStr = JSON.stringify(payload);
        client.send(dataStr);
      } catch (_) {}
    }
  }
}

// 1Hz Tick Sync (Delta payload for Dashboard & Mobile Remotes)
const tickInterval = setInterval(() => {
  if (connectedClients.size > 0) {
    broadcast({
      type: 'TICK_1HZ',
      timestamp: Date.now(),
      game: gameEngine.getGameTickState()
    });
  }
}, 1000);
if (tickInterval.unref) tickInterval.unref();

server.listen(PORT, () => {
  tunnelService.start();
  console.log(`
==========================================================
 ⛵ 서울수상레포츠센터 요트 레이스 게임 서버 (v${pkg.version})
 - 대시보드 : http://localhost:${PORT}/dashboard
 - 리모콘   : http://localhost:${PORT}/remote
 - 헬스체크 : http://localhost:${PORT}/health
 - 운영인증 : ${ADMIN_KEY ? '로컬 PC 자동 + 원격 ADMIN_KEY 인증 활성' : '로컬 PC(localhost) 전용'}
==========================================================
  `);
});

let isShuttingDown = false;
function handleGracefulShutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearInterval(tickInterval);
  gameEngine.destroy();
  tunnelService.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', handleGracefulShutdown);
process.on('SIGTERM', handleGracefulShutdown);
process.on('exit', () => tunnelService.stop());
