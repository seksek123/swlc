/**
 * gameEngine.js
 * Real-time Multiplayer Sailing Game Engine for Seoul Water Leisure Sports Center
 * 
 * Implements:
 * - Real-time SWLC Aerodynamics (AWA, AWS, AoA, Mainsail, Jib, Gennaker, Water Resistance, Rudder Turning)
 * - 30m Rear Start Line Spawning with Unique Vibrant Color Palette
 * - 60-second Official Start Countdown Sequence
 * - World Sailing Rules:
 *   * OCS (Rule 29/30): Early start detection & pre-start side return requirement to clear
 *   * Mark Touch Penalty (Rule 31 & 44): 360° penalty turn detection (tack + gybe)
 *   * Port-side Mark Rounding (Rule 28): Leaving marks on port side
 *   * Course sequence: L1 / L2 course legs and Gate rule
 */

const { getDistanceMeters, getBearing, checkLineCrossing, isNearMark } = require('./lineCrossing');
const { clampToRiverSafeWater } = require('./hanRiverShore');
const {
  checkBoatMarkVisualCollision,
  checkBoatBoatVisualCollision,
  getTackFromHeading,
  adjudicateBoatCollision
} = require('./worldSailingRules');
const { generatePlayerBriefing, generateRaceBriefing } = require('./coachBriefing');
const { computeDemoAutopilotControls, TIER_PROFILES } = require('./demoAutopilot');

// Vibrant, distinct 16-color palette for player yachts
const PLAYER_PALETTE = [
  { hex: '#00f0ff', name: '네온 시안', border: '#0891b2' },
  { hex: '#ff007f', name: '핫 마젠타', border: '#be185d' },
  { hex: '#39ff14', name: '라임 그린', border: '#15803d' },
  { hex: '#ffaa00', name: '앰버 오렌지', border: '#b45309' },
  { hex: '#bf00ff', name: '일렉트릭 바이올렛', border: '#7e22ce' },
  { hex: '#ff3333', name: '크림슨 레드', border: '#b91c1c' },
  { hex: '#00e5ff', name: '스카이 블루', border: '#0369a1' },
  { hex: '#ffea00', name: '선샤인 옐로우', border: '#a16207' },
  { hex: '#00ffaa', name: '아쿠아 에메랄드', border: '#047857' },
  { hex: '#ff1493', name: '딥 핑크', border: '#9d174d' },
  { hex: '#7928ca', name: '로열 퍼플', border: '#581c87' },
  { hex: '#ff6b6b', name: '코랄 레드', border: '#991b1b' },
  { hex: '#48bb78', name: '민트 그린', border: '#22543d' },
  { hex: '#4299e1', name: '마린 블루', border: '#2b6cb0' },
  { hex: '#ed8936', name: '선셋 오렌지', border: '#9c4221' },
  { hex: '#ecc94b', name: '골든 옐로우', border: '#744210' }
];

// Course Definitions for L1 and L2 (World Sailing Course Format)
// L1: Start -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Finish
// L2: Start -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Finish
const COURSE_DEFINITIONS = {
  L1: {
    code: 'L1',
    name: 'L1 코스 (1.5 루프)',
    legs: [
      { leg: 1, target: 'START',  name: '스타트 라인 대기', isStart: true },
      { leg: 2, target: 'MARK1',  name: 'Mark 1 (풍상 마크)', markKey: 'mark1', isPortRounding: true },
      { leg: 3, target: 'MARK2',  name: 'Mark 2 (리치 마크)', markKey: 'mark2', isPortRounding: true },
      { leg: 4, target: 'MARK4',  name: 'Mark 4 (풍하 마크)', markKey: 'mark4', isPortRounding: true, gateRule: true },
      { leg: 5, target: 'MARK1',  name: 'Mark 1 (2차 풍상)', markKey: 'mark1', isPortRounding: true, gateRule: true },
      { leg: 6, target: 'MARK2',  name: 'Mark 2 (2차 리치)', markKey: 'mark2', isPortRounding: true },
      { leg: 7, target: 'FINISH', name: '피니시 라인 (골인)', isFinish: true }
    ]
  },
  L2: {
    code: 'L2',
    name: 'L2 코스 (2.5 루프)',
    legs: [
      { leg: 1, target: 'START',  name: '스타트 라인 대기', isStart: true },
      { leg: 2, target: 'MARK1',  name: 'Mark 1 (풍상 마크)', markKey: 'mark1', isPortRounding: true },
      { leg: 3, target: 'MARK2',  name: 'Mark 2 (리치 마크)', markKey: 'mark2', isPortRounding: true },
      { leg: 4, target: 'MARK4',  name: 'Mark 4 (풍하 마크)', markKey: 'mark4', isPortRounding: true, gateRule: true },
      { leg: 5, target: 'MARK1',  name: 'Mark 1 (2차 풍상)', markKey: 'mark1', isPortRounding: true, gateRule: true },
      { leg: 6, target: 'MARK2',  name: 'Mark 2 (2차 리치)', markKey: 'mark2', isPortRounding: true },
      { leg: 7, target: 'MARK4',  name: 'Mark 4 (2차 풍하)', markKey: 'mark4', isPortRounding: true, gateRule: true },
      { leg: 8, target: 'MARK1',  name: 'Mark 1 (3차 풍상)', markKey: 'mark1', isPortRounding: true, gateRule: true },
      { leg: 9, target: 'MARK2',  name: 'Mark 2 (3차 리치)', markKey: 'mark2', isPortRounding: true },
      { leg: 10, target: 'FINISH', name: '피니시 라인 (골인)', isFinish: true }
    ]
  }
};

// Hangang River Bus (한강버스) Fairway Coordinates (Nanji District Western Channel)
// Hangang River Bus (한강버스) Fairway Coordinates (Nanji District Western Channel / 서쪽수역 항로)
// Origin 1: Gayang Bridge (가양대교 교각 항로 - navigable river fairway)
// Origin 2: Worldcup Bridge (월드컵대교 교각 항로 - navigable river fairway)
// Follows the western water fairway of Nanji, passing through deep open water between bridges.
const HANGANG_BUS_FAIRWAY = {
  gayang: { lat: 37.5660, lon: 126.8650, name: '가양대교' },
  worldcup: { lat: 37.5535, lon: 126.8920, name: '월드컵대교' }
};

const HANGANG_BUS_SPEED_KNOTS = 17.6;     // +10% from 16.0 knots
const HANGANG_BUS_DANGER_RADIUS_M = 68.0; // Reduced by 20% from 85.0m for tighter fairway racing

class GameEngine {
  constructor(raceManager, broadcastCallback) {
    this.raceManager = raceManager;
    this.broadcast = broadcastCallback || (() => {});

    this.isActive = false;            // Game mode active flag
    this.status = 'WAITING';           // WAITING, COUNTDOWN_30S, RACING, FINISHED
    this.countdownSeconds = 30;        // 30-second countdown for game mode
    this.startTime = null;
    this.elapsedSeconds = 0;
    this.courseType = 'L1';            // L1, L2
    this.players = new Map();          // playerId -> PlayerState
    this.timeMultiplier = 3.0;         // 3x simulation speed progression

    this.physicsInterval = null;       // 20Hz (50ms) physics simulation loop
    this.countdownInterval = null;

    // Environmental parameters (dynamically calculated from Mark 1 towards Start Line Center)
    this.windDirection = this.getCalculatedWindDirection();
    this.windSpeed = 25.0;             // True wind speed in knots (25 knots as requested)

    // Hangang Bus Fleet & Race Clock
    this.hangangBuses = [];
    this.raceTimerSec = 0;
    this.racingElapsedMs = 0;
    this.busCooldownRemainingSec = 0;

    // Pairwise visual boat collision cooldowns & post-race coach briefing snapshot
    this.pairCollisionCooldowns = new Map();
    this.lastRaceBriefing = null;

    // Demo Mode state (L1 3-boat showcase: 1 remote-controlled elite + 2 ghost AI rivals, infinite loop)
    this.isDemoMode = false;
    this.demoHeroId = null;
    this.demoAiMemory = new Map();
    this.demoRoundNumber = 0;
    this.demoRestartTimeout = null;
    this.demoRestartDelayMs = 4500;
    this.demoCountdownSec = 6;
  }

  _createEmptyPlayerStats() {
    return {
      racingTicks: 0,
      totalSpeedSum: 0,
      maxSpeedKnots: 0,
      totalDistanceM: 0,
      optimalTrimTicks: 0,
      luffingTicks: 0,
      stalledTicks: 0,
      noGoTimeTotalSec: 0,
      noGoEntries: 0,
      heavyRudderTicks: 0,
      upwindTicks: 0,
      upwindSpeedSum: 0,
      upwindVmgSum: 0,
      downwindTicks: 0,
      downwindSpeedSum: 0,
      downwindVmgSum: 0,
      gennakerDownwindTicks: 0,
      gennakerUpwindMistakeTicks: 0,
      tackCount: 0,
      gybeCount: 0,
      startCrossDelaySec: null,
      legSplits: []
    };
  }

  _recordIncident(player, { ruleCode, category, title, detail, penaltyType }) {
    if (!player) return;
    if (!Array.isArray(player.incidentLog)) player.incidentLog = [];
    const timeSec = this.startTime ? Math.max(0, (Date.now() - this.startTime) / 1000) : 0;
    player.incidentLog.push({
      timeSec: Math.round(timeSec * 10) / 10,
      ruleCode: ruleCode || 'RRS',
      category: category || 'RULE',
      title: title || '규칙 위반',
      detail: detail || '',
      penaltyType: penaltyType || '페널티 적용'
    });
    if (player.incidentLog.length > 50) player.incidentLog.shift();
  }

  _nudgePlayerLatLonMeters(player, dxEastM, dyNorthM) {
    if (!player) return;
    const cosLat = Math.cos((player.lat * Math.PI) / 180) || 0.7927;
    player.lat += dyNorthM / 111000;
    player.lon += dxEastM / (111000 * cosLat);
    clampToRiverSafeWater(player, this.raceManager.marks, 10.0);
  }

  getRaceBriefing() {
    if (this.lastRaceBriefing) return this.lastRaceBriefing;
    if (this.players.size === 0) return null;
    return generateRaceBriefing(this);
  }

  /**
   * Initialize Infinite Sequential Hangang Bus loop for Game Mode:
   * - Speed: 17.6 knots (+10% from 16.0 knots)
   * - Traverses along the western fairway between Gayang Bridge and Worldcup Bridge.
   * - Infinite appearance: Alternates direction (Gayang <-> Worldcup) continuously until match ends.
   * - Strictly ONE bus active at a time in the race area (zero overlap or crossing).
   * - First bus departs at random delay (5~15s), and each subsequent bus departs after completion + random cooldown (10~25s).
   */
  initHangangBuses() {
    this.raceTimerSec = 0;
    this.busCounter = 1;
    this.nextBusDirection = Math.random() < 0.5 ? 'G_TO_W' : 'W_TO_G'; // 50% chance Gayang first or Worldcup first
    const firstDelay = Math.round((5 + Math.random() * 10) * 10) / 10; // 5.0 ~ 15.0s

    const g = HANGANG_BUS_FAIRWAY.gayang;
    const w = HANGANG_BUS_FAIRWAY.worldcup;
    const bearingGtoW = Math.round(getBearing(g.lat, g.lon, w.lat, w.lon) * 10) / 10; // ~120.3°
    const bearingWtoG = Math.round(getBearing(w.lat, w.lon, g.lat, g.lon) * 10) / 10; // ~300.3°

    const isGtoW = (this.nextBusDirection === 'G_TO_W');
    const start = isGtoW ? g : w;
    const end = isGtoW ? w : g;
    const heading = isGtoW ? bearingGtoW : bearingWtoG;
    const originName = isGtoW ? '가양대교' : '월드컵대교';
    const destName = isGtoW ? '월드컵대교' : '가양대교';

    const firstBus = {
      id: `hangang_bus_1`,
      name: `한강버스 1호`,
      subtitle: `${originName} ➡️ ${destName} (${HANGANG_BUS_SPEED_KNOTS.toFixed(1)}kts)`,
      origin: originName,
      destination: destName,
      startCoord: { lat: start.lat, lon: start.lon },
      endCoord: { lat: end.lat, lon: end.lon },
      lat: start.lat,
      lon: start.lon,
      heading: heading,
      speedKnots: HANGANG_BUS_SPEED_KNOTS,
      active: false,
      completed: false,
      spawnDelaySec: firstDelay,
      trail: [],
      dangerRadiusM: HANGANG_BUS_DANGER_RADIUS_M
    };

    // Alternate direction for next bus
    this.nextBusDirection = isGtoW ? 'W_TO_G' : 'G_TO_W';
    this.nextBusSpawnTimer = null;
    this.hangangBuses = [firstBus];

    console.log(`[HangangBus] 🚌 Infinite Hangang Bus loop initialized (${HANGANG_BUS_SPEED_KNOTS.toFixed(1)}kts, radius ${HANGANG_BUS_DANGER_RADIUS_M}m). Bus 1 departs at ${firstDelay.toFixed(1)}s (${firstBus.subtitle}). Will continue infinitely until race ends.`);
  }

  /**
   * Helper to spawn the next alternating bus in the infinite loop
   */
  createNextBus(direction = null) {
    this.busCounter++;
    const dir = direction || this.nextBusDirection || 'G_TO_W';
    const g = HANGANG_BUS_FAIRWAY.gayang;
    const w = HANGANG_BUS_FAIRWAY.worldcup;

    const bearingGtoW = Math.round(getBearing(g.lat, g.lon, w.lat, w.lon) * 10) / 10; // ~120.3°
    const bearingWtoG = Math.round(getBearing(w.lat, w.lon, g.lat, g.lon) * 10) / 10; // ~300.3°

    const isGtoW = (dir === 'G_TO_W');
    const start = isGtoW ? g : w;
    const end = isGtoW ? w : g;
    const heading = isGtoW ? bearingGtoW : bearingWtoG;
    const originName = isGtoW ? '가양대교' : '월드컵대교';
    const destName = isGtoW ? '월드컵대교' : '가양대교';

    const newBus = {
      id: `hangang_bus_${this.busCounter}`,
      name: `한강버스 ${this.busCounter}호`,
      subtitle: `${originName} ➡️ ${destName} (${HANGANG_BUS_SPEED_KNOTS.toFixed(1)}kts)`,
      origin: originName,
      destination: destName,
      startCoord: { lat: start.lat, lon: start.lon },
      endCoord: { lat: end.lat, lon: end.lon },
      lat: start.lat,
      lon: start.lon,
      heading: heading,
      speedKnots: HANGANG_BUS_SPEED_KNOTS,
      active: true,
      completed: false,
      spawnDelaySec: this.raceTimerSec,
      trail: [{ lat: start.lat, lon: start.lon, time: Date.now() }],
      dangerRadiusM: HANGANG_BUS_DANGER_RADIUS_M
    };

    // Alternate direction for the bus after this one
    this.nextBusDirection = isGtoW ? 'W_TO_G' : 'G_TO_W';
    this.nextBusSpawnTimer = null;
    this.hangangBuses = [newBus]; // Always strictly 1 bus in the fleet
    return newBus;
  }

  /**
   * Manually force-spawn a Hangang Bus (for instant testing or demo)
   * Strictly enforces at most 1 active bus in the race area!
   */
  spawnHangangBus(direction = null) {
    let normalizedDir = null;
    if (direction === 0 || direction === '0' || direction === 'G_TO_W') {
      normalizedDir = 'G_TO_W';
    } else if (direction === 1 || direction === '1' || direction === 'W_TO_G') {
      normalizedDir = 'W_TO_G';
    }
    if (!this.hangangBuses || this.hangangBuses.length === 0) {
      this.initHangangBuses();
    }
    const bus = this.createNextBus(normalizedDir);
    console.log(`[HangangBus] ⚡ Manually spawned ${bus.name}!`);
    this.broadcast({
      type: 'BUS_DEPARTURE_EVENT',
      data: { busId: bus.id, busName: bus.name, origin: bus.origin, destination: bus.destination, heading: bus.heading, speedKnots: bus.speedKnots }
    });
    this.broadcastGameState();
    return bus;
  }

  /**
   * Update Hangang Bus movement along fairway at constant 17.6 knots
   * Enforces sequential single-bus presence in race area and infinite continuity until race ends.
   */
  updateHangangBuses(dt, dtEff, now) {
    if (!this.hangangBuses || this.hangangBuses.length === 0) {
      if (this.status === 'RACING') {
        this.initHangangBuses();
      }
      return;
    }

    const currentBus = this.hangangBuses[0];

    // 1. Check if initial bus is waiting to spawn
    if (currentBus && !currentBus.active && !currentBus.completed) {
      if (this.raceTimerSec >= currentBus.spawnDelaySec) {
        currentBus.active = true;
        currentBus.lat = currentBus.startCoord.lat;
        currentBus.lon = currentBus.startCoord.lon;
        currentBus.trail = [{ lat: currentBus.lat, lon: currentBus.lon, time: now }];
        console.log(`[HangangBus] 🚌 ${currentBus.name} (${currentBus.subtitle}) DEPARTED from ${currentBus.origin} towards ${currentBus.destination} (${(currentBus.speedKnots || HANGANG_BUS_SPEED_KNOTS).toFixed(1)} kts)!`);
        this.broadcast({
          type: 'BUS_DEPARTURE_EVENT',
          data: { busId: currentBus.id, busName: currentBus.name, origin: currentBus.origin, destination: currentBus.destination, heading: currentBus.heading, speedKnots: currentBus.speedKnots }
        });
      }
    }

    // 2. Advance active bus movement at fixed speed (17.6 knots)
    if (currentBus && currentBus.active) {
      const distM = (currentBus.speedKnots * 0.514444) * dtEff;
      const cosLat = Math.cos(currentBus.lat * Math.PI / 180);
      currentBus.lat += (distM * Math.cos(currentBus.heading * Math.PI / 180)) / 111000;
      currentBus.lon += (distM * Math.sin(currentBus.heading * Math.PI / 180)) / (111000 * cosLat);

      // Update trail every 1000ms
      if (!currentBus.lastTrailUpdate || now - currentBus.lastTrailUpdate > 1000) {
        currentBus.trail.push({ lat: currentBus.lat, lon: currentBus.lon, time: now });
        if (currentBus.trail.length > 200) currentBus.trail.shift();
        currentBus.lastTrailUpdate = now;
      }

      // Check arrival at destination bridge
      const distToDest = getDistanceMeters(currentBus.lat, currentBus.lon, currentBus.endCoord.lat, currentBus.endCoord.lon);
      if (distToDest <= 40.0) {
        currentBus.active = false;
        currentBus.completed = true;
        console.log(`[HangangBus] 🏁 ${currentBus.name} reached ${currentBus.destination} and completed passage.`);
        this.broadcast({
          type: 'BUS_ARRIVAL_EVENT',
          data: { busId: currentBus.id, busName: currentBus.name, destination: currentBus.destination }
        });

        // Set random cooldown for the NEXT alternating bus (10~25s)
        const cooldown = Math.round((10 + Math.random() * 15) * 10) / 10;
        this.nextBusSpawnTimer = this.raceTimerSec + cooldown;
        console.log(`[HangangBus] ⏳ Next alternating bus scheduled to depart in ${cooldown.toFixed(1)}s (at race timer ${this.nextBusSpawnTimer.toFixed(1)}s). Infinite loop continuing.`);
      }
    }

    // 3. Infinite Loop: When current bus completes, spawn next alternating bus after cooldown
    if (currentBus && currentBus.completed) {
      if (this.status === 'RACING') {
        if (this.raceTimerSec >= this.nextBusSpawnTimer) {
          const nextBus = this.createNextBus();
          console.log(`[HangangBus] 🔄 Infinite loop: Spawned ${nextBus.name} (${nextBus.subtitle})!`);
          this.broadcast({
            type: 'BUS_DEPARTURE_EVENT',
            data: { busId: nextBus.id, busName: nextBus.name, origin: nextBus.origin, destination: nextBus.destination, heading: nextBus.heading, speedKnots: nextBus.speedKnots }
          });
        }
      }
    }
  }

  /**
   * Dynamically calculate True Wind Direction from Mark 1 towards Start Line Center
   * World Sailing & User Directive: In Game Mode, wind ALWAYS blows strictly from Mark 1 towards Start Line Center!
   * True Wind Direction (TWD) is the direction FROM which the wind blows (bearing Start Center -> Mark 1).
   */
  getCalculatedWindDirection() {
    const rc = this.raceManager && this.raceManager.marks ? this.raceManager.marks.rc : null;
    const pin = this.raceManager && this.raceManager.marks ? this.raceManager.marks.pin : null;
    const m1 = this.raceManager && this.raceManager.marks ? this.raceManager.marks.mark1 : null;
    if (rc && pin && m1) {
      const midLat = (rc.lat + pin.lat) / 2;
      const midLon = (rc.lon + pin.lon) / 2;
      const twd = getBearing(midLat, midLon, m1.lat, m1.lon);
      return Math.round(twd * 10) / 10;
    }
    return 317.2;
  }

  /**
   * Set Game Course Type (L1 or L2)
   */
  setCourseType(type) {
    if (type === 'L1' || type === 'L2') {
      this.courseType = type;
      console.log(`[GameEngine] 🏁 Course changed to: ${this.courseType} (${COURSE_DEFINITIONS[this.courseType].name})`);
      this.broadcastGameState();
      return true;
    }
    return false;
  }

  /**
   * Toggle Game Mode on / off
   */
  setGameMode(enabled) {
    this.isActive = !!enabled;
    console.log(`[GameEngine] 🎮 Game Mode set to: ${this.isActive ? 'ACTIVE' : 'INACTIVE'}`);

    const calculatedTwd = this.getCalculatedWindDirection();
    this.windDirection = calculatedTwd;
    if (this.raceManager) {
      this.raceManager.windDirection = calculatedTwd;
    }

    // Clean slate: completely wipe any existing or test players so 0 boats appear until someone joins via remote QR
    this.players.clear();

    if (this.isActive) {
      this.status = 'WAITING';
      this.countdownSeconds = 30;
      this.startTime = null;
      this.initHangangBuses();
      this.startPhysicsLoop();
    } else {
      this._clearDemoRestartTimer();
      this.stopPhysicsLoop();
      if (this.countdownInterval) {
        clearInterval(this.countdownInterval);
        this.countdownInterval = null;
      }
      this.status = 'WAITING';
      this.hangangBuses = [];
    }

    this.broadcastGameState();
    return this.isActive;
  }

  /**
   * Start 20Hz (50ms) physics loop
   */
  startPhysicsLoop() {
    if (this.physicsInterval) clearInterval(this.physicsInterval);
    const dt = 0.05;
    let tickCount = 0;
    this.physicsInterval = setInterval(() => {
      if (this.isActive && this.players.size > 0) {
        this.updatePhysics(dt);
        tickCount++;
        if (tickCount % 2 === 0) {
          this.broadcast({
            type: 'GAME_TICK',
            data: this.getGameTickState()
          });
        }
      }
    }, 50);
  }

  stopPhysicsLoop() {
    if (this.physicsInterval) {
      clearInterval(this.physicsInterval);
      this.physicsInterval = null;
    }
  }

  /**
   * Calculate 30-meter rear spawn coordinate behind start line (RC - Pin line)
   */
  get30mRearSpawnPosition(index = 0, total = 1) {
    const rc = this.raceManager.marks.rc || { lat: 37.560687, lon: 126.882312 };
    const pin = this.raceManager.marks.pin || { lat: 37.559262, lon: 126.880828 };
    const m1 = this.raceManager.marks.mark1 || { lat: 37.562912, lon: 126.878141 };

    const midLat = (rc.lat + pin.lat) / 2;
    const midLon = (rc.lon + pin.lon) / 2;

    // Start line vector in meters
    const cosLat = Math.cos(midLat * Math.PI / 180);
    const lineDx = (pin.lon - rc.lon) * 111000 * cosLat;
    const lineDy = (pin.lat - rc.lat) * 111000;
    const lineLen = Math.hypot(lineDx, lineDy) || 100;

    // Unit tangent along start line (from RC towards Pin)
    const ux = lineDx / lineLen;
    const uy = lineDy / lineLen;

    // Normal vectors perpendicular to line:
    // n1 = (-uy, ux), n2 = (uy, -ux)
    const n1x = -uy, n1y = ux;
    const n2x = uy, n2y = -ux;

    // Vector towards Mark 1 from line midpoint
    const toM1x = (m1.lon - midLon) * 111000 * cosLat;
    const toM1y = (m1.lat - midLat) * 111000;

    // We want the normal vector pointing AWAY from Mark 1 (into the pre-start area)
    const dot1 = n1x * toM1x + n1y * toM1y;
    const backNx = dot1 < 0 ? n1x : n2x;
    const backNy = dot1 < 0 ? n1y : n2y;

    // 30m rear line (second row staggered 55m behind when fleet > 4)
    const row = Math.floor(index / 4);
    const colIdx = index % 4;
    const rowCount = Math.min(4, Math.max(1, total - row * 4));
    const rearDistanceM = 30.0 + row * 25.0;

    // Deterministic spread across [0.22 .. 0.78] of the line so boats never collide with RC/Pin or each other at spawn
    const spreadFrac = rowCount === 1 ? 0.5 : (0.22 + (colIdx / Math.max(1, rowCount - 1)) * 0.56);
    const lateralOffset = (spreadFrac - 0.5) * (lineLen * 0.65);

    const spawnMeterX = (backNx * rearDistanceM) + (ux * lateralOffset);
    const spawnMeterY = (backNy * rearDistanceM) + (uy * lateralOffset);

    const spawnLat = midLat + (spawnMeterY / 111000);
    const spawnLon = midLon + (spawnMeterX / (111000 * cosLat));

    // Spawn heading: directly head to wind into No-Go Zone (TWA ~ 0°)
    const twd = this.getCalculatedWindDirection();
    this.windDirection = twd;
    if (this.raceManager) this.raceManager.windDirection = twd;
    const spawnHeading = Math.round(twd);

    return {
      lat: spawnLat,
      lon: spawnLon,
      heading: spawnHeading
    };
  }

  /**
   * Player joins the game from mobile remote
   */
  joinPlayer(playerId, playerName = '선수') {
    const existing = this.players.get(playerId);
    if (existing) {
      if (playerName && playerName.trim()) {
        existing.name = playerName.trim();
      }
      existing.isHibernating = false;
      existing.lastSeen = Date.now();
      console.log(`[GameEngine] 📱 Player ${existing.name} reconnected/resumed. Retaining boat state.`);
      this.broadcastGameState();
      return existing;
    }

    const colorIdx = this.players.size % PLAYER_PALETTE.length;
    const colorInfo = PLAYER_PALETTE[colorIdx];
    const spawn = this.get30mRearSpawnPosition(this.players.size, this.players.size + 1);
    const tws = (this.raceManager.windSpeed !== undefined && this.raceManager.windSpeed > 0)
      ? this.raceManager.windSpeed
      : this.windSpeed;

    const player = {
      id: playerId,
      name: playerName.trim() || `선수-${this.players.size + 1}`,
      color: colorInfo.hex,
      colorName: colorInfo.name,
      borderColor: colorInfo.border,
      sailNo: `GM-${String(this.players.size + 1).padStart(2, '0')}`,
      boatClass: 'J/80 Game',

      // Coordinates & Kinematics (Spawned ~30m behind line in No-Go Zone)
      lat: spawn.lat,
      lon: spawn.lon,
      heading: spawn.heading,
      headingFloat: spawn.heading,
      speedKnots: 0.0,           // Standstill in No-Go zone until bearing away!
      heelAngleDeg: 0.0,

      // Controls (from mobile remote)
      rudderAngle: 0.0,          // 0° (Neutral)
      mainSheetAngle: 18.0,      // Mainsail
      jibSheetAngle: 16.0,       // Jib
      isGennakerHoisted: false,  // Gennaker Up/Down toggle

      // Telemetry & Points of Sail (In-Irons / No-Go Zone)
      twaDeg: 0,
      pointOfSail: '노고존',
      pointOfSailEn: 'No-Go Zone',
      pointOfSailCode: 'NO_GO',
      tack: getTackFromHeading(spawn.heading, this.windDirection),
      awaDeg: 0.0,               // Apparent Wind Angle = 0° (head-to-wind)
      awsKnots: parseFloat(tws.toFixed(1)),
      isOptimalTrim: false,
      isLuffing: true,
      isStalled: false,
      inNoGo: true,
      noGoTimeSec: 5.0,
      noGoEntrySpeed: 0.0,

      // World Sailing Rules State
      status: 'WAITING',         // WAITING, RACING, FINISHED, OCS, DSQ
      isOcs: false,              // OCS tag (must return below start line to clear)
      isPenalized: false,        // 360° penalty tag (mark touch foul)
      isGatePenalized: false,    // Gate rule violation (cutting through Start Line when closed)
      isDraggedByBus: false,     // True when dragged by Hangang Bus wake
      draggedRemainingSec: 0,    // 5.0s countdown
      draggedHeading: 0,         // Heading along which boat is dragged
      draggedSpeedKnots: HANGANG_BUS_SPEED_KNOTS,
      draggedSideSign: 1,
      draggedBusName: null,      // Name of bus that caught the boat
      draggedImmunitySec: 0,     // Immunity cooldown after release
      hasActivePenalty: false,   // True if any penalty active -> drops to last place in rank
      penaltyReason: null,
      markTouchReason: null,
      penaltySignedDeg: 0,
      penaltyRotatedDeg: 0,      // Accumulated turn rotation towards penaltyTargetDeg (360°)
      penaltyTargetDeg: 360,
      lastPenaltyClearedTime: 0, // Timestamp when last penalty was completed
      lastTackChangeTime: 0,
      lastHeading: spawn.heading,
      lastHeadingFloat: spawn.heading,
      incidentLog: [],
      stats: this._createEmptyPlayerStats(),
      coachBriefing: null,

      // Course Rounding Progress & Real-time Ranking
      leg: 1,                    // 1: Pre-start/Start, then follows L1 / L2 legs
      hasPassedStart: false,
      marksRounded: [],
      finishRank: null,
      finishTime: null,
      elapsedSeconds: null,
      rank: 1,
      distRemaining: 1500,

      // Trail for boat wake
      trail: [{ lat: spawn.lat, lon: spawn.lon, time: Date.now() }],
      lastTrailUpdate: Date.now(),
      lastSeen: Date.now()
    };

    this.players.set(playerId, player);
    console.log(`[GameEngine] ⛵ Player joined: ${player.name} (${player.colorName}, ${player.color}) at 30m rear start.`);

    this.broadcastGameState();
    return player;
  }

  /**
   * Player leaves game
   */
  removePlayer(playerId) {
    if (this.players.has(playerId)) {
      const p = this.players.get(playerId);
      this.players.delete(playerId);
      console.log(`[GameEngine] Player removed: ${p.name}`);
      this.broadcastGameState();
    }
  }

  /**
   * Receive mobile remote control inputs (20Hz)
   */
  updatePlayerControl(playerId, { rudderAngle, mainSheetAngle, jibSheetAngle, isGennakerHoisted }) {
    const player = this.players.get(playerId);
    if (!player) return;

    if (player.isDraggedByBus) {
      // Controls completely locked while being dragged by Hangang Bus wake
      player.lastSeen = Date.now();
      return;
    }

    if (rudderAngle !== undefined && !isNaN(rudderAngle)) {
      // Clamp rudder between -35° and +35°
      player.rudderAngle = Math.max(-35, Math.min(35, parseFloat(rudderAngle)));
    }
    if (mainSheetAngle !== undefined && !isNaN(mainSheetAngle)) {
      player.mainSheetAngle = Math.max(8, Math.min(85, parseFloat(mainSheetAngle)));
    }
    if (jibSheetAngle !== undefined && !isNaN(jibSheetAngle)) {
      player.jibSheetAngle = Math.max(6, Math.min(75, parseFloat(jibSheetAngle)));
    }
    if (isGennakerHoisted !== undefined) {
      player.isGennakerHoisted = !!isGennakerHoisted;
    }
    player.lastSeen = Date.now();
  }

  /**
   * Start Start Countdown (defaults to 30s; Demo Mode uses shorter countdown)
   */
  startGameCountdown(durationSec = 30) {
    const sec = Math.max(3, Math.round(Number(durationSec) || 30));
    this.isActive = true;
    this.status = 'COUNTDOWN_30S';
    this.countdownSeconds = sec;
    this.startTime = Date.now() + sec * 1000;
    this.pairCollisionCooldowns.clear();
    this.lastRaceBriefing = null;
    this.initHangangBuses();

    const rc = this.raceManager.marks.rc;
    const pin = this.raceManager.marks.pin;

    // Reset race progress for all players while keeping positions and checking pre-start OCS
    for (const p of this.players.values()) {
      const side = this.checkSideOfStartLine(p.lat, p.lon, rc, pin);
      p.incidentLog = [];
      p.stats = this._createEmptyPlayerStats();
      p.coachBriefing = null;
      p.lastTackChangeTime = 0;
      p.penaltyTargetDeg = 360;
      if (side === 'COURSE_SIDE' || p.isOcs) {
        p.isOcs = true;
        p.status = 'OCS';
        p.hasActivePenalty = true;
        p.penaltyReason = 'OCS (조기 출발 반칙 - 출발선 후방 복귀 필요)';
        this._recordIncident(p, {
          ruleCode: 'RRS-29',
          category: 'OCS',
          title: 'OCS 조기 출발 반칙',
          detail: '카운트다운 시작 시 출발선 코스 측에 위치해 출발선 후방 복귀 의무가 발생했습니다.',
          penaltyType: '출발선 후방 복귀'
        });
      } else {
        p.isOcs = false;
        p.status = 'WAITING';
        p.hasActivePenalty = false;
        p.penaltyReason = null;
      }
      p.isPenalized = false;
      p.isGatePenalized = false;
      p.isDraggedByBus = false;
      p.draggedRemainingSec = 0;
      p.draggedHeading = 0;
      p.draggedSpeedKnots = HANGANG_BUS_SPEED_KNOTS;
      p.draggedSideSign = 1;
      p.draggedBusName = null;
      p.draggedImmunitySec = 0;
      p.penaltySignedDeg = 0;
      p.penaltyRotatedDeg = 0;
      p.markTouchReason = null;
      p.lastHeading = p.heading;
      p.lastHeadingFloat = p.headingFloat !== undefined ? p.headingFloat : p.heading;
      p.marksRounded = [];
      p.hasPassedStart = false;
      p.hasPassedM1 = false;
      p.hasPassedM2 = false;
      p.hasPassedGate = false;
      p.finishRank = null;
      p.finishTime = null;
      p.elapsedSeconds = null;
      p.leg = 1;
    }

    if (this.countdownInterval) clearInterval(this.countdownInterval);
    this.countdownInterval = setInterval(() => {
      this.countdownSeconds--;
      if (this.countdownSeconds <= 0) {
        clearInterval(this.countdownInterval);
        this.countdownInterval = null;
        this.triggerStartGun();
      } else {
        this.broadcastCountdown();
      }
    }, 1000);

    this.calculateLiveRankings();
    this.broadcastGameState();
    console.log(`[GameEngine] 🏁 Game ${sec}-second countdown started!`);
  }

  /**
   * Start Demo Mode (L1 Course Showcase):
   * - Spawns 3 virtual yachts:
   *   1) `demo_hero` (ELITE, solid/crisp): controlled STRICTLY via external GAME_CONTROL / /api/game/control messages
   *   2) `demo_ai_1` (UPPER_MID, faded/dashed ghost): autonomous server-side rival
   *   3) `demo_ai_2` (MID, faded/dashed ghost): autonomous server-side rival
   */
  _clearDemoRestartTimer() {
    if (this.demoRestartTimeout) {
      clearTimeout(this.demoRestartTimeout);
      this.demoRestartTimeout = null;
    }
  }

  _scheduleDemoAutoRestart(delayMs) {
    if (!this.isDemoMode) return;
    this._clearDemoRestartTimer();
    const waitMs = Math.max(100, Number(delayMs) || this.demoRestartDelayMs || 4500);
    this.demoRestartTimeout = setTimeout(() => {
      this.demoRestartTimeout = null;
      if (!this.isDemoMode) return;
      console.log(`[GameEngine] ♾️ Demo Mode infinite loop: starting Round ${(this.demoRoundNumber || 1) + 1}...`);
      this.startDemoMode({
        countdownSeconds: this.demoCountdownSec || 8,
        restartDelayMs: this.demoRestartDelayMs || 4500,
        isAutoRestart: true
      });
    }, waitMs);
  }

  startDemoMode(options = {}) {
    this._clearDemoRestartTimer();
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }

    this.demoRoundNumber = (options && options.isAutoRestart) ? ((this.demoRoundNumber || 0) + 1) : 1;
    if (options && options.countdownSeconds !== undefined) {
      this.demoCountdownSec = options.countdownSeconds;
    } else if (!this.demoCountdownSec) {
      this.demoCountdownSec = 8;
    }
    if (options && options.restartDelayMs !== undefined) {
      this.demoRestartDelayMs = Math.max(100, Number(options.restartDelayMs) || 4500);
    }

    this.players.clear();
    this.demoAiMemory.clear();
    this.pairCollisionCooldowns.clear();
    this.lastRaceBriefing = null;
    this.courseType = 'L1';
    this.isDemoMode = true;
    this.demoHeroId = 'demo_hero';
    this.isActive = true;
    this.status = 'WAITING';

    const rc = this.raceManager.marks.rc || { lat: 37.560687, lon: 126.882312 };
    const pin = this.raceManager.marks.pin || { lat: 37.559262, lon: 126.880828 };
    const m1 = this.raceManager.marks.mark1 || { lat: 37.562912, lon: 126.878141 };
    const midLat = (rc.lat + pin.lat) / 2;
    const midLon = (rc.lon + pin.lon) / 2;
    const cosLat = Math.cos(midLat * Math.PI / 180);
    const toM1x = (m1.lon - midLon) * 111000 * cosLat;
    const toM1y = (m1.lat - midLat) * 111000;
    const lenM1 = Math.hypot(toM1x, toM1y) || 1;
    const backNx = -toM1x / lenM1;
    const backNy = -toM1y / lenM1;
    const twd = this.getCalculatedWindDirection();
    // Spawn on clean parallel STARBOARD close-reach heading (-52° off wind) so boats never cross paths at pre-start
    const startHeading = Math.round((twd - 52 + 360) % 360);

    const demoSpecs = [
      {
        id: 'demo_hero',
        name: '리모콘호',
        sailNo: 'RM-1',
        color: '#00f0ff',
        borderColor: '#0891b2',
        colorName: '네온 시안',
        slotFrac: 0.24,
        rearDistM: 36,
        isDemoHero: true,
        isDemoGhost: false,
        isDemoBot: false,
        demoTier: 'ELITE'
      },
      {
        id: 'demo_ai_1',
        name: '데모1호',
        sailNo: 'DM-1',
        color: '#ff007f',
        borderColor: '#be185d',
        colorName: '핫 마젠타',
        slotFrac: 0.44,
        rearDistM: 62,
        isDemoHero: false,
        isDemoGhost: true,
        isDemoBot: true,
        demoTier: 'UPPER_MID'
      },
      {
        id: 'demo_ai_2',
        name: '데모2호',
        sailNo: 'DM-2',
        color: '#ffaa00',
        borderColor: '#b45309',
        colorName: '앰버 오렌지',
        slotFrac: 0.16,
        rearDistM: 82,
        isDemoHero: false,
        isDemoGhost: true,
        isDemoBot: true,
        demoTier: 'MID'
      }
    ];

    const tws = (this.raceManager.windSpeed !== undefined && this.raceManager.windSpeed > 0)
      ? this.raceManager.windSpeed
      : this.windSpeed;

    demoSpecs.forEach((spec, idx) => {
      const slotLat = rc.lat + (pin.lat - rc.lat) * spec.slotFrac;
      const slotLon = rc.lon + (pin.lon - rc.lon) * spec.slotFrac;
      const lat = slotLat + (backNy * spec.rearDistM) / 111000;
      const lon = slotLon + (backNx * spec.rearDistM) / (111000 * cosLat);
      this.players.set(spec.id, {
        id: spec.id,
        name: spec.name,
        color: spec.color,
        colorName: spec.colorName,
        borderColor: spec.borderColor,
        sailNo: spec.sailNo,
        boatClass: 'J/80 Demo',
        isDemoHero: spec.isDemoHero,
        isDemoGhost: spec.isDemoGhost,
        isDemoBot: spec.isDemoBot,
        demoTier: spec.demoTier,

        lat,
        lon,
        heading: startHeading,
        headingFloat: startHeading,
        speedKnots: 3.8,
        heelAngleDeg: 5.0,

        rudderAngle: 0.0,
        mainSheetAngle: 64.0,
        jibSheetAngle: 58.0,
        isGennakerHoisted: false,

        twaDeg: 52,
        pointOfSail: '클로즈홀드',
        pointOfSailEn: 'Close-Hauled',
        pointOfSailCode: 'CLOSE_HAULED',
        tack: getTackFromHeading(startHeading, twd),
        awaDeg: 40.0,
        awsKnots: parseFloat(tws.toFixed(1)),
        isOptimalTrim: false,
        isLuffing: false,
        isStalled: false,
        inNoGo: false,
        noGoTimeSec: 0,
        noGoEntrySpeed: null,

        status: 'WAITING',
        isOcs: false,
        isPenalized: false,
        isGatePenalized: false,
        isDraggedByBus: false,
        draggedRemainingSec: 0,
        draggedHeading: 0,
        draggedSpeedKnots: HANGANG_BUS_SPEED_KNOTS,
        draggedSideSign: 1,
        draggedBusName: null,
        draggedImmunitySec: 0,
        hasActivePenalty: false,
        penaltyReason: null,
        markTouchReason: null,
        penaltySignedDeg: 0,
        penaltyRotatedDeg: 0,
        penaltyTargetDeg: 360,
        lastPenaltyClearedTime: 0,
        lastTackChangeTime: 0,
        lastHeading: startHeading,
        lastHeadingFloat: startHeading,
        incidentLog: [],
        stats: this._createEmptyPlayerStats(),
        coachBriefing: null,

        leg: 1,
        hasPassedStart: false,
        marksRounded: [],
        finishRank: null,
        finishTime: null,
        elapsedSeconds: null,
        rank: idx + 1,
        distRemaining: 1500,

        trail: [{ lat, lon, time: Date.now() }],
        lastTrailUpdate: Date.now(),
        lastSeen: Date.now()
      });
    });

    const countdownSec = this.demoCountdownSec || 6;
    this.startGameCountdown(countdownSec);
    this.startPhysicsLoop();
    console.log(`[GameEngine] 🎬 Demo Mode Round #${this.demoRoundNumber} STARTED on Course L1 (Hero: ${this.demoHeroId}, AI rivals: 2)`);
    return this.getGameState();
  }

  /**
   * Stop Demo Mode and return Game Engine cleanly to empty WAITING state
   */
  stopDemoMode() {
    this._clearDemoRestartTimer();
    this.isDemoMode = false;
    this.demoHeroId = null;
    this.demoRoundNumber = 0;
    this.demoAiMemory.clear();
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }
    this.players.clear();
    this.isActive = true;
    this.resetGame();
    console.log('[GameEngine] ⏹️ Demo Mode STOPPED and reset to WAITING.');
    return this.getGameState();
  }

  /**
   * Start Gun fires (T=0)
   */
  triggerStartGun() {
    this.status = 'RACING';
    this.countdownSeconds = 0;
    this.startTime = Date.now();
    this.racingElapsedMs = 0;

    const rc = this.raceManager.marks.rc;
    const pin = this.raceManager.marks.pin;

    // Check OCS for each player at the gun (Rule 29/30)
    for (const p of this.players.values()) {
      const side = this.checkSideOfStartLine(p.lat, p.lon, rc, pin);
      if (side === 'COURSE_SIDE' || p.isOcs) {
        const wasOcs = !!p.isOcs;
        p.isOcs = true;
        p.status = 'OCS';
        p.hasActivePenalty = true;
        p.penaltyReason = 'OCS (조기 출발 반칙 - 출발선 후방 복귀 필요)';
        if (!wasOcs) {
          this._recordIncident(p, {
            ruleCode: 'RRS-29',
            category: 'OCS',
            title: 'OCS 조기 출발 반칙',
            detail: '스타트 건 순간 출발선 코스 측에 위치해 출발선 후방 복귀 의무가 발생했습니다.',
            penaltyType: '출발선 후방 복귀'
          });
        }
        console.log(`[GameEngine] ⚠️ OCS VIOLATION: ${p.name} is over early at the start gun!`);
      } else {
        p.isOcs = false;
        p.status = 'RACING';
        p.hasActivePenalty = false;
        p.penaltyReason = null;
      }
    }

    this.calculateLiveRankings();
    this.broadcastGameState();
    this.broadcast({
      type: 'GAME_START_GUN',
      data: { message: '🏁 레이스 스타트! 경기 시작!' }
    });
  }

  /**
   * Reset game back to pre-start lineup
   */
  resetGame() {
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }

    this.status = 'WAITING';
    this.countdownSeconds = 30;
    this.startTime = null;
    this.elapsedSeconds = 0;
    this.pairCollisionCooldowns.clear();
    this.lastRaceBriefing = null;
    this.initHangangBuses();

    let idx = 0;
    const total = this.players.size;
    for (const p of this.players.values()) {
      const spawn = this.get30mRearSpawnPosition(idx, total);
      p.lat = spawn.lat;
      p.lon = spawn.lon;
      p.heading = spawn.heading;
      p.headingFloat = spawn.heading;
      p.tack = getTackFromHeading(spawn.heading, this.windDirection);
      p.speedKnots = 0.0;
      p.heelAngleDeg = 0.0;
      p.rudderAngle = 0.0;
      p.mainSheetAngle = 18.0;
      p.jibSheetAngle = 16.0;
      p.isGennakerHoisted = false;
      p.awaDeg = 0.0;
      p.inNoGo = true;
      p.isLuffing = true;
      p.isOptimalTrim = false;
      p.noGoTimeSec = 5.0;
      p.noGoEntrySpeed = 0.0;
      p.status = 'WAITING';
      p.isOcs = false;
      p.isPenalized = false;
      p.isGatePenalized = false;
      p.isDraggedByBus = false;
      p.draggedRemainingSec = 0;
      p.draggedHeading = 0;
      p.draggedSpeedKnots = HANGANG_BUS_SPEED_KNOTS;
      p.draggedSideSign = 1;
      p.draggedBusName = null;
      p.draggedImmunitySec = 0;
      p.hasActivePenalty = false;
      p.penaltySignedDeg = 0;
      p.penaltyRotatedDeg = 0;
      p.penaltyTargetDeg = 360;
      p.lastTackChangeTime = 0;
      p.markTouchReason = null;
      p.penaltyReason = null;
      p.incidentLog = [];
      p.stats = this._createEmptyPlayerStats();
      p.coachBriefing = null;
      p.lastHeading = spawn.heading;
      p.lastHeadingFloat = spawn.heading;
      p.leg = 1;
      p.hasPassedStart = false;
      p.hasPassedM1 = false;
      p.hasPassedM2 = false;
      p.hasPassedGate = false;
      p.marksRounded = [];
      p.finishRank = null;
      p.finishTime = null;
      p.elapsedSeconds = null;
      p.trail = [{ lat: spawn.lat, lon: spawn.lon, time: Date.now() }];
      idx++;
    }

    this.calculateLiveRankings();
    this.broadcastGameState();
    console.log('[GameEngine] 🔄 Game reset to pre-start WAITING state (in No-Go Zone).');
  }

  /**
   * Align waiting/stopped boats cleanly behind the rotated start line along the updated wind axis.
   */
  repositionWaitingPlayers() {
    this.windDirection = this.getCalculatedWindDirection();
    if (this.status !== 'WAITING' && this.status !== 'STOPPED') {
      return;
    }

    let idx = 0;
    const total = this.players.size;
    const now = Date.now();
    for (const p of this.players.values()) {
      const spawn = this.get30mRearSpawnPosition(idx, total);
      p.lat = spawn.lat;
      p.lon = spawn.lon;
      p.heading = spawn.heading;
      p.headingFloat = spawn.heading;
      p.lastHeading = spawn.heading;
      p.lastHeadingFloat = spawn.heading;
      p.tack = getTackFromHeading(spawn.heading, this.windDirection);
      p.trail = [{ lat: spawn.lat, lon: spawn.lon, time: now }];
      idx++;
    }
    this.calculateLiveRankings();
  }

  /**
   * Stop / Pause game execution
   */
  stopGame() {
    this._clearDemoRestartTimer();
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }

    this.status = 'STOPPED';

    // Freeze all boats at current positions
    for (const p of this.players.values()) {
      p.speedKnots = 0.0;
    }

    if (this.startTime !== null && this.players.size > 0) {
      this.lastRaceBriefing = generateRaceBriefing(this);
    }

    console.log('[GameEngine] ⏹️ Game STOPPED by dashboard control.');
    this.broadcastGameState();
    this.broadcast({
      type: 'GAME_STATUS_UPDATE',
      data: { status: 'STOPPED', message: '게임이 정지(Stop)되었습니다.' }
    });
  }

  /**
   * Place a wake-dragged boat onto the outer side-aft wake of the Hangang Bus so it is never buried under the hull.
   */
  _applyBusWakeOffset(player, bus, targetDistM) {
    const wakeAngleRad = (((bus.heading + (player.draggedSideSign || 1) * 105 + 360) % 360) * Math.PI) / 180;
    const cosLat = Math.cos(bus.lat * Math.PI / 180);
    player.lat = bus.lat + (targetDistM * Math.cos(wakeAngleRad)) / 111000;
    player.lon = bus.lon + (targetDistM * Math.sin(wakeAngleRad)) / (111000 * cosLat);
    clampToRiverSafeWater(player, this.raceManager.marks, 10.0);
  }

  /**
   * Synchronize composite penalty flags and reason by priority without wiping other active penalties
   */
  syncPenaltyState(player) {
    player.hasActivePenalty = !!(player.isOcs || player.isPenalized || player.isGatePenalized || player.isDraggedByBus);
    if (player.isDraggedByBus) {
      player.penaltyReason = `한강버스(${player.draggedBusName || '한강버스'}) ${Math.round(HANGANG_BUS_DANGER_RADIUS_M)}m 접근 페널티: 5초간 진행방향으로 끌려감`;
    } else if (player.isOcs) {
      player.penaltyReason = 'OCS (조기 출발 반칙 - 출발선 후방 복귀 필요)';
    } else if (player.isGatePenalized) {
      player.penaltyReason = 'Gate 통과 반칙 (Start라인 금지구역 통과)';
    } else if (player.isPenalized) {
      const targetDeg = player.penaltyTargetDeg || 360;
      player.penaltyReason = player.markTouchReason || `RRS ${targetDeg}° 벌칙 회항`;
    } else {
      player.penaltyReason = null;
    }
  }

  /**
   * Main 20Hz (50ms) Physics Step
   */
  updatePhysics(dt = 0.05) {
    if (this.status === 'STOPPED') {
      return; // Game is stopped: boat positions & kinematics frozen
    }
    const timeScale = this.timeMultiplier || 3.0; // 3x speed progression requested by user
    const dtEff = dt * timeScale;

    const tws = (this.raceManager.windSpeed !== undefined && this.raceManager.windSpeed > 0)
      ? this.raceManager.windSpeed
      : this.windSpeed;
    const twdDeg = this.getCalculatedWindDirection();
    this.windDirection = twdDeg;
    if (this.raceManager) {
      this.raceManager.windDirection = twdDeg;
    }

    const rc = this.raceManager.marks.rc;
    const pin = this.raceManager.marks.pin;
    const m1 = this.raceManager.marks.mark1;
    const m2 = this.raceManager.marks.mark2;
    const m3 = this.raceManager.marks.mark3;
    const m4 = this.raceManager.marks.mark4;

    const now = Date.now();

    if (this.status === 'COUNTDOWN_30S' || this.status === 'RACING') {
      this.raceTimerSec = (this.raceTimerSec || 0) + dt;
    }
    if (this.status === 'RACING') {
      this.racingElapsedMs = (this.racingElapsedMs || 0) + Math.round(dt * 1000);
    }
    const ruleClockMs = (this.status === 'RACING' && this.startTime)
      ? (this.startTime + (this.racingElapsedMs || 0))
      : now;
    const ruleStepMs = Math.max(1, Math.round(dt * 1000));

    // Hangang Bus Fairway Navigation & Automated Passage Scheduling
    this.updateHangangBuses(dt, dtEff, now);

    // Demo Mode: Server-side autopilot drives ONLY ghost rival bots (isDemoBot === true).
    // `demo_hero` (isDemoBot === false) MUST ONLY respond to incoming Remote controls!
    if (this.isDemoMode && (this.status === 'COUNTDOWN_30S' || this.status === 'RACING')) {
      const playersSnapshot = Array.from(this.players.values());
      for (const p of playersSnapshot) {
        if (!p.isDemoBot || p.status === 'FINISHED') continue;
        let mem = this.demoAiMemory.get(p.id);
        if (!mem) {
          mem = {};
          this.demoAiMemory.set(p.id, mem);
        }
        const ctrl = computeDemoAutopilotControls(p, {
          gameStatus: this.status,
          countdownSeconds: this.countdownSeconds,
          courseType: this.courseType,
          windDirection: twdDeg,
          windSpeed: tws,
          marks: this.raceManager.marks,
          hangangBuses: this.hangangBuses,
          players: playersSnapshot,
          memory: mem
        });
        const tierProfile = TIER_PROFILES[p.demoTier] || TIER_PROFILES.UPPER_MID;
        const alpha = ctrl.isYielding ? 0.90 : (tierProfile.reactionAlpha || 0.55);
        this.updatePlayerControl(p.id, {
          rudderAngle: Math.round(p.rudderAngle + (ctrl.rudderAngle - p.rudderAngle) * alpha),
          mainSheetAngle: Math.round(p.mainSheetAngle + (ctrl.mainSheetAngle - p.mainSheetAngle) * alpha),
          jibSheetAngle: Math.round(p.jibSheetAngle + (ctrl.jibSheetAngle - p.jibSheetAngle) * alpha),
          isGennakerHoisted: ctrl.isGennakerHoisted
        });
      }
    }

    for (const player of this.players.values()) {
      if (player.status === 'FINISHED') continue;

      const prevLat = player.lat;
      const prevLon = player.lon;
      const prevHeading = player.heading;

      // 0. Hangang Bus Proximity & Wake Dragging Penalty Check
      if (player.isDraggedByBus) {
        // Player is currently being dragged along Hangang Bus heading for 5.0 seconds
        const dragSpeed = player.draggedSpeedKnots || HANGANG_BUS_SPEED_KNOTS;
        player.draggedRemainingSec -= dt;
        player.heading = player.draggedHeading;
        player.headingFloat = player.draggedHeading;
        player.rudderAngle = 0.0;
        player.speedKnots = dragSpeed;

        const dragDistM = (dragSpeed * 0.514444) * dtEff;
        const cosLat = Math.cos(player.lat * Math.PI / 180);
        player.lat += (dragDistM * Math.cos(player.draggedHeading * Math.PI / 180)) / 111000;
        player.lon += (dragDistM * Math.sin(player.draggedHeading * Math.PI / 180)) / (111000 * cosLat);
        clampToRiverSafeWater(player, this.raceManager.marks, 10.0);

        if (this.hangangBuses) {
          for (const bus of this.hangangBuses) {
            if (!bus.active) continue;
            const dangerRadius = bus.dangerRadiusM || HANGANG_BUS_DANGER_RADIUS_M;
            const distNow = getDistanceMeters(player.lat, player.lon, bus.lat, bus.lon);
            if (distNow < dangerRadius * 0.78) {
              this._applyBusWakeOffset(player, bus, dangerRadius * 0.88);
              break;
            }
          }
        }

        if (player.draggedRemainingSec <= 0) {
          // 5 seconds penalty completed! Release player to resume racing freely
          player.isDraggedByBus = false;
          player.draggedRemainingSec = 0;
          player.draggedImmunitySec = 8.0; // 8s immunity cooldown to prevent immediate re-drag
          player.speedKnots = 8.0;
          this.syncPenaltyState(player);
          console.log(`[GameEngine] ✅ ${player.name} released from Hangang Bus dragging penalty! Control restored.`);
          this.broadcast({
            type: 'BUS_PENALTY_CLEARED',
            data: { playerId: player.id, playerName: player.name }
          });
        }

        // Record wake trail
        if (now - player.lastTrailUpdate > 1000) {
          player.trail.push({ lat: player.lat, lon: player.lon, time: now });
          if (player.trail.length > 500) player.trail.shift();
          player.lastTrailUpdate = now;
        }

        this.evaluateGameRules(player, { lat: prevLat, lon: prevLon, time: ruleClockMs - ruleStepMs }, { lat: player.lat, lon: player.lon, time: ruleClockMs });
        continue;
      } else {
        if (player.draggedImmunitySec > 0) {
          player.draggedImmunitySec -= dt;
        } else if (this.hangangBuses) {
          for (const bus of this.hangangBuses) {
            if (!bus.active) continue;
            const dangerRadius = bus.dangerRadiusM || HANGANG_BUS_DANGER_RADIUS_M;
            const distToBus = getDistanceMeters(player.lat, player.lon, bus.lat, bus.lon);
            if (distToBus <= dangerRadius) {
              const relBrg = ((getBearing(bus.lat, bus.lon, player.lat, player.lon) - bus.heading + 540) % 360) - 180;
              const sideSign = relBrg >= 0 ? 1 : -1;
              player.isDraggedByBus = true;
              player.draggedRemainingSec = 5.0; // 5.0 seconds
              player.draggedHeading = bus.heading;
              player.draggedSideSign = sideSign;
              player.draggedSpeedKnots = bus.speedKnots || HANGANG_BUS_SPEED_KNOTS;
              player.draggedBusName = bus.name;
              player.speedKnots = player.draggedSpeedKnots;
              player.heading = bus.heading;
              player.headingFloat = bus.heading;
              player.rudderAngle = 0.0;
              player.hasActivePenalty = true;
              player.penaltyReason = `한강버스(${bus.name}) ${Math.round(dangerRadius)}m 접근 페널티: 5초간 진행방향으로 끌려감`;
              this._recordIncident(player, {
                ruleCode: 'BUS-68M',
                category: 'HANGANG_BUS',
                title: `한강버스(${bus.name}) 항주파 흡입`,
                detail: `${bus.name} 안전 반경 ${Math.round(dangerRadius)}m 이내(${Math.round(distToBus)}m) 진입으로 5초간 항로로 끌려갔습니다.`,
                penaltyType: '5초간 조종 불능 & 항주파 드래그'
              });

              if (distToBus < dangerRadius * 0.85) {
                this._applyBusWakeOffset(player, bus, dangerRadius * 0.90);
              }

              console.log(`[GameEngine] ⚠️ ${player.name} within ${distToBus.toFixed(1)}m (<=${dangerRadius}m) of ${bus.name}! Dragging along ${bus.heading}° at ${player.speedKnots}kts for 5.0s.`);
              this.broadcast({
                type: 'BUS_PENALTY_EVENT',
                data: { playerId: player.id, playerName: player.name, busName: bus.name, distM: Math.round(distToBus), dangerRadiusM: Math.round(dangerRadius), durationSec: 5.0 }
              });
              break;
            }
          }
        }
      }

      if (player.isDraggedByBus) {
        continue;
      }

      // 1. True Wind Angle (TWA: 0° to 180°)
      let deltaTw = Math.abs(twdDeg - player.heading);
      if (deltaTw > 180) deltaTw = 360 - deltaTw;
      const twaDeg = deltaTw;
      player.twaDeg = Math.round(twaDeg);

      // Points of Sail (범주 상태 계산: 노고존, 클로즈홀드, 클로즈리치, 빔리치, 브로드리치, 런)
      let pointOfSail = '클로즈홀드';
      let pointOfSailEn = 'Close-Hauled';
      let pointOfSailCode = 'CLOSE_HAULED';

      if (twaDeg < 42.0) {
        pointOfSail = '노고존';
        pointOfSailEn = 'No-Go Zone';
        pointOfSailCode = 'NO_GO';
      } else if (twaDeg <= 55.0) {
        pointOfSail = '클로즈홀드';
        pointOfSailEn = 'Close-Hauled';
        pointOfSailCode = 'CLOSE_HAULED';
      } else if (twaDeg <= 75.0) {
        pointOfSail = '클로즈리치';
        pointOfSailEn = 'Close Reach';
        pointOfSailCode = 'CLOSE_REACH';
      } else if (twaDeg <= 105.0) {
        pointOfSail = '빔리치';
        pointOfSailEn = 'Beam Reach';
        pointOfSailCode = 'BEAM_REACH';
      } else if (twaDeg <= 155.0) {
        pointOfSail = '브로드리치';
        pointOfSailEn = 'Broad Reach';
        pointOfSailCode = 'BROAD_REACH';
      } else {
        pointOfSail = '런';
        pointOfSailEn = 'Running';
        pointOfSailCode = 'RUNNING';
      }

      player.pointOfSail = pointOfSail;
      player.pointOfSailEn = pointOfSailEn;
      player.pointOfSailCode = pointOfSailCode;

      // Tack determination (Port vs Starboard)
      const prevTack = player.tack;
      let relWind = ((twdDeg - player.heading + 540) % 360) - 180;
      player.tack = (relWind >= 0) ? 'STARBOARD' : 'PORT';
      if (prevTack && prevTack !== player.tack) {
        if (!player.stats) player.stats = this._createEmptyPlayerStats();
        if (twaDeg < 65 && player.speedKnots >= 1.5) {
          player.lastTackChangeTime = now;
          const curTicks = player.stats.racingTicks || 0;
          const prevTackTick = player.stats.lastTackRacingTick !== undefined ? player.stats.lastTackRacingTick : -999;
          if ((curTicks - prevTackTick) >= 25) {
            player.stats.tackCount++;
            player.stats.lastTackRacingTick = curTicks;
          }
        } else if (twaDeg > 115) {
          player.stats.gybeCount++;
        }
      }

      // 2. Apparent Wind Vector, Angle (AWA) & Speed (AWS)
      const bsMs = player.speedKnots * 0.514444;
      const bhRad = player.heading * Math.PI / 180;
      const twRad = twdDeg * Math.PI / 180;
      const twsMs = tws * 0.514444;

      const vwind_x = -twsMs * Math.sin(twRad);
      const vwind_y = -twsMs * Math.cos(twRad);
      const vboat_x = bsMs * Math.sin(bhRad);
      const vboat_y = bsMs * Math.cos(bhRad);

      const vapp_x = vwind_x - vboat_x;
      const vapp_y = vwind_y - vboat_y;
      const vappSpeed = Math.hypot(vapp_x, vapp_y);
      player.awsKnots = parseFloat((vappSpeed * 1.94384).toFixed(1));

      let awaRad = Math.atan2(-vapp_x, -vapp_y) - bhRad;
      while (awaRad > Math.PI) awaRad -= 2 * Math.PI;
      while (awaRad < -Math.PI) awaRad += 2 * Math.PI;
      player.awaDeg = Math.round(Math.abs(awaRad * 180 / Math.PI));

      // 3. True Wind Angle & Points of Sail Polar Profile (Calibrated for 25-knot Wind)
      // User Specifications at 25 kts under optimal sail trim:
      // - Close-Hauled (클로즈홀드, TWA 42°~52°): 6.0 ~ 9.0 knots (optimal beat ~8.0 kts)
      // - Beam Reach (빔 리치, TWA 80°~105°): 11.0 ~ 13.0 knots (center ~12.5 kts)
      // - Broad Reach (브로드 리치, TWA 115°~150°): 15.0 ~ 20.0 knots
      //     (without gennaker: 15.0 ~ 15.4 kts, with gennaker +30%: 19.5 ~ 20.0 kts)
      // - Running (런, TWA 160°~180°): 10.0 ~ 13.0 knots
      const polarPoints = [
        { twa: 42,  speed: 6.5 },   // Close-hauled entry (6.5 kts)
        { twa: 45,  speed: 8.0 },   // Close-hauled optimal beat (8.0 kts)
        { twa: 52,  speed: 9.0 },   // Close-hauled upper boundary (9.0 kts)
        { twa: 65,  speed: 10.2 },  // Close reach
        { twa: 80,  speed: 11.5 },  // Beam reach entry (11.5 kts)
        { twa: 90,  speed: 12.5 },  // Beam reach center (12.5 kts)
        { twa: 105, speed: 13.0 },  // Beam reach exit (13.0 kts)
        { twa: 115, speed: 15.0 },  // Broad reach entry (15.0 kts)
        { twa: 135, speed: 15.4 },  // Deep broad reach (15.4 kts -> with gennaker 1.3x: 20.02 kts)
        { twa: 150, speed: 15.0 },  // Broad reach exit (15.0 kts -> with gennaker 1.3x: 19.5 kts)
        { twa: 165, speed: 12.0 },  // Running entry (12.0 kts)
        { twa: 180, speed: 10.5 }   // Dead run (10.5 kts)
      ];

      // Wind scale factor proportional to 25.0 knot design condition
      const windFactor = tws / 25.0;

      // 4. No-Go Zone In-Irons Deceleration & 5-Second Stop Rule
      // "그리고 노고존 진입시 달리던 속도에서 점차적으로 40~50%의 감속이 이루어지다가 시간이 5초를 초과할 시 속도가 0이되도록 계산해줘."
      const inNoGoZone = (twaDeg < 42.0);
      const wasInNoGo = !!player.inNoGo;
      let trimEfficiency = 0.05;

      if (inNoGoZone) {
        player.inNoGo = true;
        if (this.status === 'RACING' && !wasInNoGo && player.stats) {
          player.stats.noGoEntries++;
        }
        if (player.noGoTimeSec === undefined || player.noGoTimeSec === null || player.noGoTimeSec === 0) {
          // Just entered No-Go zone: record entry speed and first tick duration dt
          player.noGoTimeSec = dt;
          player.noGoEntrySpeed = Math.max(0.5, player.speedKnots);
        } else {
          // Accumulate real-time seconds in No-Go zone
          player.noGoTimeSec += dt;
        }

        const t = player.noGoTimeSec;
        let noGoSpeedFactor = 1.0;
        if (t <= 2.5) {
          // Gradual deceleration down to 55% of entry speed (45% reduction from entry speed)
          const prog = t / 2.5;
          noGoSpeedFactor = 1.0 - 0.45 * Math.sin(prog * (Math.PI / 2));
        } else if (t < 5.0) {
          // Continued smooth deceleration from 55% down to 0% at 5.0 seconds
          const prog = (t - 2.5) / 2.5;
          noGoSpeedFactor = 0.55 * Math.cos(prog * (Math.PI / 2));
        } else {
          // Exceeded 5 seconds: Complete standstill in irons!
          noGoSpeedFactor = 0.0;
        }

        const targetSpeed = player.noGoEntrySpeed * noGoSpeedFactor;
        if (t >= 4.999) {
          player.speedKnots = 0.0;
        } else {
          player.speedKnots = parseFloat(Math.max(0.0, targetSpeed).toFixed(2));
        }
        player.isLuffing = true;
        player.isOptimalTrim = false;
        player.isStalled = false;
      } else {
        // Outside No-Go Zone: Reset in-irons timers
        player.inNoGo = false;
        player.noGoTimeSec = 0;
        player.noGoEntrySpeed = null;

        // Interpolate base polar speed for this TWA
        let basePolarSpeed = 8.0;
        for (let i = 0; i < polarPoints.length - 1; i++) {
          const p1 = polarPoints[i];
          const p2 = polarPoints[i + 1];
          if (twaDeg >= p1.twa && twaDeg <= p2.twa) {
            const t = (twaDeg - p1.twa) / (p2.twa - p1.twa);
            const smoothT = (1 - Math.cos(t * Math.PI)) / 2;
            basePolarSpeed = p1.speed + smoothT * (p2.speed - p1.speed);
            break;
          }
        }
        basePolarSpeed *= windFactor;

        // 5. Optimal Sail Trim Angles for this TWA
        let optMain = 16.0;
        let optJib = 14.0;
        if (twaDeg <= 52.0) {
          // Close-hauled: sheeted in tight (14° ~ 18°)
          optMain = 14.0 + ((twaDeg - 42.0) / 10.0) * 4.0;
          optJib = 12.0 + ((twaDeg - 42.0) / 10.0) * 4.0;
        } else if (twaDeg <= 110.0) {
          // Reaching: eased out progressively (18° ~ 60°)
          const frac = (twaDeg - 52.0) / 58.0;
          optMain = 18.0 + frac * 42.0;
          optJib = 16.0 + frac * 36.0;
        } else {
          // Downwind / running: eased out wide (60° ~ 82°)
          const frac = (twaDeg - 110.0) / 70.0;
          optMain = 60.0 + frac * 22.0;
          optJib = 52.0 + frac * 18.0;
        }

        // Sail Trim Efficiency
        const diffMain = Math.abs(player.mainSheetAngle - optMain);
        const diffJib = Math.abs(player.jibSheetAngle - optJib);

        // Cosine dropoff if sheets are too tight (stall) or too loose (luffing)
        const effMain = Math.max(0.20, Math.cos(Math.min(85, diffMain * 1.3) * Math.PI / 180));
        const effJib = Math.max(0.20, Math.cos(Math.min(85, diffJib * 1.4) * Math.PI / 180));
        trimEfficiency = 0.65 * effMain + 0.35 * effJib;

        player.isOptimalTrim = (diffMain <= 6.0 && diffJib <= 6.0 && twaDeg >= 42.0);
        player.isLuffing = (player.mainSheetAngle > optMain + 14.0);
        player.isStalled = (player.mainSheetAngle < optMain - 14.0);

        // 6. Rudder Hydrodynamic Resistance Drag
        const rudderDragMult = 1.0 - 0.18 * Math.pow(Math.abs(player.rudderAngle) / 35.0, 2);

        // 7. Gennaker Aerodynamics (User Requirements):
        // "풍상범주에서 제네커를 올릴시 속도가 60% 줄고,
        //  풍하 범주에서 제네커를 올릴시 안올린 배보다 30% 빠르게 해줘."
        let gennakerMultiplier = 1.0;
        if (player.isGennakerHoisted) {
          if (twaDeg <= 75.0) {
            // Upwind with gennaker: 60% speed reduction (multiplier = 0.40)
            gennakerMultiplier = 0.40;
          } else if (twaDeg >= 85.0) {
            // Downwind with gennaker: exactly 30% faster than without gennaker (multiplier = 1.30)
            gennakerMultiplier = 1.30;
          } else {
            // Smooth transition between 75° and 85°
            const frac = (twaDeg - 75.0) / 10.0;
            gennakerMultiplier = 0.40 + frac * (1.30 - 0.40);
          }
        }

        // 8. Target Sailing Speed (knots)
        let targetSpeed = basePolarSpeed * trimEfficiency * rudderDragMult * gennakerMultiplier;

        // Dynamic speed cap (up to 20.5 kts on broad reach with gennaker)
        const speedCap = (player.isGennakerHoisted && twaDeg >= 85.0) ? 20.5 : 16.0;
        targetSpeed = Math.min(speedCap, Math.max(0.5, targetSpeed));

        // Smooth Inertial Acceleration (Boat reaches target speed smoothly)
        const accelRate = (targetSpeed > player.speedKnots) ? 0.65 : 0.85;
        player.speedKnots += (targetSpeed - player.speedKnots) * Math.min(1.0, dtEff * accelRate);
        player.speedKnots = parseFloat(Math.max(0.0, player.speedKnots).toFixed(2));
      }

      // Heel angle proportional to aerodynamic side force and speed
      const sideForceRatio = Math.sin(twaDeg * Math.PI / 180);
      player.heelAngleDeg = parseFloat((player.speedKnots * sideForceRatio * 2.2 * trimEfficiency).toFixed(1));

      // 9. Rudder Steering & Turning Moment
      // Turning responds smoothly, stably and proportionally to boat speed (loosened as requested)
      if (player.headingFloat === undefined) {
        player.headingFloat = player.heading;
      }
      const steerAuthority = Math.max(2.0, Math.min(4.5, player.speedKnots));
      const turnRateDegSec = (player.rudderAngle * steerAuthority * 0.093); // Deg/sec (turning time reduced by 30% / +43% faster turning as requested)
      player.headingFloat = (player.headingFloat + turnRateDegSec * dtEff + 360) % 360;
      player.heading = Math.round(player.headingFloat);

      // Penalty Turn Tracking (World Sailing Rule 44: unified 360° one-turn penalty)
      if (player.isPenalized) {
        const targetDeg = player.penaltyTargetDeg || 360;
        const prevH = (player.lastHeadingFloat !== undefined) ? player.lastHeadingFloat : player.lastHeading;
        let signedDelta = player.headingFloat - prevH;
        while (signedDelta > 180) signedDelta -= 360;
        while (signedDelta <= -180) signedDelta += 360;
        player.penaltySignedDeg = (player.penaltySignedDeg || 0) + signedDelta;
        player.penaltyRotatedDeg = Math.abs(player.penaltySignedDeg);
        if (player.penaltyRotatedDeg >= targetDeg) {
          player.isPenalized = false;
          player.penaltySignedDeg = 0;
          player.penaltyRotatedDeg = 0;
          player.penaltyTargetDeg = 360;
          player.markTouchReason = null;
          player.lastPenaltyClearedTime = Date.now();
          this.syncPenaltyState(player);
          console.log(`[GameEngine] ✅ ${targetDeg}° Penalty Turn COMPLETED by ${player.name}! Penalty cleared.`);
        }
      }
      player.lastHeading = player.heading;
      player.lastHeadingFloat = player.headingFloat;

      // 10. Position Integration (Lat, Lon) - 3x speed progression across Han River
      const distM = (player.speedKnots * 0.514444) * dtEff;
      const cosLat = Math.cos(player.lat * Math.PI / 180);
      const dLat = (distM * Math.cos(player.heading * Math.PI / 180)) / 111000;
      const dLon = (distM * Math.sin(player.heading * Math.PI / 180)) / (111000 * cosLat);

      player.lat += dLat;
      player.lon += dLon;

      // Han River Shoreline & Land Obstacle Clearance (10m Land Collision Prevention)
      clampToRiverSafeWater(player, this.raceManager.marks, 10.0);

      // Accumulate racing telemetry for Head Coach post-race briefing
      if (this.status === 'RACING' && player.status !== 'FINISHED') {
        if (!player.stats) player.stats = this._createEmptyPlayerStats();
        const st = player.stats;
        st.racingTicks++;
        st.totalSpeedSum += player.speedKnots;
        if (player.speedKnots > st.maxSpeedKnots) st.maxSpeedKnots = player.speedKnots;
        st.totalDistanceM += distM;
        if (player.isOptimalTrim) st.optimalTrimTicks++;
        if (player.isLuffing) st.luffingTicks++;
        if (player.isStalled) st.stalledTicks++;
        if (player.inNoGo) st.noGoTimeTotalSec += dt;
        if (Math.abs(player.rudderAngle || 0) >= 24) st.heavyRudderTicks++;
        if (twaDeg <= 65) {
          st.upwindTicks++;
          st.upwindSpeedSum += player.speedKnots;
          st.upwindVmgSum += Math.max(0, player.speedKnots * Math.cos((twaDeg * Math.PI) / 180));
        } else if (twaDeg >= 115) {
          st.downwindTicks++;
          st.downwindSpeedSum += player.speedKnots;
          st.downwindVmgSum += Math.max(0, player.speedKnots * Math.abs(Math.cos((twaDeg * Math.PI) / 180)));
          if (player.isGennakerHoisted) st.gennakerDownwindTicks++;
        }
        if (player.isGennakerHoisted && twaDeg <= 75) {
          st.gennakerUpwindMistakeTicks++;
        }
      }

      // 11. World Sailing Rules & Course Tracking
      this.evaluateGameRules(player, { lat: prevLat, lon: prevLon, time: ruleClockMs - ruleStepMs }, { lat: player.lat, lon: player.lon, time: ruleClockMs });

      // 12. Boat Wake Trail Recording
      if (now - player.lastTrailUpdate > 1000) {
        player.trail.push({ lat: player.lat, lon: player.lon, time: now });
        if (player.trail.length > 500) player.trail.shift();
        player.lastTrailUpdate = now;
      }
    }

    // 12.5 Visual Boat-to-Boat Collision Detection & RRS Part 2 Adjudication
    if (this.status === 'COUNTDOWN_30S' || this.status === 'RACING') {
      this.resolveBoatToBoatVisualCollisions(twdDeg, now);
    }

    // 13. Re-calculate Real-Time Rankings for all active boats
    this.calculateLiveRankings();
  }

  /**
   * Detect visual hull overlap between active boats, separate hulls, and adjudicate under World Sailing RRS Part 2
   */
  resolveBoatToBoatVisualCollisions(twdDeg, now) {
    const activePlayers = Array.from(this.players.values()).filter(p => p.status !== 'FINISHED');
    if (activePlayers.length < 2) return;

    const curCourse = COURSE_DEFINITIONS[this.courseType] || COURSE_DEFINITIONS.L1;

    for (let i = 0; i < activePlayers.length; i++) {
      for (let j = i + 1; j < activePlayers.length; j++) {
        const pA = activePlayers[i];
        const pB = activePlayers[j];
        const col = checkBoatBoatVisualCollision(pA, pB);
        if (!col.collided) continue;

        const pushM = col.penetrationM * 0.55 + 2.5;
        this._nudgePlayerLatLonMeters(pA, col.normalAx * pushM, col.normalAy * pushM);
        this._nudgePlayerLatLonMeters(pB, -col.normalAx * pushM, -col.normalAy * pushM);

        const pairKey = [pA.id, pB.id].sort().join('::');
        const lastHit = this.pairCollisionCooldowns.get(pairKey) || 0;
        if (now - lastHit < 6000) continue;
        this.pairCollisionCooldowns.set(pairKey, now);

        const verdict = adjudicateBoatCollision(pA, pB, {
          twdDeg,
          marks: this.raceManager.marks,
          now,
          courseLegs: curCourse.legs
        });

        const offender = verdict.penalizedBoat;
        const rightOfWay = verdict.rightOfWayBoat;

        offender.isPenalized = true;
        offender.penaltyTargetDeg = verdict.penaltyTargetDeg || 360;
        offender.penaltySignedDeg = 0;
        offender.penaltyRotatedDeg = 0;
        offender.markTouchReason = verdict.reason;
        offender.speedKnots = parseFloat((offender.speedKnots * 0.65).toFixed(2));
        this.syncPenaltyState(offender);
        this._recordIncident(offender, {
          ruleCode: verdict.ruleCode,
          category: 'BOAT_COLLISION',
          title: verdict.ruleTitle,
          detail: verdict.detail,
          penaltyType: '360° 1회전 페널티'
        });

        console.log(`[GameEngine] ⚖️ ${verdict.ruleCode} COLLISION: ${offender.name} fouled ${rightOfWay.name}! 360° penalty assigned.`);
        this.broadcast({
          type: 'GAME_PENALTY_ALERT',
          data: {
            playerId: offender.id,
            name: offender.name,
            reason: verdict.reason,
            ruleCode: verdict.ruleCode,
            penaltyTargetDeg: 360,
            opponentName: rightOfWay.name
          }
        });
      }
    }
  }

  /**
   * World Sailing Rules Evaluation for Game Mode
   * Supports Course L1 & L2:
   * L1: Start -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Finish
   * L2: Start -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Mark4 -> Mark1 -> Mark2 -> Finish
   * - All marks must be rounded counter-clockwise leaving mark on PORT (left)
   * - Closed Gate rule: Start line (RC-Pin) is forbidden during M2->M4 and M4->M1 legs.
   *   Breach triggers Gate Violation & drops boat to last place until cleared around outside.
   */
  evaluateGameRules(player, p1, p2) {
    const rc = this.raceManager.marks.rc;
    const pin = this.raceManager.marks.pin;
    const m1 = this.raceManager.marks.mark1;
    const m2 = this.raceManager.marks.mark2;
    const m4 = this.raceManager.marks.mark4;

    const curCourse = COURSE_DEFINITIONS[this.courseType] || COURSE_DEFINITIONS.L1;
    const totalLegs = curCourse.legs.length;
    const curLegDef = curCourse.legs.find(l => l.leg === player.leg);
    if (!curLegDef) return;

    // ----------------------------------------------------
    // A. Start Line Crossing & OCS Validation (Leg 1)
    // "처음 경기 스타트 때에는 Gate규칙이 적용되지 않아야해."
    // "스타트 카운트전 언제라도 start선을 넘은 배는 OCS규칙 위반이 되어야하고
    //  반드시 start라인 안쪽으로 회항하거나 또는 end마크나 rc선을 돌아서
    //  start라인 안쪽으로 와야 OCS규칙위반이 해소되도록 해줘."
    // ----------------------------------------------------
    let justStartedThisStep = false;
    let justClearedOcsThisStep = false;

    if (rc && pin) {
      const crossing = checkLineCrossing(p1, p2, rc, pin);
      const prevSide = this.checkSideOfStartLine(p1.lat, p1.lon, rc, pin);
      const curSide = this.checkSideOfStartLine(player.lat, player.lon, rc, pin);
      const toM1Bearing = getBearing(player.lat, player.lon, m1 ? m1.lat : player.lat + 0.003, m1 ? m1.lon : player.lon);
      let headingDiff = Math.abs(player.heading - toM1Bearing);
      if (headingDiff > 180) headingDiff = 360 - headingDiff;

      // 0. Continuous OCS clearance FIRST (any route back to PRE_START_SIDE clears OCS without Gate penalty):
      if (player.isOcs && curSide === 'PRE_START_SIDE') {
        player.isOcs = false;
        player.isGatePenalized = false;
        player.status = (this.status === 'RACING') ? 'RACING' : 'WAITING';
        justClearedOcsThisStep = true;
        this.syncPenaltyState(player);
        console.log(`[GameEngine] 🟢 OCS CLEARED: ${player.name} returned to pre-start side! Ready for legal restart without Gate penalty.`);
        this.calculateLiveRankings();
        this.broadcast({
          type: 'GAME_PENALTY_CLEARED',
          data: { playerId: player.id, name: player.name, message: 'OCS 반칙 해소 (정상 출발 가능)' }
        });
      }

      // 1. Pre-start phase (WAITING, COUNTDOWN_30S): crossing line forward -> OCS!
      if (this.status !== 'RACING') {
        if (crossing && crossing.crossed && headingDiff < 90 && !player.isOcs) {
          player.isOcs = true;
          player.status = 'OCS';
          player.hasActivePenalty = true;
          player.penaltyReason = 'OCS (조기 출발 반칙 - 출발선 후방 복귀 필요)';
          this._recordIncident(player, {
            ruleCode: 'RRS-29',
            category: 'OCS',
            title: 'OCS 조기 출발 반칙',
            detail: '스타트 건 울리기 전 출발선을 조기 통과하여 출발선 후방 복귀 의무가 발생했습니다.',
            penaltyType: '출발선 후방 복귀'
          });
          console.log(`[GameEngine] ⚠️ Early Crossing before gun: ${player.name} is OCS!`);
          this.calculateLiveRankings();
          this.broadcast({
            type: 'GAME_PENALTY_ALERT',
            data: { playerId: player.id, name: player.name, reason: player.penaltyReason, ruleCode: 'RRS-29' }
          });
        }
      } else if (!justClearedOcsThisStep) {
        // 2. Racing phase (RACING):
        if (crossing && crossing.crossed) {
          const isForwardStartCross = (prevSide === 'PRE_START_SIDE' && curSide === 'COURSE_SIDE') || (headingDiff < 90);
          if (isForwardStartCross) {
            if (player.isOcs) {
              console.log(`[GameEngine] ${player.name} crossed start line while still OCS! Must return to pre-start side first.`);
            } else if (player.leg === 1 && !player.hasPassedStart) {
              player.hasPassedStart = true;
              player.isGatePenalized = false;
              player.leg = 2; // Advance to Leg 2 (En route to Mark 1)
              justStartedThisStep = true; // Crucial: prevents Gate violation from triggering on start crossing!
              if (!player.stats) player.stats = this._createEmptyPlayerStats();
              if (player.stats.startCrossDelaySec === null) {
                player.stats.startCrossDelaySec = this.startTime ? Math.max(0, (Date.now() - this.startTime) / 1000) : 0;
              }
              console.log(`[GameEngine] 🏁 Valid start by ${player.name}! En route to Mark 1.`);
              this.broadcast({
                type: 'GAME_LEG_ADVANCE',
                data: {
                  playerId: player.id,
                  name: player.name,
                  newLeg: player.leg,
                  totalLegs: totalLegs,
                  legName: (curCourse.legs.find(l => l.leg === player.leg) || {}).name || `Leg ${player.leg}`
                }
              });
              this.calculateLiveRankings();
            }
          }
        }
      }
    }

    // ----------------------------------------------------
    // B. Visual Mark Touch Foul (RRS Rule 31: Tapered Hull Polygon vs Buoy/RC Pin Contact)
    // ----------------------------------------------------
    const now = Date.now();
    if (
      (this.status === 'COUNTDOWN_30S' || this.status === 'RACING') &&
      (player.speedKnots || 0) > 0.3 &&
      !player.isPenalized &&
      (!player.lastPenaltyClearedTime || (now - player.lastPenaltyClearedTime > 6000))
    ) {
      const marksList = [
        { key: 'mark1', name: 'Mark 1', mark: m1 },
        { key: 'mark2', name: 'Mark 2', mark: m2 },
        { key: 'mark4', name: 'Mark 4', mark: m4 },
        { key: 'rc',    name: 'RC선',   mark: rc },
        { key: 'pin',   name: 'Pin부표', mark: pin }
      ];

      for (const item of marksList) {
        if (!item.mark) continue;
        const col = checkBoatMarkVisualCollision(player, item.key, item.mark);
        if (col.collided) {
          const pushDist = col.penetrationM + 3.0;
          this._nudgePlayerLatLonMeters(player, col.pushNx * pushDist, col.pushNy * pushDist);

          player.isPenalized = true;
          player.penaltyTargetDeg = 360;
          player.markTouchReason = `RRS 제31조 마크 터치 (${item.name})`;
          player.penaltySignedDeg = 0;
          player.penaltyRotatedDeg = 0;
          this.syncPenaltyState(player);
          this._recordIncident(player, {
            ruleCode: 'RRS-31',
            category: 'MARK_TOUCH',
            title: `RRS 제31조 마크 터치 (${item.name})`,
            detail: `그래픽 선체와 ${item.name} 부표/선박이 시각적으로 접촉하여 360° 1회전 페널티가 부과되었습니다.`,
            penaltyType: '360° 1회전 페널티'
          });
          console.log(`[GameEngine] 💥 VISUAL FOUL (RRS-31): ${player.name} touched ${item.name}! 360° Penalty assigned.`);
          this.calculateLiveRankings();
          this.broadcast({
            type: 'GAME_PENALTY_ALERT',
            data: { playerId: player.id, name: player.name, reason: player.penaltyReason, ruleCode: 'RRS-31', penaltyTargetDeg: 360 }
          });
          break;
        }
      }
    }

    // ----------------------------------------------------
    // C. Gate Rule (Start Line Closed Gate during intermediate course legs)
    // "처음 경기 스타트 때에는 Gate규칙이 적용되지 않아야해.
    //  첫 스타트를 제외하고나면 Gate규칙이 그 게임 끝날때까지 적용되도록 해줘.
    //  단, 마지막 피니시 라인으로 진입할 때에는 당연히 피니시(골인) 판정이 되어야 해."
    // ----------------------------------------------------
    // Gate applies ONLY after a valid start (leg >= 2, never during OCS recovery or start step).
    const isGateRestrictedLeg = (
      this.status === 'RACING' &&
      player.hasPassedStart &&
      player.leg >= 2 &&
      !player.isOcs &&
      !justStartedThisStep &&
      !justClearedOcsThisStep &&
      !curLegDef.isFinish &&
      player.leg < totalLegs
    );

    if (isGateRestrictedLeg && rc && pin) {
      const gateCross = checkLineCrossing(p1, p2, rc, pin);
      if (gateCross && gateCross.crossed) {
        // Crossed inside the Gate (between RC and Pin) while racing on Gate-restricted legs!
        if (!player.isGatePenalized) {
          player.isGatePenalized = true;
          player.hasActivePenalty = true;
          player.penaltyReason = 'Gate 통과 반칙 (Start라인 금지구역 통과)';
          this._recordIncident(player, {
            ruleCode: 'RRS-28',
            category: 'GATE',
            title: 'Gate 금지구역 통과 반칙',
            detail: `Leg ${player.leg} 항해 중 금지된 Start/Finish 게이트 안쪽을 통과해 외곽 회항 해소가 필요합니다.`,
            penaltyType: '게이트 외곽 회항 의무'
          });
          console.log(`[GameEngine] ⚠️ GATE VIOLATION: ${player.name} cut through Gate during Leg ${player.leg}!`);
          this.calculateLiveRankings();
          this.broadcast({
            type: 'GAME_PENALTY_ALERT',
            data: { playerId: player.id, name: player.name, reason: player.penaltyReason, ruleCode: 'RRS-28' }
          });
        }
      }
    }

    // Gate Penalty Clearance: Sailing around / outside the Gate (outside RC or Pin)
    if (player.isGatePenalized && rc && pin) {
      const x1 = p1.lon, y1 = p1.lat;
      const x2 = p2.lon, y2 = p2.lat;
      const x3 = rc.lon, y3 = rc.lat;
      const x4 = pin.lon, y4 = pin.lat;
      const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
      let clearedOutside = false;

      if (Math.abs(denom) > 1e-12) {
        const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
        const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;
        // Crossed the infinite start line extension outside RC or Pin
        if (ua >= 0 && ua <= 1 && (ub < -0.05 || ub > 1.05)) {
          clearedOutside = true;
        }
      }

      // Also clear if boat rounded outside RC or Pin within 80m
      const distRc = getDistanceMeters(player.lat, player.lon, rc.lat, rc.lon);
      const distPin = getDistanceMeters(player.lat, player.lon, pin.lat, pin.lon);
      const lineLenSq = Math.pow(x4 - x3, 2) + Math.pow(y4 - y3, 2);
      const uProj = ((player.lon - x3) * (x4 - x3) + (player.lat - y3) * (y4 - y3)) / (lineLenSq || 1);
      if ((distRc <= 80 && uProj < -0.05) || (distPin <= 80 && uProj > 1.05)) {
        clearedOutside = true;
      }

      if (clearedOutside) {
        player.isGatePenalized = false;
        this.syncPenaltyState(player);
        console.log(`[GameEngine] 🟢 GATE CLEARED: ${player.name} sailed around outside Gate! Penalty removed.`);
        this.calculateLiveRankings();
        this.broadcast({
          type: 'GAME_PENALTY_CLEARED',
          data: { playerId: player.id, name: player.name }
        });
      }
    }

    // ----------------------------------------------------
    // D. Port-Side Mark Rounding (Rule 28)
    // "모든 마크는 반시계방향으로 마크를 좌현에두고 돌아야 유효해."
    // ----------------------------------------------------
    if (curLegDef.markKey && !player.isPenalized) {
      const targetMark = this.raceManager.marks[curLegDef.markKey];
      if (targetMark) {
        const distM = getDistanceMeters(player.lat, player.lon, targetMark.lat, targetMark.lon);
        // Strict 70m Port-Side Rounding capture zone
        if (distM <= 70.0) {
          const brgToMark = getBearing(player.lat, player.lon, targetMark.lat, targetMark.lon);
          let relAngle = (brgToMark - player.heading + 360) % 360;
          // Strictly abeam/aft-quarter on Port side (185° ~ 305°): rejects boats still approaching mark
          const isPortAbeamOrQuarter = (relAngle >= 185 && relAngle <= 305);

          // Check BOTH geometric Port exit sector relative to next mark AND heading alignment toward next leg
          let inPortExitSector = true;
          let headingTowardsNext = true;
          const nextLegDef = curCourse.legs.find(l => l.leg === player.leg + 1);
          if (nextLegDef) {
            let nextTargetPos = null;
            if (nextLegDef.isFinish) {
              if (rc && pin) nextTargetPos = { lat: (rc.lat + pin.lat) / 2, lon: (rc.lon + pin.lon) / 2 };
            } else if (nextLegDef.markKey) {
              nextTargetPos = this.raceManager.marks[nextLegDef.markKey];
            }
            if (nextTargetPos) {
              const exitAxisBrg = getBearing(targetMark.lat, targetMark.lon, nextTargetPos.lat, nextTargetPos.lon);
              const boatAngleFromMark = getBearing(targetMark.lat, targetMark.lon, player.lat, player.lon);
              const boatRelToExit = ((boatAngleFromMark - exitAxisBrg + 540) % 360) - 180;
              inPortExitSector = (boatRelToExit >= 5 && boatRelToExit <= 140);

              const brgToNext = getBearing(player.lat, player.lon, nextTargetPos.lat, nextTargetPos.lon);
              let diffNext = Math.abs(player.heading - brgToNext);
              if (diffNext > 180) diffNext = 360 - diffNext;
              headingTowardsNext = (diffNext <= 75);
            }
          }

          if (isPortAbeamOrQuarter && inPortExitSector && headingTowardsNext) {
            // Valid Port Rounding completed!
            player.marksRounded.push(curLegDef.markKey);
            if (!player.stats) player.stats = this._createEmptyPlayerStats();
            player.stats.legSplits.push({
              leg: player.leg,
              name: curLegDef.name,
              elapsedSec: this.startTime ? Math.round(Math.max(0, (Date.now() - this.startTime) / 1000) * 10) / 10 : 0
            });
            player.leg += 1; // Advance to next leg
            console.log(`[GameEngine] 🚩 ${curLegDef.name} PORT ROUNDING completed by ${player.name}! Now on Leg ${player.leg}/${totalLegs}.`);
            this.broadcast({
              type: 'GAME_LEG_ADVANCE',
              data: {
                playerId: player.id,
                name: player.name,
                newLeg: player.leg,
                totalLegs: totalLegs,
                legName: (curCourse.legs.find(l => l.leg === player.leg) || {}).name || `Leg ${player.leg}`
              }
            });
            this.calculateLiveRankings();
          }
        }
      }
    }

    // ----------------------------------------------------
    // E. Finish Line Crossing (Final Leg)
    // ----------------------------------------------------
    const hasUnclearedPenalty = !!(player.isOcs || player.isPenalized || player.isGatePenalized || player.isDraggedByBus);
    const isEligibleToFinish = (curLegDef.isFinish || player.leg >= totalLegs) && !hasUnclearedPenalty;

    if (isEligibleToFinish && rc && pin && player.status !== 'FINISHED') {
      const finishCross = checkLineCrossing(p1, p2, rc, pin);
      if (finishCross && finishCross.crossed) {
        player.status = 'FINISHED';
        player.leg = totalLegs;
        player.finishTime = finishCross.exactTime;
        player.elapsedSeconds = this.startTime ? ((finishCross.exactTime - this.startTime) / 1000).toFixed(1) : '0.0';

        const finishedPlayers = Array.from(this.players.values())
          .filter(p => p.status === 'FINISHED' && p.finishTime !== null)
          .sort((a, b) => a.finishTime - b.finishTime);
        finishedPlayers.forEach((p, idx) => {
          p.finishRank = idx + 1;
        });

        const allPlayersList = Array.from(this.players.values());
        const raceMeta = {
          courseType: this.courseType,
          courseName: curCourse.name,
          windDirection: Math.round(this.windDirection || 317),
          windSpeed: Math.round((this.windSpeed || 25) * 10) / 10
        };
        player.coachBriefing = generatePlayerBriefing(player, allPlayersList, raceMeta);

        console.log(`[GameEngine] 🏆 FINISH! Rank #${player.finishRank} - ${player.name} (${player.elapsedSeconds}s)`);
        this.broadcast({
          type: 'GAME_FINISH_EVENT',
          data: {
            rank: player.finishRank,
            playerId: player.id,
            name: player.name,
            sailNo: player.sailNo,
            color: player.color,
            colorName: player.colorName,
            elapsedSeconds: player.elapsedSeconds,
            courseType: this.courseType,
            courseName: curCourse.name,
            coachBriefing: player.coachBriefing
          }
        });
        this.calculateLiveRankings();

        // Check if all players have completed the course
        const allPlayers = Array.from(this.players.values());
        const allFinished = allPlayers.length > 0 && allPlayers.every(p => p.status === 'FINISHED');
        if (this.isDemoMode && player.isDemoHero && !allFinished) {
          // Allow 데모1호 & 데모2호 to finish visibly within 10 minutes before fallback auto-restart
          this._scheduleDemoAutoRestart(Math.max((this.demoRestartDelayMs || 4500) + 180000, 240000));
        }
        if (allFinished && this.status === 'RACING') {
          this.status = 'FINISHED';
          this.lastRaceBriefing = generateRaceBriefing(this);
          console.log('[GameEngine] 🏁 ALL PLAYERS FINISHED! Race officially concluded.');
          this.broadcast({
            type: 'GAME_ALL_FINISHED',
            data: {
              status: 'FINISHED',
              message: '모든 선수가 경기를 완주했습니다! 공식 경기가 종료되었습니다.',
              courseType: this.courseType,
              briefing: this.lastRaceBriefing
            }
          });
          this.broadcastGameState();
          if (this.isDemoMode) {
            this._scheduleDemoAutoRestart(this.demoRestartDelayMs || 4500);
          }
        }
      }
    }
  }

  /**
   * Real-Time Ranking Calculation:
   * - Finished boats ranked first (by finishRank)
   * - Active clean boats ranked by leg descending, then remaining distance ascending
   * - Penalized boats (OCS, 360°, Gate violation) strictly dropped to last place until cleared!
   */
  calculateLiveRankings() {
    const curCourse = COURSE_DEFINITIONS[this.courseType] || COURSE_DEFINITIONS.L1;
    const totalLegs = curCourse.legs.length;

    const getTargetForLeg = (legNum) => {
      const legDef = curCourse.legs.find(l => l.leg === legNum);
      if (!legDef) return null;
      if (legDef.isStart || legDef.isFinish) {
        const rc = this.raceManager.marks.rc || { lat: 37.560687, lon: 126.882312 };
        const pin = this.raceManager.marks.pin || { lat: 37.559262, lon: 126.880828 };
        return { lat: (rc.lat + pin.lat) / 2, lon: (rc.lon + pin.lon) / 2 };
      }
      const m = this.raceManager.marks[legDef.markKey];
      return m ? { lat: m.lat, lon: m.lon } : null;
    };

    const legLengths = {};
    for (let k = 1; k < totalLegs; k++) {
      const t1 = getTargetForLeg(k);
      const t2 = getTargetForLeg(k + 1);
      if (t1 && t2) {
        legLengths[k] = getDistanceMeters(t1.lat, t1.lon, t2.lat, t2.lon);
      } else {
        legLengths[k] = 300.0;
      }
    }

    const playerList = Array.from(this.players.values());

    playerList.forEach(p => {
      p.hasActivePenalty = !!(p.isOcs || p.isPenalized || p.isGatePenalized || p.isDraggedByBus);

      if (p.status === 'FINISHED') {
        p.distRemaining = 0;
      } else {
        const currentTarget = getTargetForLeg(p.leg);
        let distToTarget = 0;
        if (currentTarget) {
          distToTarget = getDistanceMeters(p.lat, p.lon, currentTarget.lat, currentTarget.lon);
        }
        let subsequentDist = 0;
        for (let k = p.leg; k < totalLegs; k++) {
          subsequentDist += (legLengths[k] || 300.0);
        }
        p.distRemaining = distToTarget + subsequentDist;
      }
    });

    // Sort into: Finished -> Clean active racers -> Penalized active racers (꼴등)
    playerList.sort((a, b) => {
      if (a.status === 'FINISHED' && b.status === 'FINISHED') {
        return (a.finishRank || 999) - (b.finishRank || 999);
      }
      if (a.status === 'FINISHED') return -1;
      if (b.status === 'FINISHED') return 1;

      // Penalized players strictly drop below non-penalized players
      if (a.hasActivePenalty !== b.hasActivePenalty) {
        return a.hasActivePenalty ? 1 : -1;
      }

      // Sort by leg
      if (a.leg !== b.leg) {
        return b.leg - a.leg;
      }

      // Same leg: sort by remaining distance to finish
      return a.distRemaining - b.distRemaining;
    });

    // Assign rank 1, 2, 3...
    playerList.forEach((p, index) => {
      p.rank = index + 1;
    });
  }

  /**
   * Determine whether a coordinate is on the PRE_START_SIDE or COURSE_SIDE of the start line
   */
  checkSideOfStartLine(lat, lon, rc, pin) {
    if (!rc || !pin) return 'PRE_START_SIDE';
    const m1 = this.raceManager.marks.mark1 || { lat: 37.562912, lon: 126.878141 };

    // Start line vector: rc -> pin
    const x1 = rc.lon, y1 = rc.lat;
    const x2 = pin.lon, y2 = pin.lat;

    // Cross products
    const cpPoint = (x2 - x1) * (lat - y1) - (y2 - y1) * (lon - x1);
    const cpM1 = (x2 - x1) * (m1.lat - y1) - (y2 - y1) * (m1.lon - x1);

    // If point has same sign as Mark 1, it's on the COURSE_SIDE!
    if ((cpPoint > 0 && cpM1 > 0) || (cpPoint < 0 && cpM1 < 0)) {
      return 'COURSE_SIDE';
    }
    return 'PRE_START_SIDE';
  }

  /**
   * Broadcast 1Hz countdown sync
   */
  broadcastCountdown() {
    this.broadcast({
      type: 'GAME_COUNTDOWN_SYNC',
      data: {
        status: this.status,
        countdownSeconds: this.countdownSeconds,
        timerText: `00:${String(this.countdownSeconds).padStart(2, '0')}`
      }
    });
  }

  /**
   * Broadcast complete Game State to Dashboard and all Remotes
   */
  broadcastGameState() {
    const state = this.getGameState();
    this.broadcast({
      type: 'GAME_STATE_UPDATE',
      data: state
    });
  }

  destroy() {
    this._clearDemoRestartTimer();
    this.stopPhysicsLoop();
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = null;
    }
  }

  _serializeBus(b, isDelta) {
    const base = {
      id: b.id,
      name: b.name,
      subtitle: b.subtitle,
      origin: b.origin,
      destination: b.destination,
      active: b.active,
      completed: b.completed,
      lat: b.lat,
      lon: b.lon,
      heading: b.heading,
      speedKnots: b.speedKnots,
      spawnDelaySec: b.spawnDelaySec,
      dangerRadiusM: b.dangerRadiusM || HANGANG_BUS_DANGER_RADIUS_M
    };
    const trailArr = b.trail || [];
    if (isDelta) {
      base.trailLength = trailArr.length;
      base.lastTrailPoint = trailArr.length > 0 ? trailArr[trailArr.length - 1] : null;
    } else {
      base.trail = trailArr.slice(-50);
    }
    return base;
  }

  _serializePlayer(p, curCourse, isDelta) {
    const legDef = curCourse.legs.find(l => l.leg === p.leg) || {};
    const trailArr = p.trail || [];
    const base = {
      id: p.id,
      name: p.name,
      color: p.color,
      colorName: p.colorName,
      borderColor: p.borderColor,
      sailNo: p.sailNo,
      boatClass: p.boatClass,
      lat: p.lat,
      lon: p.lon,
      heading: p.heading,
      speedKnots: parseFloat(p.speedKnots.toFixed(1)),
      rudderAngle: p.rudderAngle,
      mainSheetAngle: p.mainSheetAngle,
      jibSheetAngle: p.jibSheetAngle,
      isGennakerHoisted: p.isGennakerHoisted,
      twaDeg: p.twaDeg !== undefined ? p.twaDeg : 0,
      pointOfSail: p.pointOfSail || '노고존',
      pointOfSailEn: p.pointOfSailEn || 'No-Go Zone',
      pointOfSailCode: p.pointOfSailCode || 'NO_GO',
      tack: p.tack || 'PORT',
      awaDeg: p.awaDeg,
      awsKnots: p.awsKnots,
      isOptimalTrim: p.isOptimalTrim,
      isLuffing: p.isLuffing,
      isStalled: p.isStalled,
      inNoGo: !!p.inNoGo,
      noGoTimeSec: p.noGoTimeSec ? parseFloat(p.noGoTimeSec.toFixed(1)) : 0,
      status: p.status,
      isOcs: p.isOcs,
      isPenalized: p.isPenalized,
      isGatePenalized: !!p.isGatePenalized,
      isDraggedByBus: !!p.isDraggedByBus,
      draggedRemainingSec: p.draggedRemainingSec ? parseFloat(p.draggedRemainingSec.toFixed(1)) : 0,
      draggedBusName: p.draggedBusName || null,
      hasActivePenalty: !!p.hasActivePenalty,
      penaltyReason: p.penaltyReason,
      penaltyRotatedDeg: Math.round(p.penaltyRotatedDeg),
      penaltyTargetDeg: p.penaltyTargetDeg || 360,
      penaltyCount: Array.isArray(p.incidentLog) ? p.incidentLog.length : 0,
      hasPassedStart: !!p.hasPassedStart,
      leg: p.leg,
      legName: legDef.name || '순항',
      rank: p.rank || 1,
      distRemaining: Math.round(p.distRemaining || 0),
      finishRank: p.finishRank,
      elapsedSeconds: p.elapsedSeconds,
      isDemoHero: !!p.isDemoHero,
      isDemoGhost: !!p.isDemoGhost,
      demoTier: p.demoTier || null
    };
    if (isDelta) {
      base.trailLength = trailArr.length;
      base.lastTrailPoint = trailArr.length > 0 ? trailArr[trailArr.length - 1] : null;
    } else {
      base.trail = trailArr.slice(-150);
      if (p.coachBriefing) {
        base.coachBriefing = p.coachBriefing;
      }
    }
    return base;
  }

  getGameTickState() {
    const curCourse = COURSE_DEFINITIONS[this.courseType] || COURSE_DEFINITIONS.L1;
    return {
      isActive: this.isActive,
      isDemoMode: !!this.isDemoMode,
      demoHeroId: this.demoHeroId || null,
      demoRoundNumber: this.demoRoundNumber || 0,
      status: this.status,
      countdownSeconds: this.countdownSeconds,
      startTime: this.startTime,
      courseType: this.courseType,
      courseName: curCourse.name,
      totalLegs: curCourse.legs.length,
      wind: {
        direction: this.getCalculatedWindDirection(),
        speedKnots: this.raceManager.windSpeed !== undefined ? this.raceManager.windSpeed : this.windSpeed,
        fromDescription: 'Mark 1 → 출발선 중앙'
      },
      hangangBuses: (this.hangangBuses || []).map(b => this._serializeBus(b, true)),
      playersCount: this.players.size,
      players: Array.from(this.players.values()).map(p => this._serializePlayer(p, curCourse, true)),
      isFullTrailMode: this.raceManager.isFullTrailMode !== undefined ? this.raceManager.isFullTrailMode : false
    };
  }

  getGameState() {
    const curCourse = COURSE_DEFINITIONS[this.courseType] || COURSE_DEFINITIONS.L1;
    return {
      isActive: this.isActive,
      isDemoMode: !!this.isDemoMode,
      demoHeroId: this.demoHeroId || null,
      demoRoundNumber: this.demoRoundNumber || 0,
      status: this.status,
      countdownSeconds: this.countdownSeconds,
      startTime: this.startTime,
      courseType: this.courseType,
      courseName: curCourse.name,
      totalLegs: curCourse.legs.length,
      courseLegs: curCourse.legs,
      wind: {
        direction: this.getCalculatedWindDirection(),
        speedKnots: this.raceManager.windSpeed !== undefined ? this.raceManager.windSpeed : this.windSpeed,
        fromDescription: 'Mark 1 → 출발선 중앙'
      },
      marks: this.raceManager.marks,
      hangangBuses: (this.hangangBuses || []).map(b => this._serializeBus(b, false)),
      playersCount: this.players.size,
      players: Array.from(this.players.values()).map(p => this._serializePlayer(p, curCourse, false)),
      hasBriefing: !!this.lastRaceBriefing,
      isFullTrailMode: this.raceManager.isFullTrailMode !== undefined ? this.raceManager.isFullTrailMode : false
    };
  }
}

module.exports = GameEngine;
