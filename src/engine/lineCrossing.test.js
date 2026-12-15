/**
 * lineCrossing.test.js
 * Unit test for virtual line crossing, interpolation and distance math
 */
const { checkLineCrossing, getDistanceMeters, getBearing, isNearMark } = require('./lineCrossing');

function runTests() {
  console.log('=== [TEST] Line Crossing & Geometric Engine ===\n');

  // Test 1: Seoul Water Leisure Sports Center coordinates (Han River / Nanji Hangang Park)
  // Approx RC boat at: 37.5615, 126.8870
  // Pin mark at:       37.5615, 126.8850 (West of RC, creating an East-West finish line)
  const rc = { lat: 37.5615, lon: 126.8870 };
  const pin = { lat: 37.5615, lon: 126.8850 };

  const distLine = getDistanceMeters(rc.lat, rc.lon, pin.lat, pin.lon);
  console.log(`✓ Distance RC to Pin: ${distLine.toFixed(1)}m (Expected ~176m)`);
  if (distLine < 150 || distLine > 200) throw new Error('Distance calculation out of bounds');

  // Test 2: Boat sailing from North to South crossing the line
  // t1: 10:00:00.000 at (37.5620, 126.8860)
  // t2: 10:00:01.000 at (37.5610, 126.8860)
  const t1 = 1700000000000;
  const t2 = t1 + 1000; // 1 second later

  const p1 = { lat: 37.5620, lon: 126.8860, time: t1 };
  const p2 = { lat: 37.5610, lon: 126.8860, time: t2 };

  const crossResult = checkLineCrossing(p1, p2, rc, pin);
  console.log('Cross Result:', crossResult);

  if (!crossResult || !crossResult.crossed) {
    throw new Error('Failed to detect line crossing!');
  }
  // Expected cross exactly midway (ratio ~ 0.5)
  if (Math.abs(crossResult.ratio - 0.5) > 0.01) {
    throw new Error(`Expected ratio ~0.5, got ${crossResult.ratio}`);
  }
  if (crossResult.exactTime !== t1 + 500) {
    throw new Error(`Expected exact finish time ${t1 + 500}, got ${crossResult.exactTime}`);
  }
  console.log(`✓ Line crossing detected at ratio=${crossResult.ratio}, sub-second exact time=${crossResult.exactTime}`);

  // Test 3: Boat that does NOT cross (sailing parallel to line)
  const pParallel1 = { lat: 37.5625, lon: 126.8860, time: t1 };
  const pParallel2 = { lat: 37.5625, lon: 126.8855, time: t2 };
  const noCrossResult = checkLineCrossing(pParallel1, pParallel2, rc, pin);
  if (noCrossResult !== null) {
    throw new Error('False positive line crossing detected!');
  }
  console.log('✓ Non-crossing segment correctly returned null.');

  // Test 4: Bearing calculation
  // Sailing directly South (180 degrees)
  const bearingSouth = getBearing(37.5620, 126.8860, 37.5610, 126.8860);
  console.log(`✓ Bearing South: ${bearingSouth.toFixed(1)}° (Expected 180°)`);
  if (Math.abs(bearingSouth - 180) > 1.0) throw new Error('Bearing calculation incorrect');

  // Test 5: Mark rounding distance check
  const mark = { lat: 37.5650, lon: 126.8860 };
  const boatNear = isNearMark(37.5651, 126.8860, mark.lat, mark.lon, 35);
  const boatFar = isNearMark(37.5670, 126.8860, mark.lat, mark.lon, 35);
  if (!boatNear.isNear || boatFar.isNear) {
    throw new Error('Mark rounding proximity detection failed');
  }
  console.log(`✓ Mark proximity check: near=${boatNear.isNear} (${boatNear.distanceMeters.toFixed(1)}m), far=${boatFar.isNear}`);

  console.log('\n>>> ALL GEOMETRIC ENGINE TESTS PASSED! <<<\n');
}

runTests();
