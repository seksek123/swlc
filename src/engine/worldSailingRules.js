/**
 * worldSailingRules.js
 * Visual Graphic-Based Collision Detection & World Sailing Racing Rules of Sailing (RRS) Adjudicator
 *
 * Calibrated to the rendered Leaflet zoom-16 graphics (~1.894 m/px at 37.56°N):
 * - Player yacht SVG hull (36x54px) -> 2D capsule: bow 24m + stern 16m + half-beam radius 11.5m
 * - Marks / RC vessel visual pins -> circular radius in meters
 */

const { getDistanceMeters } = require('./lineCrossing');

const VISUAL_BOAT_HULL = {
  bowSegM: 24.0,
  sternSegM: 16.0,
  beamRadiusM: 11.5
};

const VISUAL_MARK_RADIUS_M = {
  rc: 11.0,
  pin: 8.5,
  mark1: 8.5,
  mark2: 8.5,
  mark4: 8.5
};

const MARK_ROOM_ZONE_M = 110.0; // 3 visual boat-lengths for RRS Rule 18
const TACKING_GRACE_MS = 2500;  // Window for RRS Rule 13 (while tacking)
const OVERLAP_LONGITUDINAL_M = 45.0;

function toLocalMeters(lat, lon, refLat, refLon) {
  const cosLat = Math.cos((refLat * Math.PI) / 180);
  return {
    x: (lon - refLon) * 111000 * cosLat,
    y: (lat - refLat) * 111000
  };
}

function getBoatCapsule(boat, refLat, refLon) {
  const center = toLocalMeters(boat.lat, boat.lon, refLat, refLon);
  const hdgRad = ((boat.heading || 0) * Math.PI) / 180;
  const fx = Math.sin(hdgRad);
  const fy = Math.cos(hdgRad);
  return {
    ax: center.x - VISUAL_BOAT_HULL.sternSegM * fx,
    ay: center.y - VISUAL_BOAT_HULL.sternSegM * fy,
    bx: center.x + VISUAL_BOAT_HULL.bowSegM * fx,
    by: center.y + VISUAL_BOAT_HULL.bowSegM * fy,
    cx: center.x,
    cy: center.y,
    fx,
    fy,
    radius: VISUAL_BOAT_HULL.beamRadiusM
  };
}

function distPointToSegment2D(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  let t = 0;
  if (abLenSq > 1e-12) {
    t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / abLenSq));
  }
  const closestX = ax + t * abx;
  const closestY = ay + t * aby;
  const dist = Math.hypot(px - closestX, py - closestY);
  return { dist, closestX, closestY };
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function distSegmentToSegment2D(ax1, ay1, bx1, by1, ax2, ay2, bx2, by2) {
  const d1x = bx1 - ax1;
  const d1y = by1 - ay1;
  const d2x = bx2 - ax2;
  const d2y = by2 - ay2;
  const rx = ax1 - ax2;
  const ry = ay1 - ay2;

  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s = 0;
  let t = 0;

  if (a <= 1e-12 && e <= 1e-12) {
    return {
      dist: Math.hypot(ax1 - ax2, ay1 - ay2),
      p1x: ax1,
      p1y: ay1,
      p2x: ax2,
      p2y: ay2
    };
  }

  if (a <= 1e-12) {
    s = 0;
    t = clamp01(f / e);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= 1e-12) {
      t = 0;
      s = clamp01(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      if (denom !== 0) {
        s = clamp01((b * f - c * e) / denom);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }

  const p1x = ax1 + d1x * s;
  const p1y = ay1 + d1y * s;
  const p2x = ax2 + d2x * t;
  const p2y = ay2 + d2y * t;
  return {
    dist: Math.hypot(p1x - p2x, p1y - p2y),
    p1x,
    p1y,
    p2x,
    p2y
  };
}

function checkBoatMarkVisualCollision(boat, markKey, mark) {
  if (!boat || !mark) {
    return { collided: false, distM: Infinity, contactThresholdM: 0, penetrationM: 0, pushNx: 0, pushNy: 1 };
  }
  const capsule = getBoatCapsule(boat, mark.lat, mark.lon);
  const seg = distPointToSegment2D(0, 0, capsule.ax, capsule.ay, capsule.bx, capsule.by);
  const markRadius = VISUAL_MARK_RADIUS_M[markKey] || 8.5;
  const contactThresholdM = capsule.radius + markRadius;
  const penetrationM = contactThresholdM - seg.dist;

  let dx = seg.closestX;
  let dy = seg.closestY;
  let len = Math.hypot(dx, dy);
  if (len <= 1e-6) {
    dx = capsule.cx;
    dy = capsule.cy;
    len = Math.hypot(dx, dy);
  }
  const pushNx = len > 1e-6 ? dx / len : 0;
  const pushNy = len > 1e-6 ? dy / len : 1;

  return {
    collided: seg.dist <= contactThresholdM,
    distM: seg.dist,
    contactThresholdM,
    penetrationM: Math.max(0, penetrationM),
    pushNx,
    pushNy
  };
}

function checkBoatBoatVisualCollision(boatA, boatB) {
  if (!boatA || !boatB) {
    return { collided: false, distM: Infinity, contactThresholdM: 0, penetrationM: 0, normalAx: 1, normalAy: 0 };
  }
  const refLat = (boatA.lat + boatB.lat) * 0.5;
  const refLon = (boatA.lon + boatB.lon) * 0.5;
  const capA = getBoatCapsule(boatA, refLat, refLon);
  const capB = getBoatCapsule(boatB, refLat, refLon);
  const seg = distSegmentToSegment2D(capA.ax, capA.ay, capA.bx, capA.by, capB.ax, capB.ay, capB.bx, capB.by);
  const contactThresholdM = capA.radius + capB.radius;
  const penetrationM = contactThresholdM - seg.dist;

  let dx = seg.p1x - seg.p2x;
  let dy = seg.p1y - seg.p2y;
  let len = Math.hypot(dx, dy);
  if (len <= 1e-6) {
    dx = capA.cx - capB.cx;
    dy = capA.cy - capB.cy;
    len = Math.hypot(dx, dy);
  }
  const normalAx = len > 1e-6 ? dx / len : 1;
  const normalAy = len > 1e-6 ? dy / len : 0;

  return {
    collided: seg.dist <= contactThresholdM,
    distM: seg.dist,
    contactThresholdM,
    penetrationM: Math.max(0, penetrationM),
    normalAx,
    normalAy
  };
}

function getTackFromHeading(headingDeg, twdDeg) {
  const relWind = (((twdDeg - (headingDeg || 0)) + 540) % 360) - 180;
  return relWind >= 0 ? 'STARBOARD' : 'PORT';
}

function getActiveMarkKey(boat, courseLegs) {
  if (!Array.isArray(courseLegs) || !boat) return null;
  const legDef = courseLegs.find(l => l.leg === boat.leg);
  return legDef && legDef.markKey ? legDef.markKey : null;
}

function buildVerdict(penalizedBoat, rightOfWayBoat, ruleCode, ruleTitle, reason, detail) {
  return {
    penalizedBoat,
    rightOfWayBoat,
    ruleCode,
    ruleTitle,
    penaltyTurns: 1,
    penaltyTargetDeg: 360,
    reason,
    detail
  };
}

/**
 * Adjudicate a visual boat-to-boat collision under World Sailing RRS Part 2.
 */
function adjudicateBoatCollision(boatA, boatB, options = {}) {
  const twdDeg = options.twdDeg !== undefined ? options.twdDeg : 317.0;
  const marks = options.marks || {};
  const now = options.now !== undefined ? options.now : Date.now();
  const courseLegs = options.courseLegs || [];

  const refLat = (boatA.lat + boatB.lat) * 0.5;
  const refLon = (boatA.lon + boatB.lon) * 0.5;
  const capA = getBoatCapsule(boatA, refLat, refLon);
  const capB = getBoatCapsule(boatB, refLat, refLon);

  let avgFx = capA.fx + capB.fx;
  let avgFy = capA.fy + capB.fy;
  const avgLen = Math.hypot(avgFx, avgFy);
  if (avgLen > 1e-6) {
    avgFx /= avgLen;
    avgFy /= avgLen;
  } else {
    avgFx = capA.fx;
    avgFy = capA.fy;
  }

  const diffX = capB.cx - capA.cx;
  const diffY = capB.cy - capA.cy;
  const longDiff = diffX * avgFx + diffY * avgFy; // >0 => B is ahead of A along avgF
  const isOverlapped = Math.abs(longDiff) <= OVERLAP_LONGITUDINAL_M;

  // 1. RRS Rule 18: Mark-Room inside 3 boat-lengths (110m zone)
  const legMarkA = getActiveMarkKey(boatA, courseLegs);
  const legMarkB = getActiveMarkKey(boatB, courseLegs);
  const candidateKeys = [];
  for (const k of [legMarkA, legMarkB, 'mark1', 'mark2', 'mark4']) {
    if (k && marks[k] && !candidateKeys.includes(k)) candidateKeys.push(k);
  }

  for (const mk of candidateKeys) {
    const mark = marks[mk];
    const distA = getDistanceMeters(boatA.lat, boatA.lon, mark.lat, mark.lon);
    const distB = getDistanceMeters(boatB.lat, boatB.lon, mark.lat, mark.lon);
    const relevantLegMatch = (!legMarkA && !legMarkB) || legMarkA === mk || legMarkB === mk;
    if (relevantLegMatch && (distA <= MARK_ROOM_ZONE_M || distB <= MARK_ROOM_ZONE_M) && isOverlapped && Math.abs(distA - distB) >= 2.0) {
      const aIsOutside = distA > distB;
      const penalized = aIsOutside ? boatA : boatB;
      const row = aIsOutside ? boatB : boatA;
      const markLabel = mark.title || mk.toUpperCase();
      return buildVerdict(
        penalized,
        row,
        'RRS-18',
        'RRS 제18조 마크-룸(Mark-Room) 위반',
        `RRS 제18조 마크-룸 위반: ${penalized.name}(바깥쪽) ↔ ${row.name}(안쪽) [360° 1회전]`,
        `${markLabel} 반경 ${MARK_ROOM_ZONE_M}m 존 내 겹침 상황에서 바깥쪽 선박(${penalized.name}, 거리 ${Math.round(aIsOutside ? distA : distB)}m)이 안쪽 선박(${row.name}, 거리 ${Math.round(aIsOutside ? distB : distA)}m)에 마크-룸을 주지 않아 360° 페널티가 부과되었습니다.`
      );
    }
  }

  // 2. RRS Rule 13: While Tacking
  const aTacking = !!(boatA.lastTackChangeTime > 0 && (now - boatA.lastTackChangeTime) <= TACKING_GRACE_MS);
  const bTacking = !!(boatB.lastTackChangeTime > 0 && (now - boatB.lastTackChangeTime) <= TACKING_GRACE_MS);
  if (aTacking !== bTacking) {
    const penalized = aTacking ? boatA : boatB;
    const row = aTacking ? boatB : boatA;
    return buildVerdict(
      penalized,
      row,
      'RRS-13',
      'RRS 제13조 태킹 중 피항 의무 위반',
      `RRS 제13조 태킹 중 충돌: ${penalized.name}(태킹) ↔ ${row.name} [360° 1회전]`,
      `태킹 직후 클로즈홀드 코스를 완성하기 전 단계에서 ${penalized.name}이(가) 주변 선박(${row.name})에 대한 피항 의무를 위반하여 360° 페널티가 부과되었습니다.`
    );
  }

  // 3. RRS Rule 10: Opposite Tacks (Port gives way to Starboard)
  const tackA = getTackFromHeading(boatA.heading, twdDeg);
  const tackB = getTackFromHeading(boatB.heading, twdDeg);
  if (tackA !== tackB) {
    const penalized = tackA === 'PORT' ? boatA : boatB;
    const row = tackA === 'PORT' ? boatB : boatA;
    return buildVerdict(
      penalized,
      row,
      'RRS-10',
      'RRS 제10조 포트-스타보드 피항 의무 위반',
      `RRS 제10조 포트-스타보드 위반: ${penalized.name}(포트) ↔ ${row.name}(스타보드) [360° 1회전]`,
      `반대 택 교차 상황에서 포트 택(${penalized.name})이 스타보드 택(${row.name})을 피항하지 않아 360° 페널티가 부과되었습니다.`
    );
  }

  // 4. RRS Rule 11: Same Tack, Overlapped (Windward gives way to Leeward)
  if (isOverlapped) {
    const twRad = (twdDeg * Math.PI) / 180;
    const windFromX = Math.sin(twRad);
    const windFromY = Math.cos(twRad);
    const windProjDiff = diffX * windFromX + diffY * windFromY; // >0 => B is further windward
    const aIsWindward = windProjDiff < 0;
    const penalized = aIsWindward ? boatA : boatB;
    const row = aIsWindward ? boatB : boatA;
    return buildVerdict(
      penalized,
      row,
      'RRS-11',
      'RRS 제11조 풍상-풍하 피항 의무 위반',
      `RRS 제11조 풍상-풍하 위반: ${penalized.name}(풍상) ↔ ${row.name}(풍하) [360° 1회전]`,
      `동일(${tackA}) 택 겹침 상황에서 풍상정(${penalized.name})이 풍하정(${row.name})을 피항하지 않아 360° 페널티가 부과되었습니다.`
    );
  }

  // 5. RRS Rule 12: Same Tack, Not Overlapped (Clear Astern gives way to Clear Ahead)
  const aIsAstern = longDiff >= 0;
  const penalized = aIsAstern ? boatA : boatB;
  const row = aIsAstern ? boatB : boatA;
  return buildVerdict(
    penalized,
    row,
    'RRS-12',
    'RRS 제12조 전방-후방(Clear Astern) 피항 의무 위반',
    `RRS 제12조 후방 피항 위반: ${penalized.name}(후방) ↔ ${row.name}(전방) [360° 1회전]`,
    `동일 택 비겹침 상황에서 뒤따르던 선박(${penalized.name})이 앞선 선박(${row.name})과의 안전 거리를 유지하지 못해 360° 페널티가 부과되었습니다.`
  );
}

module.exports = {
  VISUAL_BOAT_HULL,
  VISUAL_MARK_RADIUS_M,
  MARK_ROOM_ZONE_M,
  TACKING_GRACE_MS,
  toLocalMeters,
  getBoatCapsule,
  distPointToSegment2D,
  distSegmentToSegment2D,
  checkBoatMarkVisualCollision,
  checkBoatBoatVisualCollision,
  getTackFromHeading,
  adjudicateBoatCollision
};
