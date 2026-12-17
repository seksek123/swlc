/**
 * demoAutopilot.js
 * Isomorphic Tactical Autopilot for Demo Mode (Node GameEngine & Browser Demo Remote)
 *
 * - Runs on the Browser Dashboard (`#demoRemoteOverlay`) to drive `demo_hero` strictly
 *   through visible Remote Control actions (rudder, jib, main, gennaker) synced 1:1 with the boat.
 * - Runs on the Server (`gameEngine.js`) ONLY for background rival ghost AI yachts (`UPPER_MID`, `MID`).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    let shoreMod = null;
    try {
      shoreMod = require('./hanRiverShore');
    } catch (_) {
      shoreMod = null;
    }
    module.exports = factory(shoreMod);
  } else {
    root.DemoAutopilot = factory(root.HanRiverShore || null);
  }
}(typeof self !== 'undefined' ? self : this, function (HanRiverShore) {
  'use strict';

  const TIER_PROFILES = {
    ELITE: {
      code: 'ELITE',
      label: '최상급 (리모콘)',
      beatAngleDeg: 45,
      trimBiasMain: 0,
      trimBiasJib: 0,
      trimWobbleAmp: 0,
      rudderGain: 1.45,
      maxRudder: 34,
      gennakerHoistTwa: 87,
      gennakerDropTwa: 79,
      tackHysteresisDeg: 20,
      roundingMarginM: 32,
      preStartPushSec: 3.4,
      reactionAlpha: 0.90
    },
    UPPER_MID: {
      code: 'UPPER_MID',
      label: '중상급 AI',
      beatAngleDeg: 50,
      trimBiasMain: 22,
      trimBiasJib: 20,
      trimWobbleAmp: 4,
      rudderGain: 1.05,
      maxRudder: 28,
      gennakerHoistTwa: 108,
      gennakerDropTwa: 90,
      tackHysteresisDeg: 25,
      roundingMarginM: 40,
      preStartPushSec: 2.5,
      reactionAlpha: 0.58
    },
    MID: {
      code: 'MID',
      label: '중급 AI',
      beatAngleDeg: 55,
      trimBiasMain: 30,
      trimBiasJib: 28,
      trimWobbleAmp: 6,
      rudderGain: 0.88,
      maxRudder: 24,
      gennakerHoistTwa: 128,
      gennakerDropTwa: 102,
      tackHysteresisDeg: 32,
      roundingMarginM: 46,
      preStartPushSec: 1.8,
      reactionAlpha: 0.45
    }
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function normDeg(deg) {
    const m = deg % 360;
    return m < 0 ? m + 360 : m;
  }

  function signedAngleDiff(targetDeg, currentDeg) {
    let d = (targetDeg - currentDeg) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
  }

  function absAngleDiff(aDeg, bDeg) {
    return Math.abs(signedAngleDiff(aDeg, bDeg));
  }

  function getDistanceM(lat1, lon1, lat2, lon2) {
    const cosLat = Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
    const dy = (lat2 - lat1) * 111000;
    const dx = (lon2 - lon1) * 111000 * cosLat;
    return Math.hypot(dx, dy);
  }

  function getBearingDeg(lat1, lon1, lat2, lon2) {
    const cosLat = Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
    const dy = (lat2 - lat1) * 111000;
    const dx = (lon2 - lon1) * 111000 * cosLat;
    return normDeg(Math.atan2(dx, dy) * 180 / Math.PI);
  }

  function projectMeters(pt, bearingDeg, distM) {
    const rad = normDeg(bearingDeg) * Math.PI / 180;
    const cosLat = Math.cos(pt.lat * Math.PI / 180);
    return {
      lat: pt.lat + (distM * Math.cos(rad)) / 111000,
      lon: pt.lon + (distM * Math.sin(rad)) / (111000 * cosLat)
    };
  }

  function checkSideOfStartLine(lat, lon, rc, pin, mark1) {
    if (!rc || !pin) return 'PRE_START_SIDE';
    const x1 = rc.lon, y1 = rc.lat;
    const x2 = pin.lon, y2 = pin.lat;
    const refLat = mark1 ? mark1.lat : 37.5620;
    const refLon = mark1 ? mark1.lon : 126.8800;
    const dRef = (refLon - x1) * (y2 - y1) - (refLat - y1) * (x2 - x1);
    const dBoat = (lon - x1) * (y2 - y1) - (lat - y1) * (x2 - x1);
    if (dBoat === 0) return 'ON_LINE';
    return (dBoat * dRef > 0) ? 'COURSE_SIDE' : 'PRE_START_SIDE';
  }

  function pointToSegmentDistM(p, a, b) {
    const cosLat = Math.cos(((a.lat + b.lat) * 0.5) * Math.PI / 180);
    const ax = a.lon * 111000 * cosLat, ay = a.lat * 111000;
    const bx = b.lon * 111000 * cosLat, by = b.lat * 111000;
    const px = p.lon * 111000 * cosLat, py = p.lat * 111000;
    const abx = bx - ax, aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
    return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
  }

  function segmentsIntersect(a, b, c, d) {
    function ccw(p1, p2, p3) {
      return (p3.lat - p1.lat) * (p2.lon - p1.lon) > (p2.lat - p1.lat) * (p3.lon - p1.lon);
    }
    return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
  }

  /**
   * Matches gameEngine.js lines 1263-1279 optimal main & jib sheet angles for a given TWA.
   */
  function computeOptimalTrim(twaDeg) {
    const twa = clamp(twaDeg, 42, 180);
    let optMain = 16.0;
    let optJib = 14.0;
    if (twa <= 52.0) {
      optMain = 14.0 + ((twa - 42.0) / 10.0) * 4.0;
      optJib = 12.0 + ((twa - 42.0) / 10.0) * 4.0;
    } else if (twa <= 110.0) {
      const frac = (twa - 52.0) / 58.0;
      optMain = 18.0 + frac * 42.0;
      optJib = 16.0 + frac * 36.0;
    } else {
      const frac = (twa - 110.0) / 70.0;
      optMain = 60.0 + frac * 22.0;
      optJib = 52.0 + frac * 18.0;
    }
    return {
      mainSheetAngle: Math.round(optMain),
      jibSheetAngle: Math.round(optJib)
    };
  }

  function getL1MarkSequence() {
    return [
      null,      // index 0 unused
      'START',   // leg 1
      'mark1',   // leg 2
      'mark2',   // leg 3
      'mark4',   // leg 4 (gateRule)
      'mark1',   // leg 5 (gateRule)
      'mark2',   // leg 6
      'FINISH'   // leg 7
    ];
  }

  function pickOutsideGateWaypoint(boat, nextTarget, rc, pin, shoreCheckMarks) {
    if (!rc || !pin) return nextTarget;
    const brgRcToPin = getBearingDeg(rc.lat, rc.lon, pin.lat, pin.lon);
    const brgPinToRc = getBearingDeg(pin.lat, pin.lon, rc.lat, rc.lon);
    const outsidePin = projectMeters(pin, brgRcToPin, 90);
    const outsideRc = projectMeters(rc, brgPinToRc, 90);

    function scoreWp(wp) {
      let score = getDistanceM(boat.lat, boat.lon, wp.lat, wp.lon) + getDistanceM(wp.lat, wp.lon, nextTarget.lat, nextTarget.lon);
      if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
        const land = HanRiverShore.getDistanceToLandObstacleM(wp.lat, wp.lon, shoreCheckMarks);
        if (land && land.distM < 30) score += 5000;
      }
      return score;
    }
    return scoreWp(outsidePin) <= scoreWp(outsideRc) ? outsidePin : outsideRc;
  }

  /**
   * Compute steering + sail trim + gennaker commands for a Demo Mode yacht.
   */
  function computeDemoAutopilotControls(player, context) {
    const ctx = context || {};
    const marks = ctx.marks || {};
    const twd = Number.isFinite(ctx.windDirection) ? ctx.windDirection : 317;
    const gameStatus = ctx.gameStatus || 'RACING';
    const countdownSec = Number.isFinite(ctx.countdownSeconds) ? ctx.countdownSeconds : 0;
    const tierKey = player.demoTier || (player.isDemoHero ? 'ELITE' : 'UPPER_MID');
    const profile = TIER_PROFILES[tierKey] || TIER_PROFILES.UPPER_MID;
    const mem = ctx.memory || {};
    const nowMs = Date.now();

    const rc = marks.rc || null;
    const pin = marks.pin || null;
    const m1 = marks.mark1 || null;
    const m2 = marks.mark2 || null;
    const m4 = marks.mark4 || null;

    const currentHeading = Number.isFinite(player.heading) ? player.heading : twd;
    const currentTwa = absAngleDiff(twd, currentHeading);
    const optNow = computeOptimalTrim(Math.max(42, currentTwa));

    // Default returned object helper
    function buildResult(rudder, main, jib, gennaker, hint, activeCtrl, targetHdg) {
      return {
        rudderAngle: clamp(Math.round(rudder), -35, 35),
        mainSheetAngle: clamp(Math.round(main), 0, 90),
        jibSheetAngle: clamp(Math.round(jib), 0, 90),
        isGennakerHoisted: !!gennaker,
        actionHint: hint,
        activeControl: activeCtrl,
        targetHeading: Math.round(normDeg(targetHdg))
      };
    }

    // 1. Finished yacht: ease sails and glide clear
    if (player.status === 'FINISHED') {
      return buildResult(0, 68, 60, false, '🏆 완주 완료 · 세일 풀기', 'main', currentHeading);
    }

    // 2. Active 360° penalty turn: spin port quickly to clear turn
    if (player.isPenalized) {
      const dropGen = currentTwa < 88 ? false : !!player.isGennakerHoisted;
      return buildResult(-30, optNow.mainSheetAngle, optNow.jibSheetAngle, dropGen, '🔄 360° 페널티 회전 해소', 'rudder', currentHeading - 60);
    }

    const startMid = (rc && pin) ? { lat: (rc.lat + pin.lat) / 2, lon: (rc.lon + pin.lon) / 2 } : { lat: player.lat, lon: player.lon };
    const slotFrac = tierKey === 'ELITE' ? 0.24 : (tierKey === 'UPPER_MID' ? 0.52 : 0.80);
    const tierPreStartDist = tierKey === 'ELITE' ? 30 : (tierKey === 'UPPER_MID' ? 58 : 86);
    const startSlot = (rc && pin)
      ? { lat: rc.lat + (pin.lat - rc.lat) * slotFrac, lon: rc.lon + (pin.lon - rc.lon) * slotFrac }
      : startMid;

    // 3. OCS Recovery: sail straight behind pre-start line without gate rules
    if (player.isOcs) {
      const behindStart = projectMeters(startMid, twd + 180, 65);
      const returnBrg = getBearingDeg(player.lat, player.lon, behindStart.lat, behindStart.lon);
      const err = signedAngleDiff(returnBrg, currentHeading);
      const rudder = clamp(err * profile.rudderGain, -profile.maxRudder, profile.maxRudder);
      const retTwa = absAngleDiff(twd, returnBrg);
      const trim = computeOptimalTrim(Math.max(42, retTwa));
      return buildResult(rudder, trim.mainSheetAngle, trim.jibSheetAngle, false, '↩️ OCS 해소 · 스타트선 복귀', 'rudder', returnBrg);
    }

    // 4. Pre-Start Countdown / Waiting
    let targetPt = null;
    let actionHint = '⛵ 최적 코스 항해';
    let allowNoGoBeating = true;
    let nextWaypointAfterTarget = null;
    const seq = getL1MarkSequence();
    const curLeg = clamp(player.leg || 1, 1, seq.length - 1);

    if (gameStatus === 'WAITING' || gameStatus === 'COUNTDOWN_30S') {
      const distLine = (rc && pin) ? pointToSegmentDistM(player, rc, pin) : 50;
      const side = checkSideOfStartLine(player.lat, player.lon, rc, pin, m1);

      if (side === 'COURSE_SIDE' || (countdownSec > profile.preStartPushSec && distLine < 34)) {
        // Too close to line before start gun: drop back safely behind slot
        targetPt = projectMeters(startSlot, twd + 180, 58);
        actionHint = '⏱️ 스타트 대기 · 라인 후방 유지';
      } else if (countdownSec <= profile.preStartPushSec && gameStatus === 'COUNTDOWN_30S') {
        // Final timed push straight across the start line
        targetPt = projectMeters(startSlot, twd, 55);
        actionHint = '🚀 스타트 가속 · 라인 돌파!';
      } else {
        // Patrol slowly in own starting corridor behind start line without crossing rivals' lanes
        const holdAnchor = projectMeters(startSlot, twd + 180, tierPreStartDist);
        targetPt = projectMeters(holdAnchor, twd + 52, 22);
        allowNoGoBeating = false;
        const holdBrg = getBearingDeg(player.lat, player.lon, targetPt.lat, targetPt.lon);
        const err = signedAngleDiff(holdBrg, currentHeading);
        const rudder = Math.abs(err) < 2.5 ? 0 : clamp(err * profile.rudderGain, -profile.maxRudder, profile.maxRudder);
        // Slightly eased sails during early countdown to hold station cleanly
        const cruiseMain = gameStatus === 'WAITING' ? 74 : (countdownSec > 5 ? 64 : optNow.mainSheetAngle);
        const cruiseJib = gameStatus === 'WAITING' ? 68 : (countdownSec > 5 ? 58 : optNow.jibSheetAngle);
        return buildResult(rudder, cruiseMain, cruiseJib, false, '⏱️ 스타트 대기 · 라인 조절', Math.abs(rudder) >= 5 ? 'rudder' : 'main', holdBrg);
      }
    } else {
      // 5. Active L1 Racing Waypoint Selection
      const targetKey = seq[curLeg];
      const nextKey = seq[curLeg + 1] || null;

      if (nextKey === 'FINISH') {
        nextWaypointAfterTarget = projectMeters(startMid, twd + 180, 40);
      } else if (nextKey && marks[nextKey]) {
        nextWaypointAfterTarget = marks[nextKey];
      }

      if (targetKey === 'START') {
        targetPt = projectMeters(startSlot, twd, 55);
        actionHint = '🏁 스타트 라인 돌파';
      } else if (targetKey === 'FINISH') {
        targetPt = projectMeters(startMid, twd + 180, 45);
        actionHint = '🏁 피니시 라인 질주!';
      } else if (targetKey && marks[targetKey]) {
        const tm = marks[targetKey];
        const distM = getDistanceM(player.lat, player.lon, tm.lat, tm.lon);

        // Gate Avoidance during Gate-restricted Legs (Leg 4: M2->M4, Leg 5: M4->M1)
        const isGateLeg = (curLeg === 4 || curLeg === 5) && player.hasPassedStart && rc && pin;
        let gateDetourWp = null;
        if (isGateLeg) {
          const side = checkSideOfStartLine(player.lat, player.lon, rc, pin, m1);
          const crossesLineDirectly = segmentsIntersect(player, tm, rc, pin);
          const grazesLine = pointToSegmentDistM(player, rc, pin) < 75;
          if (
            player.isGatePenalized ||
            (curLeg === 4 && side === 'COURSE_SIDE' && (crossesLineDirectly || grazesLine)) ||
            (curLeg === 5 && side === 'PRE_START_SIDE' && (crossesLineDirectly || grazesLine)) ||
            crossesLineDirectly
          ) {
            gateDetourWp = pickOutsideGateWaypoint(player, tm, rc, pin, marks);
          }
        }

        if (gateDetourWp) {
          targetPt = gateDetourWp;
          actionHint = player.isGatePenalized ? '⚠️ 게이트 외곽 회항 해소' : '🚧 스타트 게이트 외곽 우회';
        } else {
          // Port-Side Counter-Clockwise Mark Rounding Strategy
          const R = profile.roundingMarginM;
          const approachBrg = getBearingDeg(player.lat, player.lon, tm.lat, tm.lon);
          const brgFromMark = getBearingDeg(tm.lat, tm.lon, player.lat, player.lon);
          const brgToNext = nextWaypointAfterTarget
            ? getBearingDeg(tm.lat, tm.lon, nextWaypointAfterTarget.lat, nextWaypointAfterTarget.lon)
            : normDeg(approachBrg - 90);

          if (distM > 78) {
            // Approach passing on starboard side of mark (mark stays to PORT)
            targetPt = projectMeters(tm, normDeg(approachBrg + 90), R);
            actionHint = targetKey === 'mark1' ? '⬆️ Mark 1 풍상 접근' : (targetKey === 'mark2' ? '⚡ Mark 2 리치 접근' : '⬇️ Mark 4 풍하 접근');
          } else {
            // Within 78m rounding orbit: check if already past mark and aligned to exit cleanly
            const relMarkFromNext = nextWaypointAfterTarget
              ? normDeg(getBearingDeg(player.lat, player.lon, tm.lat, tm.lon) - getBearingDeg(player.lat, player.lon, nextWaypointAfterTarget.lat, nextWaypointAfterTarget.lon))
              : 270;
            const exitBrg = getBearingDeg(player.lat, player.lon, (nextWaypointAfterTarget || tm).lat, (nextWaypointAfterTarget || tm).lon);
            const headingAligned = absAngleDiff(currentHeading, exitBrg) < 60;
            if (nextWaypointAfterTarget && distM <= 58 && relMarkFromNext >= 180 && relMarkFromNext <= 325 && headingAligned) {
              targetPt = nextWaypointAfterTarget;
              actionHint = '↪️ 좌현 마크 회항 완료!';
            } else {
              // Counter-clockwise orbit lead point around mark (brgFromMark decreases counter-clockwise)
              const leadBrg = normDeg(brgFromMark - 48);
              targetPt = projectMeters(tm, leadBrg, R);
              // Keep rounding hint readable
              const nextFallback = brgToNext;
              void nextFallback;
              actionHint = '🔄 마크 좌현 밀착 선회';
            }
          }
        }
      } else {
        targetPt = projectMeters(startMid, twd, 80);
      }
    }

    // 6. Compute desired heading & apply persistent upwind No-Go beating
    let desiredBrg = getBearingDeg(player.lat, player.lon, targetPt.lat, targetPt.lon);
    const desiredTwa = absAngleDiff(twd, desiredBrg);

    if (allowNoGoBeating && desiredTwa < profile.beatAngleDeg) {
      const portCloseHauled = normDeg(twd + profile.beatAngleDeg);
      const stbdCloseHauled = normDeg(twd - profile.beatAngleDeg);
      const diffPort = absAngleDiff(portCloseHauled, desiredBrg);
      const diffStbd = absAngleDiff(stbdCloseHauled, desiredBrg);

      let chosenTack = mem.preferredTack;
      if (!chosenTack) {
        chosenTack = diffStbd <= diffPort ? 'STARBOARD' : 'PORT';
        mem.preferredTack = chosenTack;
        mem.lastTackMs = nowMs;
      } else {
        const msSinceTack = nowMs - (mem.lastTackMs || 0);
        if (msSinceTack > 2200) {
          if (chosenTack === 'STARBOARD' && diffPort + profile.tackHysteresisDeg < diffStbd) {
            chosenTack = 'PORT';
            mem.preferredTack = chosenTack;
            mem.lastTackMs = nowMs;
          } else if (chosenTack === 'PORT' && diffStbd + profile.tackHysteresisDeg < diffPort) {
            chosenTack = 'STARBOARD';
            mem.preferredTack = chosenTack;
            mem.lastTackMs = nowMs;
          }
        }
      }

      // River boundary check: tack back into fairway if approaching shore (< 75m)
      if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
        const lookAhead = projectMeters(player, chosenTack === 'STARBOARD' ? stbdCloseHauled : portCloseHauled, 85);
        const land = HanRiverShore.getDistanceToLandObstacleM(lookAhead.lat, lookAhead.lon, marks);
        if (land && land.distM < 45) {
          chosenTack = chosenTack === 'STARBOARD' ? 'PORT' : 'STARBOARD';
          mem.preferredTack = chosenTack;
          mem.lastTackMs = nowMs;
        }
      }

      desiredBrg = chosenTack === 'STARBOARD' ? stbdCloseHauled : portCloseHauled;
      actionHint = chosenTack === 'STARBOARD' ? '⛵ 스타보드 택 풍상 어프로치' : '⛵ 포트 택 풍상 어프로치';
    } else if (desiredTwa >= profile.beatAngleDeg + 8) {
      mem.preferredTack = null;
    }

    // 7. Hangang Bus 68m Danger Zone Avoidance + Buoy Visual Touch Margin
    const buses = Array.isArray(ctx.hangangBuses) ? ctx.hangangBuses : [];
    for (const bus of buses) {
      const distBus = getDistanceM(player.lat, player.lon, bus.lat, bus.lon);
      if (distBus < 118) {
        const brgAway = getBearingDeg(bus.lat, bus.lon, player.lat, player.lon);
        const perp1 = normDeg((bus.heading || 0) + 90);
        const perp2 = normDeg((bus.heading || 0) - 90);
        const evadeBrg = absAngleDiff(perp1, brgAway) <= absAngleDiff(perp2, brgAway) ? perp1 : perp2;
        const blend = clamp((118 - distBus) / 48, 0.25, 0.95);
        const delta = signedAngleDiff(evadeBrg, desiredBrg);
        desiredBrg = normDeg(desiredBrg + delta * blend);
        actionHint = '⛴️ 한강버스 위험구역 회피!';
        break;
      }
    }

    // Keep clear of nearby yachts (< 48m) to avoid accidental boat-boat collisions during Demo
    const fleet = Array.isArray(ctx.players) ? ctx.players : [];
    for (const other of fleet) {
      if (!other || other.id === player.id || other.status === 'FINISHED') continue;
      const dBoat = getDistanceM(player.lat, player.lon, other.lat, other.lon);
      if (dBoat < 48 && dBoat > 0.1) {
        const awayBrg = getBearingDeg(other.lat, other.lon, player.lat, player.lon);
        const blend = clamp((48 - dBoat) / 26, 0.30, 0.90);
        const delta = signedAngleDiff(awayBrg, desiredBrg);
        desiredBrg = normDeg(desiredBrg + delta * blend);
      }
    }

    // Avoid brushing non-finish marks (< 28m clearance)
    const avoidKeys = ['mark1', 'mark2', 'mark4', 'rc', 'pin'];
    for (const k of avoidKeys) {
      const mk = marks[k];
      if (!mk) continue;
      const dm = getDistanceM(player.lat, player.lon, mk.lat, mk.lon);
      if (dm < 28 && curLeg > 1 && curLeg < 7) {
        const away = getBearingDeg(mk.lat, mk.lon, player.lat, player.lon);
        const tangentCCW = normDeg(away - 75);
        const delta = signedAngleDiff(tangentCCW, desiredBrg);
        desiredBrg = normDeg(desiredBrg + delta * 0.85);
      }
    }

    // Shore collision safety blend
    if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
      const land = HanRiverShore.getDistanceToLandObstacleM(player.lat, player.lon, marks);
      if (land && land.distM < 68 && land.normal) {
        const safeBrg = normDeg(Math.atan2(land.normal.nx, land.normal.ny) * 180 / Math.PI);
        const delta = signedAngleDiff(safeBrg, desiredBrg);
        desiredBrg = normDeg(desiredBrg + delta * clamp((68 - land.distM) / 45, 0.3, 0.9));
      }
    }

    // Emergency escape if stuck in No-Go Zone
    if (currentTwa < 42.5) {
      const portExit = normDeg(twd + 52);
      const stbdExit = normDeg(twd - 52);
      const escapeBrg = absAngleDiff(portExit, desiredBrg) <= absAngleDiff(stbdExit, desiredBrg) ? portExit : stbdExit;
      desiredBrg = escapeBrg;
      actionHint = '💨 노고존 탈출 베어어웨이';
    }

    // 8. Rudder Command
    const hdgErr = signedAngleDiff(desiredBrg, currentHeading);
    let rudderAngle = 0;
    if (Math.abs(hdgErr) >= 2.0) {
      rudderAngle = clamp(hdgErr * profile.rudderGain, -profile.maxRudder, profile.maxRudder);
    }

    // 9. Gennaker Hoist / Drop Decision
    const prevGen = !!player.isGennakerHoisted;
    const approachingUpwindMark4 = (curLeg === 4 && m4 && getDistanceM(player.lat, player.lon, m4.lat, m4.lon) < 58);
    let isGennakerHoisted = prevGen;
    if (gameStatus !== 'RACING' || approachingUpwindMark4) {
      isGennakerHoisted = false;
    } else if (!prevGen && currentTwa >= profile.gennakerHoistTwa && desiredTwa >= profile.gennakerHoistTwa - 8) {
      isGennakerHoisted = true;
    } else if (prevGen && (currentTwa <= profile.gennakerDropTwa || desiredTwa <= profile.gennakerDropTwa - 4)) {
      isGennakerHoisted = false;
    }

    // 10. Sail Trim (Main & Jib) with tier skill fidelity
    const targetTwa = absAngleDiff(twd, desiredBrg);
    const blendTwa = (currentTwa * 0.65 + targetTwa * 0.35);
    const idealTrim = computeOptimalTrim(Math.max(42, blendTwa));
    const phaseShift = tierKey === 'UPPER_MID' ? 0.0012 : (tierKey === 'MID' ? 0.0018 : 0);
    const wobble = profile.trimWobbleAmp ? Math.sin(nowMs * phaseShift) * profile.trimWobbleAmp : 0;

    const mainSheetAngle = clamp(idealTrim.mainSheetAngle + profile.trimBiasMain + wobble, 5, 88);
    const jibSheetAngle = clamp(idealTrim.jibSheetAngle + profile.trimBiasJib - wobble * 0.6, 5, 85);

    // Pick which UI control should be highlighted on the Demo Remote
    let activeControl = 'main';
    if (isGennakerHoisted !== prevGen) {
      activeControl = 'gennaker';
      actionHint = isGennakerHoisted ? '🪁 제네이커 UP! 풍하 +30% 부스트' : '🪁 제네이커 DOWN! 풍상 준비';
    } else if (Math.abs(rudderAngle) >= 8 || Math.abs(rudderAngle - (player.rudderAngle || 0)) >= 4) {
      activeControl = 'rudder';
      if (Math.abs(rudderAngle) >= 12 && !actionHint.includes('회피') && !actionHint.includes('마크')) {
        actionHint = rudderAngle < 0 ? `☸️ 좌현 변침 (러더 ${Math.round(rudderAngle)}°)` : `☸️ 우현 변침 (러더 +${Math.round(rudderAngle)}°)`;
      }
    } else if (Math.abs(jibSheetAngle - (player.jibSheetAngle || 0)) > Math.abs(mainSheetAngle - (player.mainSheetAngle || 0)) + 2) {
      activeControl = 'jib';
    }

    return buildResult(
      rudderAngle,
      mainSheetAngle,
      jibSheetAngle,
      isGennakerHoisted,
      actionHint,
      activeControl,
      desiredBrg
    );
  }

  return {
    TIER_PROFILES,
    computeOptimalTrim,
    computeDemoAutopilotControls
  };
}));
