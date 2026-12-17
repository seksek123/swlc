/**
 * worldSailingRules.js
 * Visual Graphic-Based Collision Detection & World Sailing Racing Rules of Sailing (RRS) Adjudicator
 *
 * Uses a 7-vertex tapered yacht hull polygon matching the rendered SVG graphic
 * so bow/stern overhangs and buoy base pins collide strictly on actual visual contact
 * without false touches during start maneuvers or mark roundings.
 */

const { getDistanceMeters } = require('./lineCrossing');

const VISUAL_BOAT_HULL = {
  bowM: 22.0,
  sternM: 16.0,
  beamRadiusM: 9.5
};

// Tapered convex yacht hull outline in local meters: [localRight, localForward]
const VISUAL_BOAT_POLYGON_LOCAL = [
  [0.0, 22.0],    // Pointed bow tip
  [7.5, 12.0],    // Starboard fore-shoulder
  [9.5, -2.0],    // Starboard max beam
  [7.5, -16.0],   // Starboard transom corner
  [-7.5, -16.0],  // Port transom corner
  [-9.5, -2.0],   // Port max beam
  [-7.5, 12.0]    // Port fore-shoulder
];

const VISUAL_MARK_RADIUS_M = {
  rc: 5.5,
  pin: 5.0,
  mark1: 5.0,
  mark2: 5.0,
  mark4: 5.0
};

const MARK_ROOM_ZONE_M = 110.0; // 3 visual boat-lengths for RRS Rule 18
const TACKING_GRACE_MS = 2500;  // Window for RRS Rule 13 (while tacking)

function toLocalMeters(lat, lon, refLat, refLon) {
  const cosLat = Math.cos((refLat * Math.PI) / 180);
  return {
    x: (lon - refLon) * 111000 * cosLat,
    y: (lat - refLat) * 111000
  };
}

function getBoatHullPolygon(boat, refLat, refLon) {
  const center = toLocalMeters(boat.lat, boat.lon, refLat, refLon);
  const hdgRad = ((boat.heading || 0) * Math.PI) / 180;
  const fx = Math.sin(hdgRad);
  const fy = Math.cos(hdgRad);
  const rx = Math.cos(hdgRad);
  const ry = -Math.sin(hdgRad);

  const vertices = VISUAL_BOAT_POLYGON_LOCAL.map(([lx, lf]) => ({
    x: center.x + lx * rx + lf * fx,
    y: center.y + lx * ry + lf * fy
  }));

  return { cx: center.x, cy: center.y, fx, fy, vertices };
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

function pointInPolygon2D(px, py, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].x, yi = vertices[i].y;
    const xj = vertices[j].x, yj = vertices[j].y;
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distPointToPolygon2D(px, py, vertices) {
  const inside = pointInPolygon2D(px, py, vertices);
  let minDist = Infinity;
  let closestX = vertices[0].x;
  let closestY = vertices[0].y;

  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const seg = distPointToSegment2D(px, py, a.x, a.y, b.x, b.y);
    if (seg.dist < minDist) {
      minDist = seg.dist;
      closestX = seg.closestX;
      closestY = seg.closestY;
    }
  }
  return { inside, dist: minDist, closestX, closestY };
}

function checkBoatMarkVisualCollision(boat, markKey, mark) {
  if (!boat || !mark) {
    return { collided: false, distM: Infinity, contactThresholdM: 0, penetrationM: 0, pushNx: 0, pushNy: 1 };
  }
  const poly = getBoatHullPolygon(boat, mark.lat, mark.lon);
  const edgeCheck = distPointToPolygon2D(0, 0, poly.vertices);
  const markRadius = VISUAL_MARK_RADIUS_M[markKey] || 5.0;
  const collided = edgeCheck.inside || edgeCheck.dist <= markRadius;
  const signedDistM = edgeCheck.inside ? -edgeCheck.dist : edgeCheck.dist;
  const penetrationM = collided ? Math.max(0, markRadius - signedDistM) : 0;

  // Always push outward from mark center (0,0) towards boat hull center
  let len = Math.hypot(poly.cx, poly.cy);
  let pushNx = len > 1e-6 ? poly.cx / len : 0;
  let pushNy = len > 1e-6 ? poly.cy / len : 1;

  return {
    collided,
    distM: Math.max(0, signedDistM),
    contactThresholdM: markRadius,
    penetrationM: Math.min(18.0, penetrationM),
    pushNx,
    pushNy
  };
}

function checkBoatBoatVisualCollision(boatA, boatB) {
  if (!boatA || !boatB) {
    return { collided: false, distM: Infinity, contactThresholdM: 0.5, penetrationM: 0, normalAx: 1, normalAy: 0 };
  }
  const refLat = (boatA.lat + boatB.lat) * 0.5;
  const refLon = (boatA.lon + boatB.lon) * 0.5;
  const polyA = getBoatHullPolygon(boatA, refLat, refLon);
  const polyB = getBoatHullPolygon(boatB, refLat, refLon);

  // Check vertex containment
  let overlaps = false;
  for (const v of polyA.vertices) {
    if (pointInPolygon2D(v.x, v.y, polyB.vertices)) { overlaps = true; break; }
  }
  if (!overlaps) {
    for (const v of polyB.vertices) {
      if (pointInPolygon2D(v.x, v.y, polyA.vertices)) { overlaps = true; break; }
    }
  }

  // Exact minimum edge-to-edge distance (handles crossing segments with dist === 0 too)
  let minDist = Infinity;
  let bestP1x = polyA.cx, bestP1y = polyA.cy;
  let bestP2x = polyB.cx, bestP2y = polyB.cy;
  const vA = polyA.vertices;
  const vB = polyB.vertices;

  for (let i = 0; i < vA.length; i++) {
    const a1 = vA[i];
    const a2 = vA[(i + 1) % vA.length];
    for (let j = 0; j < vB.length; j++) {
      const b1 = vB[j];
      const b2 = vB[(j + 1) % vB.length];
      const seg = distSegmentToSegment2D(a1.x, a1.y, a2.x, a2.y, b1.x, b1.y, b2.x, b2.y);
      if (seg.dist < minDist) {
        minDist = seg.dist;
        bestP1x = seg.p1x;
        bestP1y = seg.p1y;
        bestP2x = seg.p2x;
        bestP2y = seg.p2y;
      }
      if (minDist <= 1e-6) overlaps = true;
    }
  }

  const contactThresholdM = 0.5;
  const collided = overlaps || minDist <= contactThresholdM;

  let dx = polyA.cx - polyB.cx;
  let dy = polyA.cy - polyB.cy;
  let centerDist = Math.hypot(dx, dy);
  if (!overlaps && Math.hypot(bestP1x - bestP2x, bestP1y - bestP2y) > 1e-6) {
    dx = bestP1x - bestP2x;
    dy = bestP1y - bestP2y;
  }
  let nLen = Math.hypot(dx, dy);
  const normalAx = nLen > 1e-6 ? dx / nLen : 1;
  const normalAy = nLen > 1e-6 ? dy / nLen : 0;

  let penetrationM = 0;
  if (collided) {
    penetrationM = overlaps
      ? Math.max(2.0, Math.min(16.0, 14.0 - Math.min(12.0, centerDist * 0.5)))
      : Math.max(0.5, contactThresholdM - minDist);
  }

  return {
    collided,
    distM: overlaps ? 0 : minDist,
    contactThresholdM,
    penetrationM,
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
  const hA = ((boatA.heading || 0) * Math.PI) / 180;
  const hB = ((boatB.heading || 0) * Math.PI) / 180;
  const fAx = Math.sin(hA), fAy = Math.cos(hA);
  const fBx = Math.sin(hB), fBy = Math.cos(hB);

  let avgFx = fAx + fBx;
  let avgFy = fAy + fBy;
  const avgLen = Math.hypot(avgFx, avgFy);
  if (avgLen > 1e-6) {
    avgFx /= avgLen;
    avgFy /= avgLen;
  } else {
    avgFx = fAx;
    avgFy = fAy;
  }

  const posA = toLocalMeters(boatA.lat, boatA.lon, refLat, refLon);
  const posB = toLocalMeters(boatB.lat, boatB.lon, refLat, refLon);
  const diffX = posB.x - posA.x;
  const diffY = posB.y - posA.y;
  const longDiff = diffX * avgFx + diffY * avgFy; // >0 => B is ahead of A along avgF
  const latDiff = Math.abs(diffX * (-avgFy) + diffY * avgFx);
  const isOverlapped = (Math.abs(longDiff) <= 26.0) || (Math.abs(longDiff) <= 38.0 && latDiff >= 9.0);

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
  VISUAL_BOAT_POLYGON_LOCAL,
  VISUAL_MARK_RADIUS_M,
  MARK_ROOM_ZONE_M,
  TACKING_GRACE_MS,
  toLocalMeters,
  getBoatHullPolygon,
  distPointToSegment2D,
  distSegmentToSegment2D,
  checkBoatMarkVisualCollision,
  checkBoatBoatVisualCollision,
  getTackFromHeading,
  adjudicateBoatCollision
};
