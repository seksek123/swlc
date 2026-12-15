/**
 * hanRiverShore.js
 * Han River (Nanji / Seoul Water Leisure Sports Center) Shoreline & Land Obstacle Boundaries
 * 
 * Prevents boats from penetrating onto land, piers, pontoons, and out-of-bounds water limits.
 */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.HanRiverShore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

const LAND_STRUCTURES = [
  {
    name: '서울조종면허시험장 잔교',
    points: [
      [37.562910, 126.882275],
      [37.562813, 126.881992],
      [37.562694, 126.881891],
      [37.562507, 126.882239],
      [37.562621, 126.882338],
      [37.562739, 126.882129],
      [37.562828, 126.882205],
      [37.562910, 126.882275]
    ]
  },
  {
    name: '서울요트클럽/상암마린랜드 잔교',
    points: [
      [37.560977, 126.885211],
      [37.560881, 126.885121],
      [37.560772, 126.885307],
      [37.560564, 126.885635],
      [37.560418, 126.885884],
      [37.560509, 126.885969],
      [37.560674, 126.885948],
      [37.560783, 126.885543],
      [37.560977, 126.885211]
    ]
  },
  {
    name: '700요트클럽 잔교',
    points: [
      [37.559043, 126.888564],
      [37.558929, 126.888473],
      [37.558766, 126.888797],
      [37.558877, 126.888887],
      [37.558966, 126.888716],
      [37.559043, 126.888564]
    ]
  }
];

const NORTH_SHORE_SEGMENTS = [
  [37.57100, 126.85800],
  [37.56950, 126.86500],
  [37.56720, 126.87100],
  [37.56533, 126.87534],
  [37.56477, 126.87642],
  [37.56424, 126.87821],
  [37.56374, 126.87974],
  [37.56348, 126.88076],
  [37.56303, 126.88183],
  [37.56283, 126.88221],
  [37.56225, 126.88317],
  [37.56192, 126.88479],
  [37.56132, 126.88481],
  [37.56097, 126.88541],
  [37.56067, 126.88595],
  [37.56016, 126.88680],
  [37.55968, 126.88767],
  [37.55820, 126.89100],
  [37.55650, 126.89500],
  [37.55400, 126.90000],
  [37.55150, 126.90500]
];

const SOUTH_SHORE_SEGMENTS = [
  [37.56050, 126.85800],
  [37.55850, 126.86500],
  [37.55650, 126.87100],
  [37.55480, 126.87552],
  [37.55403, 126.87811],
  [37.55346, 126.87923],
  [37.55270, 126.88059],
  [37.55215, 126.88194],
  [37.55181, 126.88278],
  [37.55118, 126.88401],
  [37.55008, 126.88569],
  [37.54859, 126.88793],
  [37.54650, 126.89200],
  [37.54400, 126.89600],
  [37.54100, 126.90000],
  [37.53800, 126.90500]
];

/**
 * Shoreline interpolation helper: finds the exact shore latitude for any longitude
 */
function getShorelineInterpolation(segments, lon) {
  if (lon <= segments[0][1]) {
    return { lat: segments[0][0], segIdx: 0 };
  }
  const last = segments.length - 1;
  if (lon >= segments[last][1]) {
    return { lat: segments[last][0], segIdx: last - 1 };
  }
  for (let i = 0; i < last; i++) {
    const lon1 = segments[i][1];
    const lon2 = segments[i + 1][1];
    if (lon >= lon1 && lon <= lon2) {
      const t = (lon - lon1) / (lon2 - lon1);
      const lat = segments[i][0] + t * (segments[i + 1][0] - segments[i][0]);
      return { lat, segIdx: i };
    }
  }
  return { lat: segments[0][0], segIdx: 0 };
}

/**
 * Calculates distance (in meters) and normal vector from a coordinate to the nearest land obstacle.
 * Returns { distM, name, normal: { nx, ny } } where normal points INTO safe water.
 * Note: If coordinate is on the land side of the shoreline, distM is negative (-penetration depth).
 */
function getDistanceToLandObstacleM(lat, lon, marks = null) {
  let minD = Infinity;
  let nearestObstacle = '육상 호안';
  let nearestNormal = { nx: 0, ny: 1 };

  // 1. Check North Shore (Nanji Hangang Park)
  // River is SOUTH (lower latitude) of North Shore
  const northInterp = getShorelineInterpolation(NORTH_SHORE_SEGMENTS, lon);
  const northShoreLat = northInterp.lat;
  if (lat >= northShoreLat) {
    // Boat is ON LAND in Nanji Hangang Park
    const penM = (lat - northShoreLat) * 111000;
    const d = -penM;
    if (d < minD) {
      minD = d;
      nearestObstacle = '난지 한강공원 호안(북안)';
      nearestNormal = { nx: 0, ny: -1 }; // Push South into water
    }
  } else {
    // Boat is in water south of North Shore
    const d = (northShoreLat - lat) * 111000;
    if (d < minD) {
      minD = d;
      nearestObstacle = '난지 한강공원 호안(북안)';
      nearestNormal = { nx: 0, ny: -1 };
    }
  }

  // 2. Check South Shore (Gangseo Shoreline)
  // River is NORTH (higher latitude) of South Shore
  const southInterp = getShorelineInterpolation(SOUTH_SHORE_SEGMENTS, lon);
  const southShoreLat = southInterp.lat;
  if (lat <= southShoreLat) {
    // Boat is ON LAND in Gangseo
    const penM = (southShoreLat - lat) * 111000;
    const d = -penM;
    if (d < minD) {
      minD = d;
      nearestObstacle = '강서 수역 호안(남안)';
      nearestNormal = { nx: 0, ny: 1 }; // Push North into water
    }
  } else {
    // Boat is in water north of South Shore
    const d = (lat - southShoreLat) * 111000;
    if (d < minD) {
      minD = d;
      nearestObstacle = '강서 수역 호안(남안)';
      nearestNormal = { nx: 0, ny: 1 };
    }
  }

  // Point-in-polygon test
  function isPointInPoly(pLat, pLon, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][1], yi = poly[i][0];
      const xj = poly[j][1], yj = poly[j][0];
      const intersect = ((yi > pLat) !== (yj > pLat)) && (pLon < (xj - xi) * (pLat - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // 3. Check Land Structures (Piers, Pontoons)
  function checkPierSeg(p1Lat, p1Lon, p2Lat, p2Lon, name, insideStruct) {
    const cosLat = 0.7927; // approx cos(37.56°)
    const x = (lon - p1Lon) * 111000 * cosLat;
    const y = (lat - p1Lat) * 111000;
    const dx = (p2Lon - p1Lon) * 111000 * cosLat;
    const dy = (p2Lat - p1Lat) * 111000;
    const segLenSq = dx * dx + dy * dy;
    let projX = 0, projY = 0;
    if (segLenSq > 0) {
      const t = Math.max(0, Math.min(1, (x * dx + y * dy) / segLenSq));
      projX = t * dx;
      projY = t * dy;
    }
    const dist = Math.hypot(x - projX, y - projY);
    const effDist = insideStruct ? -dist : dist;

    if (effDist < minD) {
      minD = effDist;
      nearestObstacle = name;
      const segLen = Math.hypot(dx, dy);
      // For CCW polygon, outward normal pointing away from pier interior is (dy / segLen, -dx / segLen)
      const outNx = segLen > 0.001 ? (dy / segLen) : 0;
      const outNy = segLen > 0.001 ? (-dx / segLen) : -1;

      if (insideStruct || dist < 0.001) {
        nearestNormal = { nx: outNx, ny: outNy };
      } else {
        const dX = x - projX;
        const dY = y - projY;
        const h = Math.hypot(dX, dY);
        nearestNormal = { nx: dX / h, ny: dY / h };
      }
    }
  }

  for (const struct of LAND_STRUCTURES) {
    const pts = struct.points;
    const inside = isPointInPoly(lat, lon, pts);
    for (let i = 0; i < pts.length - 1; i++) {
      checkPierSeg(pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1], struct.name, inside);
    }
  }

  // 4. Dynamic West / East river boundaries based on course marks
  let minCourseLon = 126.8740;
  let maxCourseLon = 126.8890;
  if (marks) {
    const markLons = Object.values(marks).map(m => m.lon).filter(l => typeof l === 'number' && !isNaN(l));
    if (markLons.length > 0) {
      // Allow ~320m margin west of most-west mark (Mark 2 is ~126.8778)
      minCourseLon = Math.min(...markLons) - 0.0036;
      maxCourseLon = Math.max(...markLons) + 0.0045;
    }
  }

  // West boundary (river boundary on the left of map): normal points East (nx = 1)
  const dWestM = (lon - minCourseLon) * 111000 * 0.7927;
  if (dWestM < minD) {
    minD = dWestM; // Keep negative penetration if boat passed line!
    nearestObstacle = '서측 수역 한계선';
    nearestNormal = { nx: 1, ny: 0 };
  }

  // East boundary (river boundary on the right of map): normal points West (nx = -1)
  const dEastM = (maxCourseLon - lon) * 111000 * 0.7927;
  if (dEastM < minD) {
    minD = dEastM; // Keep negative penetration if boat passed line!
    nearestObstacle = '동측 수역 한계선';
    nearestNormal = { nx: -1, ny: 0 };
  }

  return { distM: minD, name: nearestObstacle, normal: nearestNormal };
}

/**
 * Strict 10m Land Clearance Clamping:
 * Guarantees boat coordinate is always within navigable water (>= 10m from shore).
 * Uses multi-pass resolution for corners and pier junctions.
 */
function clampToRiverSafeWater(boat, marks = null, minClearanceM = 10.0) {
  let wasClamped = false;
  let lastObstacle = '육상 호안';

  for (let pass = 0; pass < 3; pass++) {
    const obs = getDistanceToLandObstacleM(boat.lat, boat.lon, marks);
    if (obs.distM < minClearanceM) {
      wasClamped = true;
      lastObstacle = obs.name;
      const shortfallM = (minClearanceM - obs.distM) + 0.5;
      boat.lat += (obs.normal.ny * shortfallM) / 111000;
      boat.lon += (obs.normal.nx * shortfallM) / (111000 * 0.7927);

      // If velocity vector is pushing towards obstacle, damp speed
      if (pass === 0) {
        const headingRad = (boat.heading || 0) * Math.PI / 180;
        const vx = Math.sin(headingRad);
        const vy = Math.cos(headingRad);
        const dot = vx * obs.normal.nx + vy * obs.normal.ny;
        if (dot < 0 && boat.speedKnots > 1.5) {
          boat.speedKnots = parseFloat((boat.speedKnots * 0.75).toFixed(2));
        }
      }
    } else {
      break;
    }
  }

  const finalObs = getDistanceToLandObstacleM(boat.lat, boat.lon, marks);
  return { clamped: wasClamped, obstacle: lastObstacle, distM: finalObs.distM };
}

  return {
    LAND_STRUCTURES,
    NORTH_SHORE_SEGMENTS,
    SOUTH_SHORE_SEGMENTS,
    getDistanceToLandObstacleM,
    clampToRiverSafeWater
  };
});
