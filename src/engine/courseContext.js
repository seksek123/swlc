/**
 * courseContext.js
 * Lightweight course, buoy marks, wind, and trail configuration context for Yacht Race Game.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_GAME_MARKS = {
  rc:    { lat: 37.560687, lon: 126.882312, name: '🚢 RC 본부선 (Start/Finish)', code: 'HV6J+7W', color: '#38bdf8' },
  pin:   { lat: 37.559262, lon: 126.880828, name: '📍 End Mark (Start/Finish)', code: 'HV5J+P84', color: '#ef4444' },
  mark1: { lat: 37.562912, lon: 126.878141, name: '🚩 Mark 1 (풍상)', code: 'HV7H+576', color: '#fbbf24' },
  mark2: { lat: 37.562387, lon: 126.877828, name: '🚩 Mark 2 (리치/오프셋)', code: 'HV6H+X44', color: '#fbbf24' },
  mark4: { lat: 37.558862, lon: 126.885047, name: '🚩 Mark 4 (풍하 게이트)', code: 'HV5P+G2V', color: '#a855f7' }
};

class CourseContext {
  constructor(options = {}) {
    this.marksFile = options.marksFile || null;
    this.marks = JSON.parse(JSON.stringify(DEFAULT_GAME_MARKS));
    this.windSpeed = 25.0; // Base wind speed in knots (clamped 6.0 ~ 25.0 kts)
    this.isFullTrailMode = false;

    if (this.marksFile) {
      this.loadCustomMarks();
    }
    this.windDirection = this.calculateWindDirection();
  }

  calculateWindDirection() {
    const startCenterLat = (this.marks.pin.lat + this.marks.rc.lat) / 2;
    const startCenterLon = (this.marks.pin.lon + this.marks.rc.lon) / 2;
    const m1 = this.marks.mark1;
    const cosLat = Math.cos(startCenterLat * Math.PI / 180) || 0.7927;
    const dEastM = (m1.lon - startCenterLon) * 111000 * cosLat;
    const dNorthM = (m1.lat - startCenterLat) * 111000;
    const bearing = (Math.atan2(dEastM, dNorthM) * 180 / Math.PI + 360) % 360;
    return Math.round(bearing * 10) / 10;
  }

  loadCustomMarks() {
    if (!this.marksFile || !fs.existsSync(this.marksFile)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(this.marksFile, 'utf8'));
      for (const key of Object.keys(DEFAULT_GAME_MARKS)) {
        if (saved[key] && typeof saved[key].lat === 'number' && typeof saved[key].lon === 'number') {
          this.marks[key].lat = saved[key].lat;
          this.marks[key].lon = saved[key].lon;
          if (saved[key].name || saved[key].title) {
            this.marks[key].name = saved[key].name || saved[key].title;
          }
        }
      }
      this.windDirection = this.calculateWindDirection();
    } catch (err) {
      console.warn('[CourseContext] Failed reading custom marks:', err.message);
    }
  }

  saveCustomMarks() {
    if (!this.marksFile) return;
    try {
      const dir = path.dirname(this.marksFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.marksFile, JSON.stringify(this.marks, null, 2) + '\n', 'utf8');
    } catch (err) {
      console.warn('[CourseContext] Failed saving custom marks:', err.message);
    }
  }

  updateMark(markKey, lat, lon) {
    if (!this.marks[markKey]) return false;
    const latNum = Number(lat);
    const lonNum = Number(lon);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return false;
    this.marks[markKey].lat = latNum;
    this.marks[markKey].lon = lonNum;
    this.windDirection = this.calculateWindDirection();
    this.saveCustomMarks();
    return true;
  }

  setWindSpeed(speedKnots) {
    const val = Number(speedKnots);
    if (!Number.isFinite(val)) return this.windSpeed;
    this.windSpeed = Math.max(6.0, Math.min(25.0, Math.round(val * 10) / 10));
    return this.windSpeed;
  }

  setTrailMode(enabled) {
    this.isFullTrailMode = !!enabled;
    return this.isFullTrailMode;
  }
}

module.exports = { CourseContext, DEFAULT_GAME_MARKS };
