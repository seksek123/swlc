/**
 * lineCrossing.js
 * Geometric algorithms for Virtual Line Intersection, Bearing, Distance & Finish Timing.
 * Compliant with World Sailing Racing Rules of Sailing (RRS).
 */

/**
 * Calculate distance between two GPS coordinates using Haversine formula (meters).
 */
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000; // Earth radius in meters
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Calculate bearing in degrees (0 - 360) from point 1 to point 2.
 */
function getBearing(lat1, lon1, lat2, lon2) {
  const phi1 = lat1 * Math.PI / 180;
  const phi2 = lat2 * Math.PI / 180;
  const deltaLambda = (lon2 - lon1) * Math.PI / 180;

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) -
            Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
  const theta = Math.atan2(y, x);
  return (theta * 180 / Math.PI + 360) % 360;
}

/**
 * 2D Cross Product of vector OA and OB: (A.x - O.x)*(B.y - O.y) - (A.y - O.y)*(B.x - O.x)
 */
function crossProduct2D(ox, oy, ax, ay, bx, by) {
  return (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);
}

/**
 * Detect if segment AB (boat track: p1 -> p2) intersects segment CD (virtual line: rc -> pin)
 *
 * @param {Object} p1 - { lat, lon, time } (Boat prior point)
 * @param {Object} p2 - { lat, lon, time } (Boat current point)
 * @param {Object} rc - { lat, lon } (RC Boat line end)
 * @param {Object} pin - { lat, lon } (Pin Mark line end)
 * @returns {Object|null} - { crossed: boolean, exactTime: number, ratio: number, direction: number, lat, lon }
 */
function checkLineCrossing(p1, p2, rc, pin) {
  // Use longitude as X, latitude as Y
  const x1 = p1.lon, y1 = p1.lat;
  const x2 = p2.lon, y2 = p2.lat;
  const x3 = rc.lon, y3 = rc.lat;
  const x4 = pin.lon, y4 = pin.lat;

  const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
  if (Math.abs(denom) < 1e-12) {
    // Parallel or collinear
    return null;
  }

  const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
  const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;

  // ua is the fraction along segment p1->p2 (0 <= ua <= 1)
  // ub is the fraction along segment rc->pin (0 <= ub <= 1)
  if (ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1) {
    const crossLat = y1 + ua * (y2 - y1);
    const crossLon = x1 + ua * (x2 - x1);

    const now = Date.now();
    const t1 = typeof p1.time === 'number' ? p1.time : (p1.time ? new Date(p1.time).getTime() : now);
    const t2 = typeof p2.time === 'number' ? p2.time : (p2.time ? new Date(p2.time).getTime() : now);
    const exactTime = (!isNaN(t1) && !isNaN(t2)) ? Math.round(t1 + ua * (t2 - t1)) : now;

    // Direction check relative to virtual line (RC -> Pin)
    // Left-to-right or Right-to-left across the line
    const cp = crossProduct2D(x3, y3, x4, y4, x2, y2);
    const direction = cp > 0 ? 1 : -1;

    return {
      crossed: true,
      ratio: ua,
      exactTime: exactTime,
      isoTime: new Date(exactTime).toISOString(),
      lat: crossLat,
      lon: crossLon,
      direction: direction // 1 or -1 determines side of course
    };
  }

  return null;
}

/**
 * Check if a boat coordinate is within a rounding radius of a mark (e.g. 35 meters)
 */
function isNearMark(boatLat, boatLon, markLat, markLon, radiusMeters = 35) {
  const dist = getDistanceMeters(boatLat, boatLon, markLat, markLon);
  return {
    isNear: dist <= radiusMeters,
    distanceMeters: dist
  };
}

module.exports = {
  getDistanceMeters,
  getBearing,
  checkLineCrossing,
  isNearMark
};
