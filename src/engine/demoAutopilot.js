/**
 * demoAutopilot.js
 * Isomorphic Gentlemanly & Smooth Tactical Autopilot for Demo Mode
 *
 * - Runs on the Browser Dashboard (`#demoRemoteOverlay`) to drive `demo_hero` strictly
 *   through visible Remote Control actions synced 1:1 with the boat.
 * - Runs on the Server (`gameEngine.js`) ONLY for background ghost rival AI yachts.
 *
 * Design principles:
 * 1. Proactive World Sailing Give-Way (RRS 10/11/12/18/14) via 5.0s CPA prediction.
 * 2. Smooth geometric counter-clockwise tangent mark rounding at safe visual radii (44-56m).
 * 3. PD-damped heading control + circular low-pass filtering for crisp, wobble-free helming.
 * 4. Early predictive Hangang Bus fairway evasion (4.5s CPA) & shore clearance.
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
      rudderGain: 0.65,
      rudderKd: 0.24,
      maxRudder: 22,
      emergencyMaxRudder: 32,
      gennakerHoistTwa: 87,
      gennakerDropTwa: 79,
      tackHysteresisDeg: 30,
      minTackTicks: 48,
      roundingMarginM: 44,
      preStartPushSec: 3.2,
      reactionAlpha: 0.75
    },
    UPPER_MID: {
      code: 'UPPER_MID',
      label: '중상급 AI',
      beatAngleDeg: 49,
      trimBiasMain: 20,
      trimBiasJib: 18,
      trimWobbleAmp: 2,
      rudderGain: 0.58,
      rudderKd: 0.22,
      maxRudder: 20,
      emergencyMaxRudder: 30,
      gennakerHoistTwa: 106,
      gennakerDropTwa: 88,
      tackHysteresisDeg: 34,
      minTackTicks: 54,
      roundingMarginM: 50,
      preStartPushSec: 2.6,
      reactionAlpha: 0.55
    },
    MID: {
      code: 'MID',
      label: '중급 AI',
      beatAngleDeg: 53,
      trimBiasMain: 28,
      trimBiasJib: 26,
      trimWobbleAmp: 3,
      rudderGain: 0.52,
      rudderKd: 0.20,
      maxRudder: 18,
      emergencyMaxRudder: 28,
      gennakerHoistTwa: 124,
      gennakerDropTwa: 98,
      tackHysteresisDeg: 38,
      minTackTicks: 60,
      roundingMarginM: 56,
      preStartPushSec: 2.0,
      reactionAlpha: 0.40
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

  function toRelMeters(refPt, pt) {
    const cosLat = Math.cos(refPt.lat * Math.PI / 180);
    return {
      x: (pt.lon - refPt.lon) * 111000 * cosLat,
      y: (pt.lat - refPt.lat) * 111000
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

  function getTack(headingDeg, twdDeg) {
    const relWind = (((twdDeg - (headingDeg || 0)) + 540) % 360) - 180;
    return relWind >= 0 ? 'STARBOARD' : 'PORT';
  }

  /**
   * Ensure a candidate heading stays cleanly outside the No-Go zone (>= minTwa deg off wind).
   */
  function keepOutOfNoGo(candidateBrg, twdDeg, minTwaDeg = 46, avoidBrg = null) {
    const twa = absAngleDiff(twdDeg, candidateBrg);
    if (twa >= minTwaDeg) return normDeg(candidateBrg);
    const portExit = normDeg(twdDeg + minTwaDeg);
    const stbdExit = normDeg(twdDeg - minTwaDeg);
    if (avoidBrg !== null && Number.isFinite(avoidBrg)) {
      return absAngleDiff(portExit, avoidBrg) >= absAngleDiff(stbdExit, avoidBrg)
        ? portExit
        : stbdExit;
    }
    return absAngleDiff(portExit, candidateBrg) <= absAngleDiff(stbdExit, candidateBrg)
      ? portExit
      : stbdExit;
  }

  /**
   * Matches gameEngine.js lines optimal main & jib sheet angles for a given TWA.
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
    const outsidePin = projectMeters(pin, brgRcToPin, 105);
    const outsideRc = projectMeters(rc, brgPinToRc, 105);

    function scoreWp(wp) {
      let score = getDistanceM(boat.lat, boat.lon, wp.lat, wp.lon) + getDistanceM(wp.lat, wp.lon, nextTarget.lat, nextTarget.lon);
      if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
        const land = HanRiverShore.getDistanceToLandObstacleM(wp.lat, wp.lon, shoreCheckMarks);
        if (land && land.distM < 32) score += 5000;
      }
      return score;
    }
    return scoreWp(outsidePin) <= scoreWp(outsideRc) ? outsidePin : outsideRc;
  }

  /**
   * True World Sailing Give-Way (피항선) Predictive Avoidance via 5.0-second CPA.
   * Aligns 1:1 with worldSailingRules.js priority: RRS-18 -> RRS-10 -> RRS-11 -> RRS-12 -> RRS-14.
   */
  function evaluateGentlemanGiveWay(player, other, twdDeg, marks, curLeg, desiredBrg) {
    const rel = toRelMeters(player, other);
    const distM = Math.hypot(rel.x, rel.y);
    if (distM < 0.1 || distM > 175) return null;

    // Velocity in simulation m/s (knots * 0.514444 * timeMultiplier 3.0)
    const speedScale = 0.514444 * 3.0;
    const hMe = ((player.heading || 0) * Math.PI) / 180;
    const hOt = ((other.heading || 0) * Math.PI) / 180;
    const vMeX = (player.speedKnots || 4) * speedScale * Math.sin(hMe);
    const vMeY = (player.speedKnots || 4) * speedScale * Math.cos(hMe);
    const vOtX = (other.speedKnots || 4) * speedScale * Math.sin(hOt);
    const vOtY = (other.speedKnots || 4) * speedScale * Math.cos(hOt);

    const dvX = vOtX - vMeX;
    const dvY = vOtY - vMeY;
    const dvSq = dvX * dvX + dvY * dvY;
    let tCpa = 0;
    if (dvSq > 0.25) {
      tCpa = clamp(-(rel.x * dvX + rel.y * dvY) / dvSq, 0, 7.0);
    }
    const cpaX = rel.x + dvX * tCpa;
    const cpaY = rel.y + dvY * tCpa;
    const cpaDistM = Math.hypot(cpaX, cpaY);

    if (cpaDistM >= 76 && distM >= 84) return null;

    const brgToOther = normDeg(Math.atan2(rel.x, rel.y) * 180 / Math.PI);
    const brgAway = normDeg(brgToOther + 180);

    // Check overlap geometry (matching worldSailingRules.js)
    let avgFx = Math.sin(hMe) + Math.sin(hOt);
    let avgFy = Math.cos(hMe) + Math.cos(hOt);
    const avgLen = Math.hypot(avgFx, avgFy) || 1;
    avgFx /= avgLen;
    avgFy /= avgLen;
    const longDiff = rel.x * avgFx + rel.y * avgFy; // >0 => other is ahead of player
    const latDiff = Math.abs(rel.x * (-avgFy) + rel.y * avgFx);
    const isOverlapped = (Math.abs(longDiff) <= 30) || (Math.abs(longDiff) <= 42 && latDiff >= 9);

    const emergency = distM < 62 || cpaDistM < 42;
    const urgency = clamp((emergency ? (70 - distM) / 26 : (86 - Math.min(distM, cpaDistM)) / 48), 0.38, 0.96);

    // 1. RRS Rule 18: Mark-Room inside 115m zone (checks all course marks matching worldSailingRules.js)
    const seq = getL1MarkSequence();
    const curMarkKey = seq[curLeg];
    for (const mkKey of [curMarkKey, 'mark1', 'mark2', 'mark4']) {
      if (!mkKey || !marks || !marks[mkKey]) continue;
      const mPos = marks[mkKey];
      const myMarkDist = getDistanceM(player.lat, player.lon, mPos.lat, mPos.lon);
      const otMarkDist = getDistanceM(other.lat, other.lon, mPos.lat, mPos.lon);
      if ((myMarkDist <= 115 || otMarkDist <= 115) && isOverlapped && (myMarkDist > otMarkDist + 2)) {
        const awayFromMark = getBearingDeg(mPos.lat, mPos.lon, player.lat, player.lon);
        const safeOut = normDeg(awayFromMark + signedAngleDiff(brgAway, awayFromMark) * 0.45);
        const evadeHeading = keepOutOfNoGo(normDeg(desiredBrg + signedAngleDiff(safeOut, desiredBrg) * 0.68), twdDeg, 46, brgToOther);
        return {
          shouldYield: true,
          emergency,
          evadeHeading,
          blend: Math.max(0.70, urgency),
          slowDown: emergency,
          hint: '🤝 RRS-18 피항 · 안쪽정 마크룸 양보'
        };
      }
    }

    // 2. RRS Rule 10: Opposite Tacks (Port yields to Starboard by aiming generously astern of Starboard boat)
    const myTack = getTack(player.heading, twdDeg);
    const otTack = getTack(other.heading, twdDeg);
    if (myTack !== otTack) {
      if (myTack === 'PORT') {
        const sternPt = projectMeters(other, normDeg((other.heading || 0) + 180), 72);
        let passSternBrg = getBearingDeg(player.lat, player.lon, sternPt.lat, sternPt.lon);
        if (distM < 72) {
          passSternBrg = normDeg(passSternBrg + signedAngleDiff(brgAway, passSternBrg) * 0.35);
        }
        passSternBrg = keepOutOfNoGo(passSternBrg, twdDeg, 46, brgToOther);
        return {
          shouldYield: true,
          emergency: true,
          evadeHeading: passSternBrg,
          blend: clamp(urgency + 0.25, 0.65, 0.98),
          slowDown: false,
          hint: '🤝 RRS-10 피항 · 스타보드정 선미 양보'
        };
      }
      // Starboard boat keeps smooth course unless imminent visual contact (< 50m -> RRS 14)
      if (distM < 50) {
        return {
          shouldYield: true,
          emergency: true,
          evadeHeading: keepOutOfNoGo(brgAway, twdDeg, 46, brgToOther),
          blend: 0.80,
          slowDown: false,
          hint: '🛡️ RRS-14 접촉 방지 · 안전 회피'
        };
      }
      return null;
    }

    // 3. RRS Rule 11: Same Tack Overlapped (Windward yields to Leeward)
    if (isOverlapped) {
      const twRad = (twdDeg * Math.PI) / 180;
      const windProjDiff = rel.x * Math.sin(twRad) + rel.y * Math.cos(twRad); // >0 => other is further windward
      if (windProjDiff < -1.5) {
        const signAway = signedAngleDiff(brgAway, desiredBrg) >= 0 ? 1 : -1;
        const offsetDeg = clamp((84 - Math.min(distM, cpaDistM)) * 0.55, 22, 42);
        const evadeHeading = keepOutOfNoGo(normDeg(desiredBrg + signAway * offsetDeg), twdDeg, 46, brgToOther);
        return {
          shouldYield: true,
          emergency,
          evadeHeading,
          blend: Math.max(0.65, urgency),
          slowDown: emergency,
          hint: '🤝 RRS-11 피항 · 풍하정 공간 양보'
        };
      }
      if (distM < 48) {
        const signAway = signedAngleDiff(brgAway, desiredBrg) >= 0 ? 1 : -1;
        return {
          shouldYield: true,
          emergency: true,
          evadeHeading: keepOutOfNoGo(normDeg(desiredBrg + signAway * 28), twdDeg, 46, brgToOther),
          blend: 0.78,
          slowDown: false,
          hint: '🛡️ RRS-14 접촉 방지 · 공간 유지'
        };
      }
      return null;
    }

    // 4. RRS Rule 12: Same Tack, Clear Astern yields to Clear Ahead
    if (longDiff > 0) {
      const optRight = keepOutOfNoGo(normDeg(desiredBrg + 34), twdDeg, 46, brgToOther);
      const optLeft = keepOutOfNoGo(normDeg(desiredBrg - 34), twdDeg, 46, brgToOther);
      const evadeHeading = absAngleDiff(optRight, brgAway) <= absAngleDiff(optLeft, brgAway) ? optRight : optLeft;
      return {
        shouldYield: true,
        emergency,
        evadeHeading,
        blend: Math.max(0.60, urgency),
        slowDown: distM < 62,
        hint: '🤝 RRS-12 피항 · 전방정 안전 회피'
      };
    }

    if (distM < 46) {
      return {
        shouldYield: true,
        emergency: true,
        evadeHeading: keepOutOfNoGo(brgAway, twdDeg, 46, brgToOther),
        blend: 0.68,
        slowDown: false,
        hint: '🛡️ RRS-14 접촉 방지 · 안전 거리 유지'
      };
    }
    return null;
  }

  /**
   * Smooth, Gentlemanly Demo Mode Autopilot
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

    mem.tickCount = (mem.tickCount || 0) + 1;

    const rc = marks.rc || null;
    const pin = marks.pin || null;
    const m1 = marks.mark1 || null;
    const m4 = marks.mark4 || null;

    const currentHeading = Number.isFinite(player.heading) ? player.heading : twd;
    const prevHeading = Number.isFinite(mem.prevHeading) ? mem.prevHeading : currentHeading;
    const headingRateStep = signedAngleDiff(currentHeading, prevHeading);
    mem.prevHeading = currentHeading;

    const currentTwa = absAngleDiff(twd, currentHeading);
    const optNow = computeOptimalTrim(Math.max(42, currentTwa));

    function buildResult(rudder, main, jib, gennaker, hint, activeCtrl, targetHdg, isYielding = false) {
      return {
        rudderAngle: clamp(Math.round(rudder), -35, 35),
        mainSheetAngle: clamp(Math.round(main), 0, 90),
        jibSheetAngle: clamp(Math.round(jib), 0, 90),
        isGennakerHoisted: !!gennaker,
        actionHint: hint,
        activeControl: activeCtrl,
        targetHeading: Math.round(normDeg(targetHdg)),
        isYielding: !!isYielding
      };
    }

    function computePdRudder(targetBrg, allowEmergencyMax) {
      // Circular low-pass smoothing on target heading prevents jagged steering
      if (!Number.isFinite(mem.smoothedBrg)) {
        mem.smoothedBrg = targetBrg;
      } else {
        const smoothAlpha = allowEmergencyMax ? 0.85 : 0.34;
        mem.smoothedBrg = normDeg(mem.smoothedBrg + signedAngleDiff(targetBrg, mem.smoothedBrg) * smoothAlpha);
      }
      const err = signedAngleDiff(mem.smoothedBrg, currentHeading);
      const maxR = allowEmergencyMax ? profile.emergencyMaxRudder : profile.maxRudder;
      if (Math.abs(err) < 2.2 && Math.abs(headingRateStep) < 1.5) return 0;
      const raw = err * profile.rudderGain - headingRateStep * profile.rudderKd;
      return clamp(raw, -maxR, maxR);
    }

    // 1. Finished yacht: ease sails gently and hold straight course
    if (player.status === 'FINISHED') {
      mem.smoothedBrg = currentHeading;
      return buildResult(0, 68, 60, false, '🏆 완주 완료 · 세일 풀기', 'main', currentHeading);
    }

    // 2. Active 360° penalty turn (fallback if fouled externally): steady port turn
    if (player.isPenalized) {
      mem.smoothedBrg = undefined;
      const dropGen = currentTwa < 88 ? false : !!player.isGennakerHoisted;
      return buildResult(-28, optNow.mainSheetAngle, optNow.jibSheetAngle, dropGen, '🔄 360° 페널티 회전 해소', 'rudder', currentHeading - 60);
    }

    const startMid = (rc && pin) ? { lat: (rc.lat + pin.lat) / 2, lon: (rc.lon + pin.lon) / 2 } : { lat: player.lat, lon: player.lon };
    const slotFrac = tierKey === 'ELITE' ? 0.34 : (tierKey === 'UPPER_MID' ? 0.48 : 0.62);
    const tierPreStartDist = tierKey === 'ELITE' ? 42 : (tierKey === 'UPPER_MID' ? 68 : 94);
    const startSlot = (rc && pin)
      ? { lat: rc.lat + (pin.lat - rc.lat) * slotFrac, lon: rc.lon + (pin.lon - rc.lon) * slotFrac }
      : startMid;

    // 3. OCS Recovery: sail calmly behind pre-start line
    if (player.isOcs) {
      const behindStart = projectMeters(startMid, twd + 180, 65);
      const returnBrg = getBearingDeg(player.lat, player.lon, behindStart.lat, behindStart.lon);
      const rudder = computePdRudder(returnBrg, true);
      const retTwa = absAngleDiff(twd, returnBrg);
      const trim = computeOptimalTrim(Math.max(42, retTwa));
      return buildResult(rudder, trim.mainSheetAngle, trim.jibSheetAngle, false, '↩️ OCS 해소 · 스타트선 복귀', 'rudder', returnBrg);
    }

    // 4. Graceful Parallel Pre-Start (Sail-Easing Speed Control, Zero U-Turns)
    const seq = getL1MarkSequence();
    const curLeg = clamp(player.leg || 1, 1, seq.length - 1);

    if (gameStatus === 'WAITING' || gameStatus === 'COUNTDOWN_30S') {
      const distLine = (rc && pin) ? pointToSegmentDistM(player, rc, pin) : 55;
      const side = checkSideOfStartLine(player.lat, player.lon, rc, pin, m1);
      let preTarget = null;
      let preHint = '⏱️ 스타트 대기 · 평행 순항';
      let cruiseMain = 70;
      let cruiseJib = 64;

      if (side === 'COURSE_SIDE' || (countdownSec > profile.preStartPushSec && distLine < 34)) {
        // Gently ease sails and angle parallel along start line away from course side
        preTarget = projectMeters(startSlot, twd + 180, tierPreStartDist + 14);
        cruiseMain = 84;
        cruiseJib = 78;
        preHint = '⏱️ 스타트 대기 · 세일 풀어 속도 조절';
      } else if (countdownSec <= profile.preStartPushSec && gameStatus === 'COUNTDOWN_30S') {
        preTarget = projectMeters(startSlot, twd, 55);
        const pushTrim = computeOptimalTrim(Math.max(42, currentTwa));
        cruiseMain = clamp(pushTrim.mainSheetAngle + profile.trimBiasMain * 0.4, 10, 82);
        cruiseJib = clamp(pushTrim.jibSheetAngle + profile.trimBiasJib * 0.4, 10, 78);
        preHint = '🚀 스타트 가속 · 라인 돌파!';
      } else {
        // Smooth starboard close-reach along own start corridor
        const laneOrigin = projectMeters(startSlot, twd + 180, tierPreStartDist);
        preTarget = projectMeters(laneOrigin, twd - 52, 55);
        cruiseMain = gameStatus === 'WAITING' ? 76 : 68;
        cruiseJib = gameStatus === 'WAITING' ? 70 : 62;
      }

      let preBrg = keepOutOfNoGo(getBearingDeg(player.lat, player.lon, preTarget.lat, preTarget.lon), twd, 46);
      // Apply gentle boat separation during pre-start so lanes stay cleanly separated
      const fleetPre = Array.isArray(ctx.players) ? ctx.players : [];
      for (const other of fleetPre) {
        if (!other || other.id === player.id) continue;
        const yieldPre = evaluateGentlemanGiveWay(player, other, twd, marks, curLeg, preBrg);
        if (yieldPre && yieldPre.shouldYield) {
          preBrg = normDeg(preBrg + signedAngleDiff(yieldPre.evadeHeading, preBrg) * yieldPre.blend);
          if (yieldPre.slowDown) {
            cruiseMain = 82;
            cruiseJib = 76;
          }
          preHint = yieldPre.hint;
          break;
        }
      }

      const rudder = computePdRudder(preBrg, false);
      return buildResult(rudder, cruiseMain, cruiseJib, false, preHint, Math.abs(rudder) >= 5 ? 'rudder' : 'main', preBrg);
    }

    // 5. Active L1 Racing Waypoint Selection
    let targetPt = null;
    let actionHint = '⛵ 최적 코스 항해';
    let allowNoGoBeating = true;
    let nextWaypointAfterTarget = null;
    let isEmergencySteering = false;
    let easeSailsForYield = false;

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
        const grazesLine = pointToSegmentDistM(player, rc, pin) < 90;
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
        // Continuous Smooth Counter-Clockwise Tangent Mark Rounding (44-56m concentric radii)
        const R = profile.roundingMarginM;
        const brgFromMark = getBearingDeg(tm.lat, tm.lon, player.lat, player.lon);

        if (distM > R + 18) {
          const alphaDeg = Math.acos(clamp(R / distM, -1, 1)) * 180 / Math.PI;
          const tangentBrg = normDeg(brgFromMark - alphaDeg);
          targetPt = projectMeters(tm, tangentBrg, R);
          actionHint = targetKey === 'mark1' ? '⬆️ Mark 1 풍상 접근' : (targetKey === 'mark2' ? '⚡ Mark 2 리치 접근' : '⬇️ Mark 4 풍하 접근');
        } else {
          const relMarkFromNext = nextWaypointAfterTarget
            ? normDeg(getBearingDeg(player.lat, player.lon, tm.lat, tm.lon) - getBearingDeg(player.lat, player.lon, nextWaypointAfterTarget.lat, nextWaypointAfterTarget.lon))
            : 270;
          const clearSegmentDist = nextWaypointAfterTarget ? pointToSegmentDistM(tm, player, nextWaypointAfterTarget) : 999;
          const exitBrg = getBearingDeg(player.lat, player.lon, (nextWaypointAfterTarget || tm).lat, (nextWaypointAfterTarget || tm).lon);
          const headingAligned = absAngleDiff(currentHeading, exitBrg) < 62;

          if (nextWaypointAfterTarget && distM <= 68 && relMarkFromNext >= 182 && relMarkFromNext <= 328 && headingAligned && clearSegmentDist >= 34) {
            targetPt = nextWaypointAfterTarget;
            actionHint = '↪️ 좌현 마크 회항 완료!';
          } else {
            const leadBrg = normDeg(brgFromMark - 40);
            targetPt = projectMeters(tm, leadBrg, R);
            actionHint = '🔄 마크 좌현 부드러운 선회';
          }
        }
      }
    } else {
      targetPt = projectMeters(startMid, twd, 80);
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
      // Right after crossing Start Line on Leg 2 (within 185m), climb out in clean parallel STARBOARD lanes
      // so boats never X-cross each other or swing into the RC boat right off the starting line.
      const distStartLineM = (rc && pin) ? pointToSegmentDistM(player, rc, pin) : 999;
      if (curLeg === 2 && distStartLineM < 185) {
        chosenTack = 'STARBOARD';
        mem.preferredTack = 'STARBOARD';
        mem.lastTackTick = mem.tickCount;
      } else if (!chosenTack) {
        chosenTack = diffStbd <= diffPort ? 'STARBOARD' : 'PORT';
        mem.preferredTack = chosenTack;
        mem.lastTackTick = mem.tickCount;
      } else {
        const ticksSinceTack = mem.tickCount - (mem.lastTackTick || 0);
        if (ticksSinceTack >= profile.minTackTicks) {
          if (chosenTack === 'STARBOARD' && diffPort + profile.tackHysteresisDeg < diffStbd) {
            chosenTack = 'PORT';
            mem.preferredTack = chosenTack;
            mem.lastTackTick = mem.tickCount;
          } else if (chosenTack === 'PORT' && diffStbd + profile.tackHysteresisDeg < diffPort) {
            chosenTack = 'STARBOARD';
            mem.preferredTack = chosenTack;
            mem.lastTackTick = mem.tickCount;
          }
        }
      }

      // River boundary check: tack calmly back into fairway before approaching shore
      if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
        const lookAhead = projectMeters(player, chosenTack === 'STARBOARD' ? stbdCloseHauled : portCloseHauled, 95);
        const land = HanRiverShore.getDistanceToLandObstacleM(lookAhead.lat, lookAhead.lon, marks);
        if (land && land.distM < 55) {
          chosenTack = chosenTack === 'STARBOARD' ? 'PORT' : 'STARBOARD';
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        }
      }

      desiredBrg = chosenTack === 'STARBOARD' ? stbdCloseHauled : portCloseHauled;
      actionHint = chosenTack === 'STARBOARD' ? '⛵ 스타보드 택 풍상 순항' : '⛵ 포트 택 풍상 순항';
    } else if (desiredTwa >= profile.beatAngleDeg + 10) {
      mem.preferredTack = null;
    }

    // 7. World Sailing Gentlemanly Give-Way (RRS 18 / 10 / 11 / 12 / 14) Predictive Yield
    const fleet = Array.isArray(ctx.players) ? ctx.players : [];
    let highestPriorityYield = null;
    for (const other of fleet) {
      if (!other || other.id === player.id || other.status === 'FINISHED') continue;
      const y = evaluateGentlemanGiveWay(player, other, twd, marks, curLeg, desiredBrg);
      if (y && y.shouldYield) {
        if (!highestPriorityYield || y.blend > highestPriorityYield.blend) {
          highestPriorityYield = y;
        }
      }
    }
    if (highestPriorityYield) {
      const delta = signedAngleDiff(highestPriorityYield.evadeHeading, desiredBrg);
      desiredBrg = keepOutOfNoGo(normDeg(desiredBrg + delta * highestPriorityYield.blend), twd, 46, normDeg(highestPriorityYield.evadeHeading + 180));
      actionHint = highestPriorityYield.hint;
      isEmergencySteering = true;
      if (highestPriorityYield.slowDown) easeSailsForYield = true;
    }

    // 8. Early Predictive Hangang Bus Fairway Evasion (4.5s CPA + 185m guard)
    const buses = Array.isArray(ctx.hangangBuses) ? ctx.hangangBuses : [];
    const speedScale = 0.514444 * 3.0;
    const hMe = ((player.heading || 0) * Math.PI) / 180;
    const vMeX = (player.speedKnots || 4) * speedScale * Math.sin(hMe);
    const vMeY = (player.speedKnots || 4) * speedScale * Math.cos(hMe);
    for (const bus of buses) {
      if (!bus || bus.active === false) continue;
      const relB = toRelMeters(player, bus);
      const distBus = Math.hypot(relB.x, relB.y);
      if (distBus < 185) {
        const hBus = ((bus.heading || 0) * Math.PI) / 180;
        const vBusX = (bus.speedKnots || 17.6) * speedScale * Math.sin(hBus);
        const vBusY = (bus.speedKnots || 17.6) * speedScale * Math.cos(hBus);
        const dvX = vBusX - vMeX;
        const dvY = vBusY - vMeY;
        const dvSq = dvX * dvX + dvY * dvY;
        const tCpaB = dvSq > 0.25 ? clamp(-(relB.x * dvX + relB.y * dvY) / dvSq, 0, 4.5) : 0;
        const busCpaDist = Math.hypot(relB.x + dvX * tCpaB, relB.y + dvY * tCpaB);

        if (busCpaDist < 105 || distBus < 125) {
          const brgAway = getBearingDeg(bus.lat, bus.lon, player.lat, player.lon);
          const sternBrg = normDeg((bus.heading || 0) + 180);
          const perp1 = normDeg((bus.heading || 0) + 95);
          const perp2 = normDeg((bus.heading || 0) - 95);
          const bestPerp = absAngleDiff(perp1, brgAway) <= absAngleDiff(perp2, brgAway) ? perp1 : perp2;
          const evadeBusBrg = distBus < 115 ? bestPerp : (absAngleDiff(sternBrg, brgAway) < 75 ? sternBrg : bestPerp);
          const blend = clamp((175 - Math.min(distBus, busCpaDist)) / 70, 0.35, 0.92);
          const delta = signedAngleDiff(keepOutOfNoGo(evadeBusBrg, twd, 46), desiredBrg);
          desiredBrg = keepOutOfNoGo(normDeg(desiredBrg + delta * blend), twd, 46);
          actionHint = '⛴️ 한강버스 항로 사전 회피!';
          if (distBus < 115) isEmergencySteering = true;
          break;
        }
      }
    }

    // 9. Strong Visual Buoy Clearance Buffer (44m > 27.5m hull-buoy contact radius, guard course buoys even on Finish exit)
    const avoidKeys = (curLeg === 1)
      ? ['rc', 'pin', 'mark1']
      : (curLeg >= 7 ? ['mark1', 'mark2', 'mark4'] : ['mark1', 'mark2', 'mark4', 'rc', 'pin']);
    if (curLeg >= 1 && curLeg <= 7) {
      for (const k of avoidKeys) {
        const mk = marks[k];
        if (!mk) continue;
        const dm = getDistanceM(player.lat, player.lon, mk.lat, mk.lon);
        if (dm < 44) {
          const away = getBearingDeg(mk.lat, mk.lon, player.lat, player.lon);
          const tangentCCW = normDeg(away - 60);
          const safeTangent = keepOutOfNoGo(tangentCCW, twd, 44);
          const blend = clamp((46 - dm) / 14, 0.58, 0.98);
          desiredBrg = normDeg(desiredBrg + signedAngleDiff(safeTangent, desiredBrg) * blend);
          isEmergencySteering = true;
        }
      }
    }

    // Shore collision safety blend
    if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
      const land = HanRiverShore.getDistanceToLandObstacleM(player.lat, player.lon, marks);
      if (land && land.distM < 72 && land.normal) {
        const safeBrg = keepOutOfNoGo(normDeg(Math.atan2(land.normal.nx, land.normal.ny) * 180 / Math.PI), twd, 46);
        const delta = signedAngleDiff(safeBrg, desiredBrg);
        desiredBrg = normDeg(desiredBrg + delta * clamp((72 - land.distM) / 45, 0.35, 0.92));
      }
    }

    // Gentle escape if accidentally inside No-Go Zone
    if (currentTwa < 42.5) {
      desiredBrg = keepOutOfNoGo(desiredBrg, twd, 52);
      actionHint = '💨 노고존 탈출 베어어웨이';
      isEmergencySteering = true;
    }

    // Course-Side Departure Lock right after valid start (never dip back across RC-Pin into Leg 2 Gate)
    if (curLeg === 2 && rc && pin) {
      const dLineNow = pointToSegmentDistM(player, rc, pin);
      if (dLineNow < 55 && absAngleDiff(desiredBrg, twd) > 72) {
        desiredBrg = normDeg(twd - 52);
        isEmergencySteering = true;
      }
    }

    // 10. Smooth PD-Damped Rudder Command
    const rudderAngle = computePdRudder(desiredBrg, isEmergencySteering);

    // 11. Gennaker Hoist / Drop Decision (drop early 125m before Mark 4 for crisp controlled rounding)
    const prevGen = !!player.isGennakerHoisted;
    const approachingMark4 = (curLeg === 4 && m4 && getDistanceM(player.lat, player.lon, m4.lat, m4.lon) < 125);
    let isGennakerHoisted = prevGen;
    if (gameStatus !== 'RACING' || approachingMark4 || easeSailsForYield) {
      isGennakerHoisted = false;
    } else if (!prevGen && currentTwa >= profile.gennakerHoistTwa && desiredTwa >= profile.gennakerHoistTwa - 8) {
      isGennakerHoisted = true;
    } else if (prevGen && (currentTwa <= profile.gennakerDropTwa || desiredTwa <= profile.gennakerDropTwa - 4)) {
      isGennakerHoisted = false;
    }

    // 12. Sail Trim (Main & Jib)
    const targetTwa = absAngleDiff(twd, desiredBrg);
    const blendTwa = (currentTwa * 0.65 + targetTwa * 0.35);
    const idealTrim = computeOptimalTrim(Math.max(42, blendTwa));
    const phaseRate = tierKey === 'UPPER_MID' ? 0.06 : (tierKey === 'MID' ? 0.09 : 0);
    const wobble = profile.trimWobbleAmp ? Math.sin(mem.tickCount * phaseRate) * profile.trimWobbleAmp : 0;

    let mainSheetAngle = clamp(idealTrim.mainSheetAngle + profile.trimBiasMain + wobble, 8, 86);
    let jibSheetAngle = clamp(idealTrim.jibSheetAngle + profile.trimBiasJib - wobble * 0.5, 8, 82);
    if (easeSailsForYield) {
      mainSheetAngle = clamp(mainSheetAngle + 22, 12, 85);
      jibSheetAngle = clamp(jibSheetAngle + 20, 12, 80);
    }

    // Highlight active remote control cleanly
    let activeControl = 'main';
    if (isGennakerHoisted !== prevGen) {
      activeControl = 'gennaker';
      actionHint = isGennakerHoisted ? '🪁 제네이커 UP! 풍하 +30% 가속' : '🪁 제네이커 DOWN! 마크 회항 준비';
    } else if (Math.abs(rudderAngle) >= 7 || Math.abs(rudderAngle - (player.rudderAngle || 0)) >= 3) {
      activeControl = 'rudder';
      if (Math.abs(rudderAngle) >= 10 && !actionHint.includes('피항') && !actionHint.includes('회피') && !actionHint.includes('마크')) {
        actionHint = rudderAngle < 0 ? `☸️ 좌현 선회 (러더 ${Math.round(rudderAngle)}°)` : `☸️ 우현 선회 (러더 +${Math.round(rudderAngle)}°)`;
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
      desiredBrg,
      !!highestPriorityYield
    );
  }

  return {
    TIER_PROFILES,
    computeOptimalTrim,
    computeDemoAutopilotControls,
    evaluateGentlemanGiveWay
  };
}));
