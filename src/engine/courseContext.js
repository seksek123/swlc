/**
 * courseContext.js
 * Lightweight course, buoy marks, wind, and trail configuration context for Yacht Race Game.
 */

const fs = require('fs');
const path = require('path');
const { getDistanceToLandObstacleM } = require('./hanRiverShore');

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
    this._baseLayout = this._captureBaseLayout(this.marks);
  }

  _captureBaseLayout(marks) {
    const src = marks || this.marks;
    const pivotLat = (src.mark1.lat + src.mark4.lat) / 2;
    const pivotLon = (src.mark1.lon + src.mark4.lon) / 2;
    const cosLat = Math.cos(pivotLat * Math.PI / 180) || 0.7927;
    const baseWindDeg = this.calculateWindDirection();
    const offsets = {};

    for (const key of Object.keys(DEFAULT_GAME_MARKS)) {
      const m = src[key] || DEFAULT_GAME_MARKS[key];
      offsets[key] = {
        dEastM: (m.lon - pivotLon) * 111000 * cosLat,
        dNorthM: (m.lat - pivotLat) * 111000
      };
    }

    return { pivotLat, pivotLon, cosLat, baseWindDeg, offsets };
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
    this._baseLayout = this._captureBaseLayout(this.marks);
    this.saveCustomMarks();
    return true;
  }

  rotateCourse(targetWindDeg, options = {}) {
    const raw = Number(targetWindDeg);
    if (!Number.isFinite(raw)) return null;
    const target = ((raw % 360) + 360) % 360;
    const base = this._baseLayout || this._captureBaseLayout(this.marks);

    const deltaRad = ((target - base.baseWindDeg) * Math.PI) / 180;
    const cosD = Math.cos(deltaRad);
    const sinD = Math.sin(deltaRad);

    const rotated = {};
    for (const key of Object.keys(DEFAULT_GAME_MARKS)) {
      const off = base.offsets[key];
      const rotEast = off.dEastM * cosD + off.dNorthM * sinD;
      const rotNorth = -off.dEastM * sinD + off.dNorthM * cosD;
      rotated[key] = {
        lat: base.pivotLat + rotNorth / 111000,
        lon: base.pivotLon + rotEast / (111000 * base.cosLat)
      };
    }

    // Rigidly keep all 5 marks + 35m pre-start zone safely inside navigable Han River water
    const minClearanceM = 65.0;
    const downwindRad = (((target + 180) % 360) * Math.PI) / 180;
    for (let pass = 0; pass < 6; pass++) {
      const startMidLat = (rotated.rc.lat + rotated.pin.lat) / 2;
      const startMidLon = (rotated.rc.lon + rotated.pin.lon) / 2;
      const preStartPt = {
        lat: startMidLat + (35.0 * Math.cos(downwindRad)) / 111000,
        lon: startMidLon + (35.0 * Math.sin(downwindRad)) / (111000 * base.cosLat)
      };
      const testPoints = [rotated.rc, rotated.pin, rotated.mark1, rotated.mark2, rotated.mark4, preStartPt];

      let worst = null;
      for (const pt of testPoints) {
        const obs = getDistanceToLandObstacleM(pt.lat, pt.lon);
        if (!worst || obs.distM < worst.distM) {
          worst = obs;
        }
      }
      if (!worst || worst.distM >= minClearanceM) break;

      const shiftM = (minClearanceM - worst.distM) + 2.0;
      const dLat = (worst.normal.ny * shiftM) / 111000;
      const dLon = (worst.normal.nx * shiftM) / (111000 * base.cosLat);
      for (const key of Object.keys(rotated)) {
        rotated[key].lat += dLat;
        rotated[key].lon += dLon;
      }
    }

    for (const key of Object.keys(rotated)) {
      this.marks[key].lat = Number(rotated[key].lat.toFixed(6));
      this.marks[key].lon = Number(rotated[key].lon.toFixed(6));
    }

    this.windDirection = this.calculateWindDirection();
    if (options.persist !== false) {
      this.saveCustomMarks();
    }
    return { marks: this.marks, windDirection: this.windDirection };
  }

  resetDefaultMarks() {
    this.marks = JSON.parse(JSON.stringify(DEFAULT_GAME_MARKS));
    this.windDirection = this.calculateWindDirection();
    this._baseLayout = this._captureBaseLayout(this.marks);
    this.saveCustomMarks();
    return { marks: this.marks, windDirection: this.windDirection };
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
