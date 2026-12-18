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
      label: '리모콘호',
      useIdealLayline: true,
      laylineTackLeadDeg: 3.5,
      downwindGybeAngleDeg: 145,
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
      minTackTicks: 62,
      roundingMarginM: 45,
      preStartPushSec: 3.6,
      reactionAlpha: 0.75
    },
    UPPER_MID: {
      code: 'UPPER_MID',
      label: '데모1호',
      useIdealLayline: false,
      beatAngleDeg: 48,
      trimBiasMain: 16,
      trimBiasJib: 14,
      trimWobbleAmp: 2,
      rudderGain: 0.58,
      rudderKd: 0.22,
      maxRudder: 20,
      emergencyMaxRudder: 30,
      gennakerHoistTwa: 106,
      gennakerDropTwa: 88,
      tackHysteresisDeg: 34,
      minTackTicks: 54,
      roundingMarginM: 48,
      preStartPushSec: 2.8,
      reactionAlpha: 0.55
    },
    MID: {
      code: 'MID',
      label: '데모2호',
      useIdealLayline: false,
      beatAngleDeg: 50,
      trimBiasMain: 22,
      trimBiasJib: 20,
      trimWobbleAmp: 3,
      rudderGain: 0.52,
      rudderKd: 0.20,
      maxRudder: 18,
      emergencyMaxRudder: 28,
      gennakerHoistTwa: 112,
      gennakerDropTwa: 94,
      tackHysteresisDeg: 38,
      minTackTicks: 60,
      roundingMarginM: 52,
      preStartPushSec: 2.8,
      reactionAlpha: 0.50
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
  function evaluateGentlemanGiveWay(player, other, twdDeg, marks, curLeg, desiredBrg, gameStatus = 'RACING') {
    const rel = toRelMeters(player, other);
    const distM = Math.hypot(rel.x, rel.y);
    const maxHorizon = gameStatus === 'RACING' ? 185 : 52;
    if (distM < 0.1 || distM > maxHorizon) return null;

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
      tCpa = clamp(-(rel.x * dvX + rel.y * dvY) / dvSq, 0, gameStatus === 'RACING' ? 7.0 : 3.5);
    }
    const cpaX = rel.x + dvX * tCpa;
    const cpaY = rel.y + dvY * tCpa;
    const cpaDistM = Math.hypot(cpaX, cpaY);

    const oppositeFlow = absAngleDiff(player.heading || 0, other.heading || 0) > 70;
    const cpaLimit = gameStatus === 'RACING' ? (oppositeFlow ? 80 : 68) : 44;
    const distLimit = gameStatus === 'RACING' ? (oppositeFlow ? 84 : 74) : 48;
    if (cpaDistM >= cpaLimit && distM >= distLimit) return null;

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

    const emergency = distM < 58 || cpaDistM < 42;
    const urgency = clamp((emergency ? (66 - distM) / 26 : (88 - Math.min(distM, cpaDistM)) / 48), 0.38, 0.96);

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
        const sternPt = projectMeters(other, normDeg((other.heading || 0) + 180), 88);
        let passSternBrg = getBearingDeg(player.lat, player.lon, sternPt.lat, sternPt.lon);
        if (distM < 72) {
          passSternBrg = normDeg(passSternBrg + signedAngleDiff(brgAway, passSternBrg) * 0.42);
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
      // Starboard boat keeps smooth course unless imminent visual contact (< 48m -> RRS 14)
      if (distM < 48) {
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
        const offsetDeg = oppositeFlow
          ? clamp((96 - Math.min(distM, cpaDistM)) * 0.80, 42, 72)
          : clamp((84 - Math.min(distM, cpaDistM)) * 0.62, 24, 48);
        const evadeCandidate = (distM < 56 || cpaDistM < 42)
          ? normDeg(desiredBrg + signedAngleDiff(brgAway, desiredBrg) * 0.78)
          : normDeg(desiredBrg + signAway * offsetDeg);
        const evadeHeading = keepOutOfNoGo(evadeCandidate, twdDeg, 46, brgToOther);
        return {
          shouldYield: true,
          emergency,
          evadeHeading,
          blend: clamp(urgency + 0.14, 0.70, 0.98),
          slowDown: emergency,
          hint: '🤝 RRS-11 피항 · 풍하정 공간 양보'
        };
      }
      if (distM < 46) {
        const signAway = signedAngleDiff(brgAway, desiredBrg) >= 0 ? 1 : -1;
        return {
          shouldYield: true,
          emergency: true,
          evadeHeading: keepOutOfNoGo(normDeg(desiredBrg + signAway * 34), twdDeg, 46, brgToOther),
          blend: 0.82,
          slowDown: false,
          hint: '🛡️ RRS-14 접촉 방지 · 공간 유지'
        };
      }
      return null;
    }

    // 4. RRS Rule 12: Same Tack, Clear Astern yields to Clear Ahead
    if (longDiff > 0) {
      const optRight = keepOutOfNoGo(normDeg(desiredBrg + 38), twdDeg, 46, brgToOther);
      const optLeft = keepOutOfNoGo(normDeg(desiredBrg - 38), twdDeg, 46, brgToOther);
      const evadeHeading = absAngleDiff(optRight, brgAway) <= absAngleDiff(optLeft, brgAway) ? optRight : optLeft;
      return {
        shouldYield: true,
        emergency,
        evadeHeading,
        blend: Math.max(0.64, urgency),
        slowDown: distM < 62,
        hint: '🤝 RRS-12 피항 · 전방정 안전 회피'
      };
    }

    if (distM < 46) {
      return {
        shouldYield: true,
        emergency: true,
        evadeHeading: keepOutOfNoGo(brgAway, twdDeg, 46, brgToOther),
        blend: 0.78,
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
    const m2 = marks.mark2 || null;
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
      // Snap through tacks & mark turns so circular LPF never stalls at Head-to-Wind (No-Go Zone)
      const largeTurn = absAngleDiff(targetBrg, currentHeading) > 48;
      const filterWouldCrossNoGo = Number.isFinite(mem.smoothedBrg) && absAngleDiff(mem.smoothedBrg, twd) < 42;
      if (!Number.isFinite(mem.smoothedBrg) || largeTurn || filterWouldCrossNoGo) {
        mem.smoothedBrg = targetBrg;
      } else {
        const smoothAlpha = allowEmergencyMax ? 0.85 : 0.42;
        mem.smoothedBrg = normDeg(mem.smoothedBrg + signedAngleDiff(targetBrg, mem.smoothedBrg) * smoothAlpha);
      }
      const err = signedAngleDiff(mem.smoothedBrg, currentHeading);
      const maxR = (allowEmergencyMax || largeTurn) ? profile.emergencyMaxRudder : profile.maxRudder;
      if (Math.abs(err) < 2.2 && Math.abs(headingRateStep) < 1.5) return 0;
      const raw = err * profile.rudderGain - headingRateStep * profile.rudderKd;
      return clamp(raw, -maxR, maxR);
    }

    // 1. Finished yacht: ease sails gently and hold straight course
    if (player.status === 'FINISHED') {
      mem.smoothedBrg = currentHeading;
      return buildResult(0, 68, 60, false, '🏆 완주 완료 · 세일 풀기', 'main', currentHeading);
    }

    // 2. Active 360° penalty turn: clear nav memory & spin cleanly away from nearby mark
    if (player.isPenalized) {
      mem.smoothedBrg = undefined;
      mem.preferredTack = null;
      mem.preferredGybe = null;
      mem.noGoExitTack = null;
      mem.lastTackTick = -999;
      if (!mem.penaltyTurnSign) {
        let nearestMk = null;
        let nearestDist = Infinity;
        for (const k of ['mark1', 'mark2', 'mark4', 'rc', 'pin']) {
          const mk = marks[k];
          if (!mk) continue;
          const d = getDistanceM(player.lat, player.lon, mk.lat, mk.lon);
          if (d < nearestDist) {
            nearestDist = d;
            nearestMk = mk;
          }
        }
        if (nearestMk && nearestDist < 65) {
          const relMk = ((getBearingDeg(player.lat, player.lon, nearestMk.lat, nearestMk.lon) - currentHeading + 360) % 360);
          mem.penaltyTurnSign = relMk >= 180 ? 1 : -1;
        } else {
          mem.penaltyTurnSign = -1;
        }
      }
      return buildResult(
        mem.penaltyTurnSign * 32,
        optNow.mainSheetAngle,
        optNow.jibSheetAngle,
        false,
        '🔄 360° 페널티 회전 해소',
        'rudder',
        currentHeading + mem.penaltyTurnSign * 60,
        true
      );
    }
    mem.penaltyTurnSign = null;

    const startMid = (rc && pin) ? { lat: (rc.lat + pin.lat) / 2, lon: (rc.lon + pin.lon) / 2 } : { lat: player.lat, lon: player.lon };
    const slotFrac = tierKey === 'ELITE' ? 0.24 : (tierKey === 'UPPER_MID' ? 0.44 : 0.16);
    const tierPreStartDist = tierKey === 'ELITE' ? 36 : (tierKey === 'UPPER_MID' ? 62 : 82);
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
        // Gently ease sails and slide downwind-back without colliding
        preTarget = projectMeters(startSlot, twd + 180, tierPreStartDist + 14);
        cruiseMain = 84;
        cruiseJib = 78;
        preHint = '⏱️ 스타트 대기 · 세일 풀어 속도 조절';
      } else if (countdownSec <= profile.preStartPushSec && gameStatus === 'COUNTDOWN_30S') {
        // Accelerate cleanly on Starboard Close-Hauled (twd - 46°) so boat crosses start line at full ~8kts speed without entering No-Go!
        preTarget = projectMeters(player, normDeg(twd - profile.beatAngleDeg), 90);
        const pushTrim = computeOptimalTrim(profile.beatAngleDeg);
        cruiseMain = clamp(pushTrim.mainSheetAngle + profile.trimBiasMain * 0.4, 10, 82);
        cruiseJib = clamp(pushTrim.jibSheetAngle + profile.trimBiasJib * 0.4, 10, 78);
        preHint = '🚀 스타트 가속 · 라인 돌파!';
      } else {
        // Calm parallel Starboard reach holding behind start line
        preTarget = projectMeters(player, normDeg(twd - 58), 75);
        cruiseMain = gameStatus === 'WAITING' ? 84 : 78;
        cruiseJib = gameStatus === 'WAITING' ? 78 : 72;
      }

      let preBrg = keepOutOfNoGo(getBearingDeg(player.lat, player.lon, preTarget.lat, preTarget.lon), twd, 46);
      let preYielding = false;
      // Apply gentle boat separation during pre-start so lanes stay cleanly separated
      const fleetPre = Array.isArray(ctx.players) ? ctx.players : [];
      for (const other of fleetPre) {
        if (!other || other.id === player.id) continue;
        const yieldPre = evaluateGentlemanGiveWay(player, other, twd, marks, curLeg, preBrg, gameStatus);
        if (yieldPre && yieldPre.shouldYield) {
          preBrg = normDeg(preBrg + signedAngleDiff(yieldPre.evadeHeading, preBrg) * yieldPre.blend);
          if (yieldPre.slowDown) {
            cruiseMain = 82;
            cruiseJib = 76;
          }
          preHint = yieldPre.hint;
          preYielding = true;
          break;
        }
      }

      // Guard RC & Pin buoys during pre-start maneuvers so staggered lanes never graze Pin/RC
      for (const pfk of ['rc', 'pin']) {
        const pfMk = marks[pfk];
        if (!pfMk) continue;
        const dm = getDistanceM(player.lat, player.lon, pfMk.lat, pfMk.lon);
        if (dm < 42) {
          const awayPf = getBearingDeg(pfMk.lat, pfMk.lon, player.lat, player.lon);
          const safePf = keepOutOfNoGo(normDeg(awayPf - 50), twd, 46, normDeg(preBrg + 180));
          preBrg = normDeg(preBrg + signedAngleDiff(safePf, preBrg) * clamp((44 - dm) / 14, 0.55, 0.96));
          preYielding = true;
        }
      }

      const rudder = computePdRudder(preBrg, preYielding);
      return buildResult(rudder, cruiseMain, cruiseJib, false, preHint, Math.abs(rudder) >= 5 ? 'rudder' : 'main', preBrg, preYielding);
    }

    // 5. Active L1 Racing Waypoint Selection
    let targetPt = null;
    let actionHint = '⛵ 최적 코스 항해';
    let allowNoGoBeating = true;
    let nextWaypointAfterTarget = null;
    let isEmergencySteering = false;
    let isBusEvading = false;
    let isShoreEvading = false;
    let easeSailsForYield = false;
    let gateDetourWp = null;
    const pinRelWind = pin ? signedAngleDiff(getBearingDeg(player.lat, player.lon, pin.lat, pin.lon), twd) : -90;

    const targetKey = seq[curLeg];
    const nextKey = seq[curLeg + 1] || null;

    if (nextKey === 'FINISH') {
      nextWaypointAfterTarget = projectMeters(startMid, twd + 180, 40);
    } else if (nextKey && marks[nextKey]) {
      nextWaypointAfterTarget = marks[nextKey];
    }

    if (targetKey === 'START') {
      targetPt = (rc && pin && pinRelWind > 8)
        ? projectMeters(startMid, twd, 45)
        : projectMeters(player, normDeg(twd - profile.beatAngleDeg), 90);
      actionHint = '🏁 스타트 라인 돌파';
    } else if (targetKey === 'FINISH') {
      targetPt = projectMeters(startMid, twd + 180, 45);
      actionHint = '🏁 피니시 라인 질주!';
    } else if (targetKey && marks[targetKey]) {
      const tm = marks[targetKey];
      const distM = getDistanceM(player.lat, player.lon, tm.lat, tm.lon);

      // Gate Avoidance during ALL Gate-restricted intermediate Legs (Leg 2..6: only Start & Finish may cross RC-Pin)
      const isGateLeg = (curLeg >= 2 && curLeg <= 6) && (player.hasPassedStart || curLeg >= 2) && rc && pin;
      if (isGateLeg) {
        const side = checkSideOfStartLine(player.lat, player.lon, rc, pin, m1);
        const crossesLineDirectly = segmentsIntersect(player, tm, rc, pin);
        const cosLine = Math.cos(((rc.lat + pin.lat) * 0.5) * Math.PI / 180);
        const gx = (pin.lon - rc.lon) * 111000 * cosLine;
        const gy = (pin.lat - rc.lat) * 111000;
        const gLen2 = gx * gx + gy * gy || 1;
        const uGate = ((player.lon - rc.lon) * 111000 * cosLine * gx + (player.lat - rc.lat) * 111000 * gy) / gLen2;
        const distToGateSeg = pointToSegmentDistM(player, rc, pin);
        const grazesDownwind = (uGate >= -0.15 && uGate <= 1.15) && (distToGateSeg < 125);
        const grazesUpwind = (uGate >= -0.05 && uGate <= 1.05) && (distToGateSeg < 90);
        if (
          player.isGatePenalized ||
          crossesLineDirectly ||
          (curLeg === 4 && side === 'COURSE_SIDE' && grazesDownwind) ||
          (curLeg === 5 && side === 'PRE_START_SIDE' && grazesUpwind) ||
          ((curLeg === 3 || curLeg === 6) && grazesUpwind)
        ) {
          gateDetourWp = pickOutsideGateWaypoint(player, tm, rc, pin, marks);
        }
      }

      if (gateDetourWp) {
        targetPt = gateDetourWp;
        actionHint = player.isGatePenalized ? '⚠️ 게이트 외곽 회항 해소' : '🚧 스타트 게이트 외곽 우회';
      } else {
        // Strict Counter-Clockwise Port-Side Mark Rounding (keeps mark on left until clean exit sector)
        const R = profile.roundingMarginM;
        const brgFromMark = getBearingDeg(tm.lat, tm.lon, player.lat, player.lon);

        if (targetKey === 'mark1' && distM <= R + 16 && signedAngleDiff(brgFromMark, normDeg(twd + 45)) > 35) {
          targetPt = projectMeters(tm, normDeg(twd + 60), R + 10);
          actionHint = '⬆️ Mark 1 풍상 어프로치';
        } else if (distM > R + 16) {
          const alphaDeg = Math.acos(clamp(R / distM, -1, 1)) * 180 / Math.PI;
          const tangentBrg = normDeg(brgFromMark - alphaDeg);
          targetPt = projectMeters(tm, tangentBrg, R);
          actionHint = targetKey === 'mark1' ? '⬆️ Mark 1 풍상 접근' : (targetKey === 'mark2' ? '⚡ Mark 2 리치 접근' : '⬇️ Mark 4 풍하 접근');
        } else {
          const exitAxisBrg = nextWaypointAfterTarget
            ? getBearingDeg(tm.lat, tm.lon, nextWaypointAfterTarget.lat, nextWaypointAfterTarget.lon)
            : normDeg(brgFromMark - 90);
          const boatRelToExit = signedAngleDiff(brgFromMark, exitAxisBrg);
          const clearSegmentDist = nextWaypointAfterTarget ? pointToSegmentDistM(tm, player, nextWaypointAfterTarget) : 999;
          const exitBrg = getBearingDeg(player.lat, player.lon, (nextWaypointAfterTarget || tm).lat, (nextWaypointAfterTarget || tm).lon);
          const headingAligned = absAngleDiff(currentHeading, exitBrg) < 68;

          if (
            nextWaypointAfterTarget &&
            distM <= 68 &&
            boatRelToExit >= 18 &&
            boatRelToExit <= 122 &&
            clearSegmentDist >= 36 &&
            headingAligned
          ) {
            targetPt = nextWaypointAfterTarget;
            actionHint = '↪️ 좌현 마크 회항 완료!';
          } else {
            const leadBrg = normDeg(brgFromMark - 48);
            targetPt = projectMeters(tm, leadBrg, R);
            actionHint = '🔄 마크 좌현 회전';
          }
        }
      }
    } else {
      targetPt = projectMeters(startMid, twd, 80);
    }

    // 6. Compute desired heading & apply persistent upwind No-Go beating
    let desiredBrg = getBearingDeg(player.lat, player.lon, targetPt.lat, targetPt.lon);
    const desiredTwa = absAngleDiff(twd, desiredBrg);
    const distToGoalMark = (targetKey && marks[targetKey]) ? getDistanceM(player.lat, player.lon, marks[targetKey].lat, marks[targetKey].lon) : 999;

    if (allowNoGoBeating && desiredTwa < profile.beatAngleDeg) {
      const portCloseHauled = normDeg(twd + profile.beatAngleDeg);
      const stbdCloseHauled = normDeg(twd - profile.beatAngleDeg);
      const diffPort = absAngleDiff(portCloseHauled, desiredBrg);
      const diffStbd = absAngleDiff(stbdCloseHauled, desiredBrg);
      const distStartLineM = (rc && pin) ? pointToSegmentDistM(player, rc, pin) : 999;
      const prevTackChoice = mem.preferredTack;

      const ticksSinceTack = mem.tickCount - (mem.lastTackTick || -999);
      let portShoreBlocked = false;
      let stbdShoreBlocked = false;
      if (HanRiverShore && typeof HanRiverShore.getDistanceToLandObstacleM === 'function') {
        const landPort = HanRiverShore.getDistanceToLandObstacleM(projectMeters(player, portCloseHauled, 95).lat, projectMeters(player, portCloseHauled, 95).lon, marks);
        const landStbd = HanRiverShore.getDistanceToLandObstacleM(projectMeters(player, stbdCloseHauled, 95).lat, projectMeters(player, stbdCloseHauled, 95).lon, marks);
        portShoreBlocked = !!(landPort && landPort.distM < 55);
        stbdShoreBlocked = !!(landStbd && landStbd.distM < 55);
      }

      let chosenTack = mem.preferredTack;
      if (curLeg === 1 && !stbdShoreBlocked && pinRelWind <= 8) {
        // Approach start line on Starboard tack cleanly inside Pin
        chosenTack = 'STARBOARD';
        if (prevTackChoice !== 'STARBOARD') {
          mem.preferredTack = 'STARBOARD';
          mem.lastTackTick = mem.tickCount;
        }
      } else if (curLeg === 1 && pinRelWind > 8) {
        // Boat drifted west of Pin: tack onto Port to cross inside [rc, pin]
        chosenTack = !portShoreBlocked ? 'PORT' : 'STARBOARD';
        if (prevTackChoice !== chosenTack) {
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        }
      } else if (curLeg === 2 && distStartLineM < (profile.useIdealLayline ? 90 : 140) && prevTackChoice !== 'PORT') {
        // Exit start line cleanly on Starboard tack without crash-tacking Port starters
        chosenTack = stbdShoreBlocked ? 'PORT' : 'STARBOARD';
        if (prevTackChoice !== chosenTack) {
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        }
      } else if (profile.useIdealLayline && targetKey === 'mark1' && marks.mark1 && distToGoalMark > profile.roundingMarginM + 18) {
        // Textbook Ideal Layline Geometry for 리모콘호 (with minTackTicks anti-oscillation guard)
        const m1Entry = projectMeters(marks.mark1, normDeg(twd + 72), profile.roundingMarginM + 12);
        const brgToEntry = getBearingDeg(player.lat, player.lon, m1Entry.lat, m1Entry.lon);
        const relToWind = signedAngleDiff(brgToEntry, twd);
        const layDeg = profile.beatAngleDeg - (profile.laylineTackLeadDeg || 3.5);

        if (!chosenTack) {
          chosenTack = (relToWind <= 0 && !stbdShoreBlocked)
            ? 'STARBOARD'
            : ((!portShoreBlocked) ? 'PORT' : 'STARBOARD');
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        } else if (ticksSinceTack >= profile.minTackTicks) {
          if (relToWind <= -layDeg && chosenTack !== 'STARBOARD' && !stbdShoreBlocked) {
            chosenTack = 'STARBOARD';
            mem.preferredTack = 'STARBOARD';
            mem.lastTackTick = mem.tickCount;
          } else if (relToWind >= layDeg && chosenTack !== 'PORT' && !portShoreBlocked) {
            chosenTack = 'PORT';
            mem.preferredTack = 'PORT';
            mem.lastTackTick = mem.tickCount;
          }
        }
      } else if (!chosenTack) {
        chosenTack = diffStbd <= diffPort ? 'STARBOARD' : 'PORT';
        mem.preferredTack = chosenTack;
        mem.lastTackTick = mem.tickCount;
      } else if (ticksSinceTack >= profile.minTackTicks) {
        if (chosenTack === 'STARBOARD' && diffPort + profile.tackHysteresisDeg < diffStbd && !portShoreBlocked) {
          chosenTack = 'PORT';
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        } else if (chosenTack === 'PORT' && diffStbd + profile.tackHysteresisDeg < diffPort && !stbdShoreBlocked) {
          chosenTack = 'STARBOARD';
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        }
      }

      // Shore safety override (respecting cooldown unless < 35m urgent)
      if ((chosenTack === 'PORT' && portShoreBlocked) || (chosenTack === 'STARBOARD' && stbdShoreBlocked)) {
        const altTack = chosenTack === 'STARBOARD' ? 'PORT' : 'STARBOARD';
        const altBlocked = (altTack === 'PORT') ? portShoreBlocked : stbdShoreBlocked;
        if (!altBlocked) {
          chosenTack = altTack;
          mem.preferredTack = chosenTack;
          mem.lastTackTick = mem.tickCount;
        }
      }

      desiredBrg = chosenTack === 'STARBOARD' ? stbdCloseHauled : portCloseHauled;
      if (profile.useIdealLayline && targetKey === 'mark1') {
        const isFreshTack = prevTackChoice && prevTackChoice !== chosenTack;
        actionHint = chosenTack === 'STARBOARD'
          ? (isFreshTack ? '🎯 스타보드 레이라인 도달 · 태킹!' : '🎯 스타보드 레이라인 · M1 어프로치')
          : (isFreshTack ? '🎯 포트 레이라인 도달 · 태킹!' : '🎯 포트 레이라인 · M1 어프로치');
      } else {
        actionHint = chosenTack === 'STARBOARD' ? '⛵ 스타보드 택 풍상 순항' : '⛵ 포트 택 풍상 순항';
      }
    } else if (!gateDetourWp && profile.useIdealLayline && targetKey === 'mark4' && distToGoalMark > 110 && desiredTwa > 168) {
      // Ideal Downwind VMG Broad-Reach (148° w/ Gennaker outperforms dead run >168°)
      mem.preferredTack = null;
      const gybeAngle = 148;
      const portGybe = normDeg(twd + gybeAngle);
      const stbdGybe = normDeg(twd - gybeAngle);
      if (!mem.preferredGybe) {
        mem.preferredGybe = absAngleDiff(portGybe, desiredBrg) <= absAngleDiff(stbdGybe, desiredBrg) ? 'PORT' : 'STARBOARD';
      } else {
        const brgToTargetRelDownwind = absAngleDiff(desiredBrg, normDeg(twd + 180));
        if (brgToTargetRelDownwind >= 32) {
          mem.preferredGybe = absAngleDiff(portGybe, desiredBrg) <= absAngleDiff(stbdGybe, desiredBrg) ? 'PORT' : 'STARBOARD';
        }
      }
      desiredBrg = mem.preferredGybe === 'PORT' ? portGybe : stbdGybe;
      actionHint = '🪁 최적 브로드리치 (145°) · 제네이커 VMG';
    } else if (desiredTwa >= profile.beatAngleDeg + 10) {
      mem.preferredTack = null;
      mem.preferredGybe = null;
    }

    // 6.5 Pre-Give-Way Closed-Gate Crossing Guard (non-upwind reach/downwind Legs 3, 4, 6; upwind Leg 5 handled by Step 5 gateDetourWp)
    if ((curLeg === 3 || curLeg === 4 || curLeg === 6) && rc && pin) {
      const gateLookAhead = projectMeters(player, desiredBrg, 115);
      if (segmentsIntersect(player, gateLookAhead, rc, pin)) {
        const safeGateWp = pickOutsideGateWaypoint(player, (targetKey && marks[targetKey]) ? marks[targetKey] : startMid, rc, pin, marks);
        desiredBrg = keepOutOfNoGo(getBearingDeg(player.lat, player.lon, safeGateWp.lat, safeGateWp.lon), twd, 46);
        actionHint = '🚧 게이트 통과 금지 · 외곽 우회';
        isEmergencySteering = true;
      }
    }

    // 7. World Sailing Gentlemanly Give-Way (RRS 18 / 10 / 11 / 12 / 14) Predictive Yield
    const fleet = Array.isArray(ctx.players) ? ctx.players : [];
    let highestPriorityYield = null;
    for (const other of fleet) {
      if (!other || other.id === player.id || other.status === 'FINISHED') continue;
      const y = evaluateGentlemanGiveWay(player, other, twd, marks, curLeg, desiredBrg, gameStatus);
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

    // 8. Early Predictive Hangang Bus Fairway Evasion (5.0s CPA + 260m guard, strict perpendicular exit)
    const buses = Array.isArray(ctx.hangangBuses) ? ctx.hangangBuses : [];
    const speedScale = 0.514444 * 3.0;
    const hMe = ((player.heading || 0) * Math.PI) / 180;
    const vMeX = (player.speedKnots || 4) * speedScale * Math.sin(hMe);
    const vMeY = (player.speedKnots || 4) * speedScale * Math.cos(hMe);
    for (const bus of buses) {
      if (!bus || bus.active === false) continue;
      const relB = toRelMeters(player, bus);
      const distBus = Math.hypot(relB.x, relB.y);
      if (distBus < 260) {
        const hBus = ((bus.heading || 0) * Math.PI) / 180;
        const vBusX = (bus.speedKnots || 17.6) * speedScale * Math.sin(hBus);
        const vBusY = (bus.speedKnots || 17.6) * speedScale * Math.cos(hBus);
        const dvX = vBusX - vMeX;
        const dvY = vBusY - vMeY;
        const dvSq = dvX * dvX + dvY * dvY;
        const tCpaB = dvSq > 0.25 ? clamp(-(relB.x * dvX + relB.y * dvY) / dvSq, 0, 5.0) : 0;
        const busCpaDist = Math.hypot(relB.x + dvX * tCpaB, relB.y + dvY * tCpaB);

        if (busCpaDist < 130 || distBus < 160) {
          const brgAway = getBearingDeg(bus.lat, bus.lon, player.lat, player.lon);
          const brgToBus = getBearingDeg(player.lat, player.lon, bus.lat, bus.lon);
          const perp1 = keepOutOfNoGo(normDeg((bus.heading || 0) + 95), twd, 46, brgToBus);
          const perp2 = keepOutOfNoGo(normDeg((bus.heading || 0) - 95), twd, 46, brgToBus);
          const evadeBusBrg = absAngleDiff(perp1, brgAway) <= absAngleDiff(perp2, brgAway) ? perp1 : perp2;
          const blend = clamp((220 - Math.min(distBus, busCpaDist)) / 70, 0.58, 0.98);
          const delta = signedAngleDiff(evadeBusBrg, desiredBrg);
          desiredBrg = keepOutOfNoGo(normDeg(desiredBrg + delta * blend), twd, 46, brgToBus);
          actionHint = '⛴️ 한강버스 항로 사전 회피!';
          isBusEvading = true;
          mem.noGoExitTack = null;
          if (distBus < 175 || busCpaDist < 115) isEmergencySteering = true;
          break;
        }
      }
    }

    // 9. Strong Visual Buoy Clearance Buffer (41m > 27.5m hull-buoy contact radius, strictly < 45m rounding radius)
    const avoidKeys = (curLeg === 1)
      ? ['rc', 'pin', 'mark1']
      : (curLeg >= 7 ? ['mark1', 'mark2', 'mark4'] : ['mark1', 'mark2', 'mark4', 'rc', 'pin']);
    if (curLeg >= 1 && curLeg <= 7) {
      for (const k of avoidKeys) {
        const mk = marks[k];
        if (!mk) continue;
        const dm = getDistanceM(player.lat, player.lon, mk.lat, mk.lon);
        if (dm < 41) {
          const away = getBearingDeg(mk.lat, mk.lon, player.lat, player.lon);
          const safeTangent = dm < 34
            ? keepOutOfNoGo(away, twd, 44, normDeg(away + 180))
            : keepOutOfNoGo(normDeg(away - 52), twd, 44, normDeg(desiredBrg + 180));
          const blend = clamp((43 - dm) / 13, 0.58, 0.98);
          desiredBrg = normDeg(desiredBrg + signedAngleDiff(safeTangent, desiredBrg) * blend);
          isEmergencySteering = true;
        }
      }
      if (curLeg >= 7 && rc && pin) {
        const finishCtr = projectMeters(startMid, twd + 180, 45);
        for (const fk of ['rc', 'pin']) {
          const fmk = marks[fk];
          if (!fmk) continue;
          const dm = getDistanceM(player.lat, player.lon, fmk.lat, fmk.lon);
          if (dm < 36) {
            const toCenterBrg = getBearingDeg(player.lat, player.lon, finishCtr.lat, finishCtr.lon);
            const blend = clamp((38 - dm) / 14, 0.55, 0.95);
            desiredBrg = normDeg(desiredBrg + signedAngleDiff(toCenterBrg, desiredBrg) * blend);
            isEmergencySteering = true;
          }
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
        if (land.distM < 60) {
          isShoreEvading = true;
          isEmergencySteering = true;
          mem.noGoExitTack = null;
        }
      }
    }

    // Gentle escape if genuinely stalled inside No-Go Zone (never override active Bus/Shore evasion)
    const deepInNoGo = (currentTwa < 37 && (player.speedKnots || 0) < 3.5) || (currentTwa < 26 && (player.speedKnots || 0) < 4.8) || (currentTwa < 42.0 && (player.speedKnots || 0) < 2.5);
    if (!isBusEvading && !isShoreEvading && (deepInNoGo || (mem.noGoExitTack && (currentTwa < 47 || (player.speedKnots || 0) < 3.8)))) {
      if (!mem.noGoExitTack) {
        if ((player.speedKnots || 0) < 3.0) {
          mem.noGoExitTack = signedAngleDiff(currentHeading, twd) <= 0 ? 'STARBOARD' : 'PORT';
        } else {
          mem.noGoExitTack = signedAngleDiff(desiredBrg, twd) <= 0 ? 'STARBOARD' : 'PORT';
        }
      }
      const exitBrg = mem.noGoExitTack === 'STARBOARD' ? normDeg(twd - 54) : normDeg(twd + 54);
      desiredBrg = exitBrg;
      mem.preferredTack = mem.noGoExitTack;
      mem.lastTackTick = mem.tickCount;
      mem.smoothedBrg = exitBrg;
      actionHint = '💨 노고존 탈출 베어어웨이';
      isEmergencySteering = true;
    } else if (currentTwa >= 47 && (player.speedKnots || 0) >= 3.8) {
      mem.noGoExitTack = null;
    }

    // Course-Side Departure Lock right after valid start (never dip back across RC-Pin into Leg 2 Gate)
    if (!isBusEvading && !isShoreEvading && curLeg === 2 && rc && pin) {
      const dLineNow = pointToSegmentDistM(player, rc, pin);
      if (dLineNow < 55 && absAngleDiff(desiredBrg, twd) > 72) {
        desiredBrg = normDeg(twd - 52);
        isEmergencySteering = true;
      }
    }

    // 10. Smooth PD-Damped Rudder Command
    const rudderAngle = computePdRudder(desiredBrg, isEmergencySteering);

    // 11. Gennaker Hoist / Drop Decision (strictly ONLY after clearing Mark 2 into Leg 4/7; drop 125m before Mark 4)
    const prevGen = !!player.isGennakerHoisted;
    const isDownwindAfterMark2 = (curLeg === 4 || curLeg === 7);
    const clearedMark2 = !m2 || getDistanceM(player.lat, player.lon, m2.lat, m2.lon) >= 55;
    const approachingMark4 = (curLeg === 4 && m4 && getDistanceM(player.lat, player.lon, m4.lat, m4.lon) < 125);
    let isGennakerHoisted = prevGen;
    if (gameStatus !== 'RACING' || !isDownwindAfterMark2 || !clearedMark2 || approachingMark4 || easeSailsForYield) {
      isGennakerHoisted = false;
    } else if (!prevGen && currentTwa >= profile.gennakerHoistTwa && desiredTwa >= profile.gennakerHoistTwa - 8) {
      isGennakerHoisted = true;
    } else if (prevGen && (currentTwa <= profile.gennakerDropTwa || desiredTwa <= profile.gennakerDropTwa - 4)) {
      isGennakerHoisted = false;
    }

    // 12. Sail Trim (Main & Jib) - 리모콘호 tracks live currentTwa exactly to teach textbook optimal trim
    const targetTwa = absAngleDiff(twd, desiredBrg);
    const blendTwa = profile.useIdealLayline ? currentTwa : (currentTwa * 0.65 + targetTwa * 0.35);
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
      !!(highestPriorityYield || isEmergencySteering)
    );
  }

  return {
    TIER_PROFILES,
    computeOptimalTrim,
    computeDemoAutopilotControls,
    evaluateGentlemanGiveWay
  };
}));
