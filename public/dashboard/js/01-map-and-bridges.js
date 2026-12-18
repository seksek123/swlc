// ----------------------------------------------------
// 1. Game Marks, Wind Telemetry, Bridges & Course Map
// ----------------------------------------------------
const PLUS_MARKS = {
  rc:    { lat: 37.560687, lon: 126.882312, title: '🚢 RC 본부선 (Start/Finish)', color: '#38bdf8' },
  pin:   { lat: 37.559262, lon: 126.880828, title: '📍 End Mark (Start/Finish)', color: '#ef4444' },
  mark1: { lat: 37.562912, lon: 126.878141, title: '🚩 Mark 1 (풍상)', color: '#fbbf24' },
  mark2: { lat: 37.562387, lon: 126.877828, title: '🚩 Mark 2 (리치/오프셋)', color: '#fbbf24' },
  mark4: { lat: 37.558862, lon: 126.885047, title: '🚩 Mark 4 (풍하 게이트)', color: '#a855f7' }
};

let BASE_WIND_FROM = 317.0;
let BASE_WIND_SPEED = 25.0;
let TRUE_WIND_FROM = 317.0;
let TRUE_WIND_SPEED = 25.0;

function getBeaufortScale(kts) {
  if (kts < 1.0) return '0등급 무풍 (Calm)';
  if (kts <= 3.4) return '1등급 지풍 (Light Air)';
  if (kts <= 6.5) return '2등급 경풍 (Light Breeze)';
  if (kts <= 10.5) return '3등급 연풍 (Gentle Breeze)';
  if (kts <= 16.5) return '4등급 화풍 (Moderate Breeze)';
  if (kts <= 21.5) return '5등급 질풍 (Fresh Breeze)';
  if (kts <= 27.0) return '6등급 웅풍 (Strong Breeze)';
  return '7등급 강풍 (Near Gale)';
}

function getCompassCardinal(deg) {
  const dirs = [
    '북풍 N', '북북동 NNE', '북동 NE', '동북동 ENE', '동풍 E', '동남동 ESE', '남동 SE', '남남동 SSE',
    '남풍 S', '남남서 SSW', '남서 SW', '서남서 WSW', '서풍 W', '서북서 WNW', '북서 NW', '북북서 NNW'
  ];
  return dirs[Math.round(deg / 22.5) % 16];
}

function updateWindHudDisplay() {
  const windDisp = document.getElementById('windDisplay');
  if (windDisp) {
    windDisp.textContent = `${Math.round(TRUE_WIND_FROM)}° ${TRUE_WIND_SPEED.toFixed(1)}k`;
  }
  const hudSpeed = document.getElementById('hudWindSpeed');
  if (hudSpeed) hudSpeed.textContent = TRUE_WIND_SPEED.toFixed(1);

  const hudBeaufort = document.getElementById('hudWindBeaufort');
  if (hudBeaufort) hudBeaufort.textContent = getBeaufortScale(TRUE_WIND_SPEED);

  const hudFromDeg = document.getElementById('hudWindFromDeg');
  if (hudFromDeg) hudFromDeg.textContent = `${Math.round(TRUE_WIND_FROM)}°`;

  const hudCompassStr = document.getElementById('hudWindCompassStr');
  if (hudCompassStr) hudCompassStr.textContent = `(${getCompassCardinal(TRUE_WIND_FROM)})`;

  const hudShiftBadge = document.getElementById('hudWindShiftBadge');
  if (hudShiftBadge) {
    const rotRounded = Math.round(((mapRotationDeg % 360) + 360) % 360);
    hudShiftBadge.textContent = rotRounded === 0 ? '화면 정북 (0°)' : `화면 회전 ${rotRounded}°`;
  }

  const arrow = document.getElementById('windCompassArrow');
  if (arrow) {
    arrow.style.transform = `rotate(${TRUE_WIND_FROM}deg)`;
  }

  const rose = document.getElementById('windCompassRose');
  if (rose) {
    rose.style.transform = `rotate(${mapRotationDeg}deg)`;
  }

  const windMini = document.getElementById('windMiniSummary');
  if (windMini) {
    windMini.textContent = `${Math.round(TRUE_WIND_FROM)}° ${TRUE_WIND_SPEED.toFixed(1)}k`;
  }
}

function recomputeWindVectors() {
  const pin = PLUS_MARKS.pin;
  const rc = PLUS_MARKS.rc;
  const m1 = PLUS_MARKS.mark1;
  if (!pin || !rc || !m1) return;
  const startCenterLat = (pin.lat + rc.lat) / 2;
  const startCenterLon = (pin.lon + rc.lon) / 2;
  const cosLat = Math.cos(startCenterLat * Math.PI / 180) || 0.7927;
  const dEastM = (m1.lon - startCenterLon) * 111000 * cosLat;
  const dNorthM = (m1.lat - startCenterLat) * 111000;
  BASE_WIND_FROM = (Math.atan2(dEastM, dNorthM) * 180 / Math.PI + 360) % 360;
  TRUE_WIND_FROM = BASE_WIND_FROM;
  updateWindHudDisplay();
}

function cycleWindSpeed() {
  if (typeof hasAdminAccess === 'function' ? !hasAdminAccess() : false) return;
  const speeds = [6.0, 9.0, 12.0, 15.0, 18.0, 21.0, 25.0];
  const curIdx = speeds.findIndex(s => Math.abs(s - BASE_WIND_SPEED) < 1.0);
  const nextSpeed = speeds[(curIdx + 1) % speeds.length];
  BASE_WIND_SPEED = nextSpeed;
  TRUE_WIND_SPEED = nextSpeed;
  updateWindHudDisplay();

  fetch('/api/game/wind', {
    method: 'POST',
    headers: typeof getAdminHeaders === 'function' ? getAdminHeaders() : { 'Content-Type': 'application/json' },
    body: JSON.stringify({ speedKnots: nextSpeed })
  }).then(async (r) => {
    if (r.status === 403 && typeof handleAdminForbiddenResponse === 'function') {
      handleAdminForbiddenResponse(await r.json().catch(() => ({})));
    }
  }).catch(() => {});
}

function updateBigClock() {
  const el = document.getElementById('bigClockDisplay');
  if (!el) return;
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  el.textContent = `${yyyy}/${mm}/${dd} ${hh}:${min}:${ss}`;
}
setInterval(updateBigClock, 1000);
updateBigClock();

function getCourseCenterLatLng(marksData) {
  const src = marksData || PLUS_MARKS;
  const m1 = src && src.mark1;
  const m4 = src && src.mark4;
  if (m1 && m4 && Number.isFinite(m1.lat) && Number.isFinite(m1.lon) && Number.isFinite(m4.lat) && Number.isFinite(m4.lon)) {
    return [(m1.lat + m4.lat) / 2, (m1.lon + m4.lon) / 2];
  }
  return [37.5608, 126.8815];
}

// Initialize Leaflet Map (Han River Nanji Race Area inside oversized rotatable #mapViewport)
let mapRotationDeg = 0;
let isDraggingCompass = false;
let hasUserInteractedWithMap = false;
try {
  const savedRot = parseFloat(localStorage.getItem('swlc_map_rotation_deg'));
  if (Number.isFinite(savedRot)) mapRotationDeg = ((savedRot % 360) + 360) % 360;
} catch (_) {}

function applyMapContainerSize(isRotated) {
  if (typeof document === 'undefined') return;
  const viewport = document.getElementById('mapViewport');
  const mapEl = document.getElementById('map');
  if (!viewport || !mapEl) return;

  viewport.classList.toggle('is-map-rotated', !!isRotated);
  viewport.style.setProperty('--map-rot', `${mapRotationDeg}deg`);
  if (document.body) {
    document.body.classList.toggle('map-is-rotated', !!isRotated);
  }
  if (isRotated) {
    const w = viewport.clientWidth || window.innerWidth || 1280;
    const h = viewport.clientHeight || window.innerHeight || 720;
    const side = Math.ceil(Math.hypot(w, h)) + 48;
    mapEl.style.width = `${side}px`;
    mapEl.style.height = `${side}px`;
  } else {
    mapEl.style.width = '';
    mapEl.style.height = '';
  }
}

// Size #map BEFORE L.map() initializes so Leaflet computes its exact center & bounds immediately
applyMapContainerSize((mapRotationDeg % 360) !== 0);

const map = L.map('map', {
  center: getCourseCenterLatLng(PLUS_MARKS),
  zoom: 16,
  minZoom: 13,
  maxZoom: 20,
  zoomSnap: 0.25,
  zoomDelta: 0.25,
  wheelPxPerZoomLevel: 240,
  zoomControl: false,
  attributionControl: false,
  fadeAnimation: false,
  markerZoomAnimation: false
});

map.on('dragstart', () => {
  hasUserInteractedWithMap = true;
});

function centerMapOnCourse(marksData, zoomLevel) {
  if (!map || typeof map.setView !== 'function') return;
  const targetCenter = getCourseCenterLatLng(marksData);
  const curZoom = (typeof map.getZoom === 'function') ? map.getZoom() : 16;
  const targetZoom = (zoomLevel !== undefined) ? zoomLevel : curZoom;
  const curCenter = (typeof map.getCenter === 'function') ? map.getCenter() : null;
  if (
    curCenter &&
    Math.abs(curCenter.lat - targetCenter[0]) < 0.00015 &&
    Math.abs(curCenter.lng - targetCenter[1]) < 0.00015 &&
    curZoom === targetZoom
  ) {
    return;
  }
  map.setView(targetCenter, targetZoom, { animate: false });
}

function syncRotatedMapSize(preserveCenter = true) {
  if (typeof document === 'undefined' || !map) return;
  const viewport = document.getElementById('mapViewport');
  const mapEl = document.getElementById('map');
  if (!viewport || !mapEl) return;

  const prevCenter = (preserveCenter && typeof map.getCenter === 'function')
    ? map.getCenter()
    : getCourseCenterLatLng(PLUS_MARKS);
  const prevZoom = (typeof map.getZoom === 'function') ? map.getZoom() : 16;

  // Keep Leaflet zoom/layer controls anchored upright on visible viewport corners
  if (map._controlContainer && map._controlContainer.parentNode !== viewport) {
    viewport.appendChild(map._controlContainer);
  }

  applyMapContainerSize((mapRotationDeg % 360) !== 0);
  if (typeof map.invalidateSize === 'function') {
    map.invalidateSize({ animate: false, pan: false });
  }
  if (typeof map.setView === 'function' && prevCenter) {
    map.setView(prevCenter, prevZoom, { animate: false });
  }
}
syncRotatedMapSize(false);

(function patchLeafletForRotation() {
  if (typeof L === 'undefined' || !map) return;
  if (L.DomUtil && typeof L.DomUtil.getScale === 'function' && !L.DomUtil._swlcOrigGetScale) {
    L.DomUtil._swlcOrigGetScale = L.DomUtil.getScale;
    L.DomUtil.getScale = function (el) {
      const res = L.DomUtil._swlcOrigGetScale(el);
      if (el && (el.id === 'map' || (typeof el.closest === 'function' && el.closest('#map')))) {
        return { x: 1, y: 1, boundingClientRect: res.boundingClientRect };
      }
      return res;
    };
  }

  if (L.Draggable && L.Draggable.prototype && typeof L.Draggable.prototype._onMove === 'function' && !L.Draggable.prototype._swlcOrigOnMove) {
    L.Draggable.prototype._swlcOrigOnMove = L.Draggable.prototype._onMove;
    L.Draggable.prototype._onMove = function (e) {
      const deg = (typeof mapRotationDeg === 'number') ? mapRotationDeg : 0;
      const hasMultiTouch = e && e.touches && e.touches.length > 1;
      const inMap = this._element && (this._element.id === 'map' || (typeof this._element.closest === 'function' && this._element.closest('#map')));
      if ((deg % 360) !== 0 && !hasMultiTouch && inMap && this._startPoint && e) {
        const pt = (e.touches && e.touches.length === 1) ? e.touches[0] : e;
        if (Number.isFinite(pt.clientX) && Number.isFinite(pt.clientY)) {
          const dx = pt.clientX - this._startPoint.x;
          const dy = pt.clientY - this._startPoint.y;
          const rad = (-deg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const rotPt = {
            clientX: this._startPoint.x + (dx * cos - dy * sin),
            clientY: this._startPoint.y + (dx * sin + dy * cos)
          };
          const proxy = {
            type: e.type,
            clientX: rotPt.clientX,
            clientY: rotPt.clientY,
            touches: e.touches ? [rotPt] : undefined,
            target: e.target,
            srcElement: e.srcElement,
            preventDefault: () => { if (typeof e.preventDefault === 'function') e.preventDefault(); },
            stopPropagation: () => { if (typeof e.stopPropagation === 'function') e.stopPropagation(); }
          };
          return L.Draggable.prototype._swlcOrigOnMove.call(this, proxy);
        }
      }
      return L.Draggable.prototype._swlcOrigOnMove.call(this, e);
    };
  }

  if (typeof map.mouseEventToContainerPoint === 'function' && !map._swlcOrigMouseToContainer) {
    map._swlcOrigMouseToContainer = map.mouseEventToContainerPoint;
    map.mouseEventToContainerPoint = function (e) {
      const deg = (typeof mapRotationDeg === 'number') ? mapRotationDeg : 0;
      const viewport = (typeof document !== 'undefined') ? document.getElementById('mapViewport') : null;
      if (!viewport || (deg % 360) === 0 || !e || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) {
        return map._swlcOrigMouseToContainer.call(this, e);
      }
      const vpRect = viewport.getBoundingClientRect();
      const cx = vpRect.left + vpRect.width / 2;
      const cy = vpRect.top + vpRect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const rad = (-deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const size = this.getSize();
      return L.point(size.x / 2 + (dx * cos - dy * sin), size.y / 2 + (dx * sin + dy * cos));
    };
  }
})();

// Dedicated Bridge Deck Pane strictly ABOVE boats/buses (markerPane: 600) and BELOW tooltips/popups (650/700)
const bridgeDeckPane = map.createPane('bridgeDeckPane');
bridgeDeckPane.style.zIndex = 640;
bridgeDeckPane.style.pointerEvents = 'none';

const HAN_RIVER_BRIDGES = [
  {
    name: '가양대교',
    polygon: [
      [37.5622606, 126.8557362], [37.5622519, 126.8557555], [37.5621914, 126.8558906],
      [37.5633433, 126.8566495], [37.5644209, 126.8574901], [37.5666218, 126.8591531],
      [37.5669417, 126.8593867], [37.5669802, 126.8595506], [37.5677547, 126.8601029],
      [37.5705086, 126.8620968], [37.5729086, 126.8638961], [37.5736927, 126.8645030],
      [37.5738763, 126.8647733], [37.5739273, 126.8650222], [37.5740668, 126.8646789],
      [37.5755192, 126.8657432], [37.5759469, 126.8661479], [37.5758699, 126.8662147],
      [37.5761312, 126.8664802], [37.5762707, 126.8662270], [37.5756176, 126.8655833],
      [37.5744986, 126.8647250], [37.5733421, 126.8637165], [37.5717816, 126.8625638],
      [37.5700979, 126.8613461], [37.5673301, 126.8592537], [37.5671781, 126.8590997],
      [37.5670222, 126.8591846], [37.5663214, 126.8586696], [37.5638348, 126.8568733],
      [37.5622606, 126.8557362]
    ],
    centerline: [
      [37.56223, 126.85581], [37.56695, 126.85928], [37.57030, 126.86172],
      [37.57350, 126.86410], [37.57615, 126.86635]
    ],
    labelPos: [37.5685, 126.8604]
  },
  {
    name: '월드컵대교',
    polygon: [
      [37.5491248, 126.8817905], [37.5491222, 126.8818671], [37.5491134, 126.8821309],
      [37.5491156, 126.8821912], [37.5491214, 126.8823499], [37.5493127, 126.8822670],
      [37.5495048, 126.8822257], [37.5496716, 126.8822509], [37.5507162, 126.8826930],
      [37.5512674, 126.8828689], [37.5521979, 126.8833492], [37.5527370, 126.8836261],
      [37.5527824, 126.8836526], [37.5527835, 126.8836870], [37.5527838, 126.8837262],
      [37.5534616, 126.8840741], [37.5592642, 126.8869849], [37.5598145, 126.8873536],
      [37.5598364, 126.8873106], [37.5598687, 126.8872521], [37.5598844, 126.8872078],
      [37.5598988, 126.8871673], [37.5599133, 126.8871301], [37.5599267, 126.8870957],
      [37.5599443, 126.8870427], [37.5599634, 126.8869854], [37.5590934, 126.8865110],
      [37.5550795, 126.8845185], [37.5528874, 126.8833468], [37.5519245, 126.8828640],
      [37.5508352, 126.8823319], [37.5497937, 126.8819204], [37.5491248, 126.8817905]
    ],
    centerline: [
      [37.54912, 126.88205], [37.55045, 126.88243], [37.55281, 126.88358],
      [37.55457, 126.88453], [37.55877, 126.88666], [37.55987, 126.88720]
    ],
    labelPos: [37.5556, 126.8850],
    pylonPos: [37.5550, 126.8847]
  },
  {
    name: '성산대교',
    polygon: [
      [37.5463646, 126.8875704], [37.5462855, 126.8878060], [37.5471124, 126.8882554],
      [37.5474288, 126.8884400], [37.5473233, 126.8886846], [37.5478245, 126.8888070],
      [37.5485502, 126.8892556], [37.5496098, 126.8898507], [37.5532648, 126.8920591],
      [37.5561643, 126.8937994], [37.5568046, 126.8943250], [37.5569002, 126.8942376],
      [37.5573146, 126.8944635], [37.5579994, 126.8948582], [37.5581111, 126.8945263],
      [37.5574342, 126.8941346], [37.5573820, 126.8941126], [37.5573737, 126.8939471],
      [37.5571493, 126.8938872], [37.5568312, 126.8938414], [37.5533877, 126.8917780],
      [37.5508492, 126.8902593], [37.5492091, 126.8892666], [37.5481569, 126.8886016],
      [37.5477775, 126.8883293], [37.5475657, 126.8880879], [37.5474052, 126.8882314],
      [37.5463646, 126.8875704]
    ],
    centerline: [
      [37.54632, 126.88769], [37.54940, 126.88956], [37.55332, 126.89192],
      [37.55700, 126.89410], [37.55805, 126.89469]
    ],
    labelPos: [37.5524, 126.8913]
  }
];

function renderHanRiverBridges() {
  HAN_RIVER_BRIDGES.forEach(bridge => {
    L.polygon(bridge.polygon, {
      pane: 'bridgeDeckPane',
      interactive: false,
      stroke: true,
      color: 'rgba(2, 6, 23, 0.55)',
      weight: 6,
      fill: false
    }).addTo(map);

    L.polygon(bridge.polygon, {
      pane: 'bridgeDeckPane',
      interactive: false,
      color: '#cbd5e1',
      weight: 1.4,
      opacity: 0.85,
      fillColor: '#475569',
      fillOpacity: 1.0
    }).addTo(map);

    if (bridge.centerline && bridge.centerline.length >= 2) {
      L.polyline(bridge.centerline, {
        pane: 'bridgeDeckPane',
        interactive: false,
        color: '#fbbf24',
        weight: 1.4,
        opacity: 0.85,
        dashArray: '8, 6'
      }).addTo(map);
    }

    if (bridge.pylonPos) {
      L.marker(bridge.pylonPos, {
        pane: 'bridgeDeckPane',
        interactive: false,
        icon: L.divIcon({
          className: 'bridge-deck-label',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
          html: '<div style="width:14px;height:14px;transform:rotate(45deg);background:#e2e8f0;border:2px solid #0f172a;box-shadow:0 0 8px rgba(0,0,0,0.8);"></div>'
        })
      }).addTo(map);
    }

    if (bridge.labelPos) {
      L.marker(bridge.labelPos, {
        pane: 'bridgeDeckPane',
        interactive: false,
        icon: L.divIcon({
          className: 'bridge-deck-label',
          iconSize: [90, 22],
          iconAnchor: [45, 11],
          html: `<div class="px-2 py-0.5 rounded-full text-[10px] font-black text-slate-100 border border-slate-300/60 shadow-lg whitespace-nowrap text-center overlay-text-shadow" style="background: rgba(2, 6, 23, 0.56);">🌉 ${bridge.name}</div>`
        })
      }).addTo(map);
    }
  });
}

renderHanRiverBridges();

// Base Tile Layers & Mode Switcher
const satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 20,
  maxNativeZoom: 18,
  keepBuffer: 4,
  updateWhenIdle: false,
  attribution: 'Tiles &copy; Esri'
}).addTo(map);

const osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 20,
  maxNativeZoom: 19,
  keepBuffer: 4,
  updateWhenIdle: false,
  attribution: '&copy; OpenStreetMap contributors'
});

const layerControl = L.control.layers({
  '🛰️ 항공 위성뷰 (기본)': satelliteLayer,
  '🗺️ 일반 지도뷰': osmLayer
}, null, { position: 'bottomleft', collapsed: false }).addTo(map);

let currentMapMode = 'satellite';
try {
  const savedMode = localStorage.getItem('yacht_game_map_mode');
  if (savedMode === 'osm' || savedMode === 'satellite') currentMapMode = savedMode;
} catch (_) {}

function syncLeafletLayerControlRadio() {
  try {
    const container = layerControl ? layerControl.getContainer() : null;
    if (!container) return;
    container.querySelectorAll('input[type="radio"]').forEach(input => {
      const parentLabel = input.closest('label');
      const text = parentLabel ? parentLabel.textContent : '';
      if (currentMapMode === 'satellite' && text.includes('위성')) input.checked = true;
      else if (currentMapMode === 'osm' && text.includes('일반')) input.checked = true;
    });
  } catch (_) {}
}

function updateMapModeUI() {
  const isSat = (currentMapMode === 'satellite');
  const pairs = [
    ['mapModeToggleLabel', 'mapModeToggleIcon'],
    ['floatingMapModeLabel', 'floatingMapModeIcon'],
    ['mNavMapModeLabel', 'mNavMapModeIcon']
  ];
  pairs.forEach(([lId, iId]) => {
    const lEl = document.getElementById(lId);
    const iEl = document.getElementById(iId);
    if (lEl) lEl.textContent = isSat ? '위성뷰' : '일반 지도';
    if (iEl) iEl.className = isSat ? 'fa-solid fa-satellite text-cyan-400 text-xs' : 'fa-solid fa-map text-emerald-400 text-xs';
  });
  syncLeafletLayerControlRadio();
}

function toggleMapMode(targetMode) {
  currentMapMode = targetMode || (currentMapMode === 'satellite' ? 'osm' : 'satellite');
  if (currentMapMode === 'satellite') {
    if (map.hasLayer(osmLayer)) map.removeLayer(osmLayer);
    if (!map.hasLayer(satelliteLayer)) map.addLayer(satelliteLayer);
  } else {
    if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
    if (!map.hasLayer(osmLayer)) map.addLayer(osmLayer);
  }
  try { localStorage.setItem('yacht_game_map_mode', currentMapMode); } catch (_) {}
  updateMapModeUI();
}

map.on('baselayerchange', (e) => {
  currentMapMode = (e.name && e.name.includes('위성')) ? 'satellite' : 'osm';
  try { localStorage.setItem('yacht_game_map_mode', currentMapMode); } catch (_) {}
  updateMapModeUI();
});

if (currentMapMode === 'osm') {
  if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
  if (!map.hasLayer(osmLayer)) map.addLayer(osmLayer);
}
updateMapModeUI();

// Fixed Buoy Marks, Start/Finish Gate, Course Guide & Shore Hazard Zones
let markMarkers = {};
let finishLinePolyline = null;
let courseGuidePolyline = null;
let landHazardLayers = [];

function isMarkDraggable() {
  if (typeof hasAdminAccess === 'function' && !hasAdminAccess()) return false;
  if (typeof currentGameStatus !== 'undefined' && (currentGameStatus === 'COUNTDOWN_30S' || currentGameStatus === 'RACING')) return false;
  return true;
}

function updateMarksDraggableState() {
  const canDrag = isMarkDraggable();
  Object.keys(markMarkers).forEach(id => {
    const marker = markMarkers[id];
    if (!marker) return;
    if (marker.dragging) {
      if (canDrag) marker.dragging.enable();
      else marker.dragging.disable();
    }
    const el = marker.getElement();
    if (el) {
      const containerDiv = el.querySelector('div');
      if (containerDiv) {
        const markTitle = (PLUS_MARKS[id] && PLUS_MARKS[id].title) || id.toUpperCase();
        containerDiv.classList.toggle('cursor-grab', canDrag);
        containerDiv.classList.toggle('cursor-default', !canDrag);
        containerDiv.title = canDrag
          ? `마우스로 드래그하여 ${markTitle} 위치를 이동할 수 있습니다`
          : `${markTitle} (대기/정지 상태의 운영자 모드에서만 이동 가능)`;
      }
    }
  });
}

function normalizeDeg(deg) {
  return ((Number(deg) % 360) + 360) % 360;
}

function getHorizontalMapRotationDeg() {
  return Math.round(normalizeDeg(270 - (TRUE_WIND_FROM || 317))) % 360;
}

function getVerticalMapRotationDeg() {
  return Math.round(normalizeDeg(360 - (TRUE_WIND_FROM || 317))) % 360;
}

function updateMapRotationPresetButtons() {
  const cur = Math.round(normalizeDeg(mapRotationDeg)) % 360;
  const hDeg = getHorizontalMapRotationDeg();
  const vDeg = getVerticalMapRotationDeg();
  const angleDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  const presets = [
    { id: 'btnMapRotHoriz', active: angleDiff(cur, hDeg) <= 2 },
    { id: 'btnMapRotVert', active: angleDiff(cur, vDeg) <= 2 },
    { id: 'btnMapRotNorth', active: angleDiff(cur, 0) <= 2 }
  ];
  presets.forEach(({ id, active }) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.className = active
      ? 'px-1 py-0.5 rounded bg-cyan-950/90 text-cyan-200 border border-cyan-400 text-[10px] font-black transition cursor-pointer shadow'
      : 'px-1 py-0.5 rounded bg-slate-800/80 hover:bg-cyan-900/70 text-slate-200 border border-slate-600/70 text-[10px] font-bold transition cursor-pointer';
  });
}

function setMapRotation(deg, options = {}) {
  const nextDeg = Math.round(normalizeDeg(deg) * 10) / 10;
  const wasRotated = (mapRotationDeg % 360) !== 0;
  const willBeRotated = (nextDeg % 360) !== 0;
  mapRotationDeg = nextDeg;

  const viewport = (typeof document !== 'undefined') ? document.getElementById('mapViewport') : null;
  const rose = (typeof document !== 'undefined') ? document.getElementById('windCompassRose') : null;

  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('map-is-rotated', willBeRotated);
  }
  if (viewport) {
    viewport.classList.toggle('is-map-rotated', willBeRotated);
    viewport.style.setProperty('--map-rot', `${mapRotationDeg}deg`);
  }
  if (wasRotated !== willBeRotated) {
    syncRotatedMapSize(true);
  }
  if (rose) {
    rose.style.transition = 'none';
    rose.style.transform = `rotate(${mapRotationDeg}deg)`;
  }

  updateWindHudDisplay();
  updateMapRotationPresetButtons();

  if (options.persist !== false) {
    try { localStorage.setItem('swlc_map_rotation_deg', String(mapRotationDeg)); } catch (_) {}
  }
}

function setMapRotationPreset(preset) {
  if (preset === 'horizontal') {
    setMapRotation(getHorizontalMapRotationDeg(), { animate: true, persist: true });
  } else if (preset === 'vertical') {
    setMapRotation(getVerticalMapRotationDeg(), { animate: true, persist: true });
  } else {
    setMapRotation(0, { animate: true, persist: true });
  }
}

function initWindCompassDrag() {
  if (typeof document === 'undefined') return;
  const dial = document.getElementById('windCompassDial');
  if (!dial) return;

  let dragStartPointerAngle = 0;
  let dragStartMapRot = 0;

  const getPointerAngle = (clientX, clientY) => {
    const rect = dial.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return (Math.atan2(clientX - cx, -(clientY - cy)) * 180) / Math.PI;
  };

  dial.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    isDraggingCompass = true;
    dragStartPointerAngle = getPointerAngle(e.clientX, e.clientY);
    dragStartMapRot = mapRotationDeg;
    if (dial.setPointerCapture) {
      try { dial.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });

  dial.addEventListener('pointermove', (e) => {
    if (!isDraggingCompass) return;
    e.preventDefault();
    const curAngle = getPointerAngle(e.clientX, e.clientY);
    const delta = ((curAngle - dragStartPointerAngle + 540) % 360) - 180;
    setMapRotation(dragStartMapRot + delta, { animate: false, persist: false });
  });

  const finishDrag = () => {
    if (!isDraggingCompass) return;
    isDraggingCompass = false;
    setMapRotation(mapRotationDeg, { animate: false, persist: true });
  };

  dial.addEventListener('pointerup', finishDrag);
  dial.addEventListener('pointercancel', finishDrag);

  dial.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const step = e.deltaY < 0 ? 5 : -5;
    setMapRotation(mapRotationDeg + step, { animate: false, persist: true });
  }, { passive: false });

  dial.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setMapRotationPreset('north');
  });
}

function updateFixedMark(id, lat, lon, title, color) {
  const canDrag = isMarkDraggable();
  const cursorClass = canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default';
  const iconHtml = `
    <div class="flex flex-col items-center justify-end ${cursorClass} select-none map-upright-bottom" style="width: 140px; height: 75px; pointer-events: auto;">
      <div class="px-2.5 py-0.5 rounded-full text-[10px] font-black border-2 text-white shadow-2xl whitespace-nowrap flex items-center space-x-1 mb-1 overlay-text-shadow" style="background-color: rgba(2, 6, 23, 0.52); border-color:${color}; box-shadow: 0 0 12px ${color}80;">
        <span>${title}</span>
      </div>
      <div class="relative flex items-center justify-center">
        <svg width="22" height="32" viewBox="0 0 24 34" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 2px 6px rgba(0,0,0,0.85));">
          <path d="M12 0C5.37 0 0 5.37 0 12C0 21 12 34 12 34C12 34 24 21 24 12C24 5.37 18.63 0 12 0Z" fill="${color}"/>
          <circle cx="12" cy="12" r="7.5" fill="#0f172a" stroke="#ffffff" stroke-width="1.5"/>
          <circle cx="12" cy="12" r="3.5" fill="${color}"/>
          <line x1="12" y1="4" x2="12" y2="0" stroke="#ffffff" stroke-width="1.5"/>
        </svg>
        <span class="absolute -bottom-1 w-2.5 h-2.5 rounded-full opacity-80" style="background-color: ${color};"></span>
        <span class="absolute -bottom-0.5 w-1.5 h-1.5 rounded-full" style="background-color: #ffffff;"></span>
      </div>
    </div>
  `;

  const iconKey = `${title}|${color}|${canDrag}`;

  if (!markMarkers[id]) {
    const icon = L.divIcon({ html: iconHtml, className: '', iconSize: [140, 75], iconAnchor: [70, 75] });
    const marker = L.marker([lat, lon], { icon, draggable: canDrag, zIndexOffset: 800 }).addTo(map);
    marker._lastIconKey = iconKey;
    marker.on('dragend', () => {
      if (!isMarkDraggable()) return;
      const pos = marker.getLatLng();
      if (PLUS_MARKS[id]) {
        PLUS_MARKS[id].lat = pos.lat;
        PLUS_MARKS[id].lon = pos.lng;
      }
      recomputeWindVectors();
      renderMarks(PLUS_MARKS);
      drawGameCourseGuideLine();
      fetch('/api/marks', {
        method: 'POST',
        headers: typeof getAdminHeaders === 'function' ? getAdminHeaders() : { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markKey: id, lat: pos.lat, lon: pos.lng })
      }).then(async (r) => {
        if (r.status === 403 && typeof handleAdminForbiddenResponse === 'function') {
          handleAdminForbiddenResponse(await r.json().catch(() => ({})));
        }
      }).catch(() => {});
    });
    markMarkers[id] = marker;
  } else {
    const prevLatLng = typeof markMarkers[id].getLatLng === 'function' ? markMarkers[id].getLatLng() : null;
    if (!prevLatLng || Math.abs(prevLatLng.lat - lat) > 1e-7 || Math.abs(prevLatLng.lng - lon) > 1e-7) {
      markMarkers[id].setLatLng([lat, lon]);
    }
    if (markMarkers[id].dragging) {
      if (canDrag) markMarkers[id].dragging.enable();
      else markMarkers[id].dragging.disable();
    }
    if (markMarkers[id]._lastIconKey !== iconKey) {
      const el = markMarkers[id].getElement();
      if (el) el.innerHTML = iconHtml;
      else markMarkers[id].setIcon(L.divIcon({ html: iconHtml, className: '', iconSize: [140, 75], iconAnchor: [70, 75] }));
      markMarkers[id]._lastIconKey = iconKey;
    }
  }
}

function renderMarks(marksData) {
  const source = marksData || PLUS_MARKS;
  for (const key of ['rc', 'pin', 'mark1', 'mark2', 'mark4']) {
    const m = source[key] || PLUS_MARKS[key];
    if (!m) continue;
    if (PLUS_MARKS[key]) {
      PLUS_MARKS[key].lat = m.lat;
      PLUS_MARKS[key].lon = m.lon;
      if (m.name || m.title) PLUS_MARKS[key].title = m.name || m.title;
    }
    updateFixedMark(key, m.lat, m.lon, m.name || m.title || key, m.color || '#fbbf24');
  }

  const rc = PLUS_MARKS.rc;
  const pin = PLUS_MARKS.pin;
  if (!finishLinePolyline) {
    finishLinePolyline = L.polyline([[rc.lat, rc.lon], [pin.lat, pin.lon]], {
      color: '#22c55e',
      weight: 1.8,
      className: 'finish-line-glow'
    }).addTo(map);
    finishLinePolyline.bindTooltip('🏁 START / FINISH GATE (RC 본부선 ↔ End Mark)', {
      direction: 'top',
      sticky: true,
      className: 'bg-slate-950/70 text-emerald-300 font-black border border-emerald-500/60 text-xs px-2.5 py-1 rounded shadow-2xl overlay-text-shadow'
    });
  } else {
    finishLinePolyline.setLatLngs([[rc.lat, rc.lon], [pin.lat, pin.lon]]);
  }
}

function drawGameCourseGuideLine(courseType) {
  const activeCourse = courseType || (typeof currentGameCourseType !== 'undefined' ? currentGameCourseType : 'L1');
  const rc = PLUS_MARKS.rc;
  const pin = PLUS_MARKS.pin;
  const m1 = PLUS_MARKS.mark1;
  const m2 = PLUS_MARKS.mark2;
  const m4 = PLUS_MARKS.mark4;
  const startMid = [(rc.lat + pin.lat) / 2, (rc.lon + pin.lon) / 2];

  const rcOut = [
    rc.lat + (rc.lat - pin.lat) * 0.28,
    rc.lon + (rc.lon - pin.lon) * 0.28
  ];

  const path = (activeCourse === 'L2')
    ? [startMid, [m1.lat, m1.lon], [m2.lat, m2.lon], [m4.lat, m4.lon], rcOut, [m1.lat, m1.lon], [m2.lat, m2.lon], [m4.lat, m4.lon], rcOut, [m1.lat, m1.lon], [m2.lat, m2.lon], startMid]
    : [startMid, [m1.lat, m1.lon], [m2.lat, m2.lon], [m4.lat, m4.lon], rcOut, [m1.lat, m1.lon], [m2.lat, m2.lon], startMid];

  if (!courseGuidePolyline) {
    courseGuidePolyline = L.polyline(path, {
      color: '#ec4899',
      weight: 1.4,
      dashArray: '4, 6',
      opacity: 0.60
    }).addTo(map);
  } else {
    courseGuidePolyline.setLatLngs(path);
  }
}

function renderLandHazardZones() {
  landHazardLayers.forEach(l => map.removeLayer(l));
  landHazardLayers = [];
  if (!window.HanRiverShore || !Array.isArray(window.HanRiverShore.LAND_STRUCTURES)) return;

  window.HanRiverShore.LAND_STRUCTURES.forEach(struct => {
    const poly = L.polygon(struct.points, {
      color: '#f59e0b',
      weight: 1.0,
      fillColor: '#b45309',
      fillOpacity: 0.22,
      dashArray: '3, 4'
    }).addTo(map);

    poly.bindTooltip(`⚠️ ${struct.name} (안전 이격 구역)`, {
      sticky: true,
      className: 'bg-slate-950/70 text-amber-300 font-bold border border-amber-500/60 text-xs px-2 py-0.5 rounded shadow-xl overlay-text-shadow'
    });
    landHazardLayers.push(poly);
  });
}

recomputeWindVectors();
L.control.zoom({ position: 'bottomright' }).addTo(map);

// ========================================================
// WINDY.COM-STYLE ANIMATED WIND FLOW LAYER
// Renders faint streamlet arrows on river surface flowing along TRUE_WIND_FROM & TRUE_WIND_SPEED
// ========================================================
let windCanvas = null;
let windCtx = null;
const WIND_PARTICLE_COUNT = 95;
const WIND_CANVAS_SCALE = 0.5;
const windParticles = [];
let lastWindFrameMs = 0;

function initWindStreamLayer() {
  if (typeof document === 'undefined' || !map || !map.createPane) return;

  map.createPane('windStreamPane');
  const windStreamPane = map.getPane('windStreamPane');
  if (!windStreamPane) return;

  windStreamPane.style.zIndex = 350; // Above satellite/OSM tiles (200), below lines/vessels (400/600) and bridges (640)
  windStreamPane.style.pointerEvents = 'none';

  windCanvas = document.createElement('canvas');
  windCanvas.id = 'windStreamCanvas';
  windCanvas.style.position = 'absolute';
  windCanvas.style.top = '0';
  windCanvas.style.left = '0';
  windCanvas.style.pointerEvents = 'none';
  windStreamPane.appendChild(windCanvas);
  windCtx = (windCanvas.getContext && typeof windCanvas.getContext === 'function')
    ? windCanvas.getContext('2d')
    : null;
  if (!windCtx || !map.on) return;

  function syncWindCanvasSize() {
    if (!map || !windCanvas || !windCtx) return;
    const size = map.getSize();
    if (!size || size.x === 0) return;
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    if (L.DomUtil && L.DomUtil.setPosition) {
      L.DomUtil.setPosition(windCanvas, topLeft);
    }
    windCanvas.style.width = `${size.x}px`;
    windCanvas.style.height = `${size.y}px`;
    const targetW = Math.max(1, Math.round(size.x * WIND_CANVAS_SCALE));
    const targetH = Math.max(1, Math.round(size.y * WIND_CANVAS_SCALE));
    if (windCanvas.width !== targetW || windCanvas.height !== targetH) {
      windCanvas.width = targetW;
      windCanvas.height = targetH;
    }
    if (typeof windCtx.setTransform === 'function') {
      windCtx.setTransform(WIND_CANVAS_SCALE, 0, 0, WIND_CANVAS_SCALE, 0, 0);
    }
  }

  function resetWindParticle(p, isInitial) {
    if (!map || !map.getBounds) return;
    const bounds = map.getBounds();
    const south = bounds.getSouth();
    const north = bounds.getNorth();
    const west = bounds.getWest();
    const east = bounds.getEast();
    const latPad = (north - south) * 0.18;
    const lonPad = (east - west) * 0.18;

    p.lat = (south - latPad) + Math.random() * ((north + latPad) - (south - latPad));
    p.lon = (west - lonPad) + Math.random() * ((east + lonPad) - (west - lonPad));
    p.maxAge = 65 + Math.floor(Math.random() * 55);
    p.age = isInitial ? Math.floor(Math.random() * p.maxAge) : 0;
    p.speedMult = 0.82 + Math.random() * 0.36;
    p.lengthPx = 36 + Math.random() * 20;
    p.lineWidth = 2.6 + Math.random() * 1.1;
  }

  map.on('move', syncWindCanvasSize);
  map.on('zoom', syncWindCanvasSize);
  map.on('resize', syncWindCanvasSize);
  map.on('viewreset', syncWindCanvasSize);
  syncWindCanvasSize();

  for (let i = 0; i < WIND_PARTICLE_COUNT; i++) {
    const p = {};
    resetWindParticle(p, true);
    windParticles.push(p);
  }

  function animateWindStream(ts) {
    if (!windCtx || !windCanvas || windCanvas.width === 0) {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(animateWindStream);
      return;
    }

    const nowTs = (typeof ts === 'number') ? ts : Date.now();
    if (nowTs - lastWindFrameMs < 42) {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(animateWindStream);
      return;
    }
    lastWindFrameMs = nowTs;

    const logicalW = windCanvas.width / WIND_CANVAS_SCALE;
    const logicalH = windCanvas.height / WIND_CANVAS_SCALE;
    if (typeof windCtx.setTransform === 'function') {
      windCtx.setTransform(WIND_CANVAS_SCALE, 0, 0, WIND_CANVAS_SCALE, 0, 0);
    }
    windCtx.clearRect(0, 0, logicalW, logicalH);

    const flowDeg = ((TRUE_WIND_FROM || 317.0) + 180) % 360;
    const flowRad = flowDeg * Math.PI / 180;
    const flowSin = Math.sin(flowRad);
    const flowCos = Math.cos(flowRad);

    const wsKts = Math.max(4.0, Math.min(25.0, TRUE_WIND_SPEED || 12.0));
    const baseStepM = (wsKts * 0.514444 * 0.05) * 1.8;

    const screenVx = flowSin;
    const screenVy = -flowCos;
    const headAngle = Math.atan2(screenVy, screenVx);

    for (let i = 0; i < windParticles.length; i++) {
      const p = windParticles[i];
      const stepM = baseStepM * p.speedMult;
      p.lat += (stepM * flowCos) / 111000;
      p.lon += (stepM * flowSin) / (111000 * 0.7927);
      p.age++;

      if (p.age >= p.maxAge) {
        resetWindParticle(p, false);
        continue;
      }

      const ptHead = map.latLngToContainerPoint([p.lat, p.lon]);
      if (ptHead.x < -60 || ptHead.x > logicalW + 60 || ptHead.y < -60 || ptHead.y > logicalH + 60) {
        resetWindParticle(p, false);
        continue;
      }

      const u = p.age / p.maxAge;
      const dissolveAlpha = Math.sin(Math.PI * u) * 0.34;
      if (dissolveAlpha <= 0.015) continue;

      const tailX = ptHead.x - screenVx * p.lengthPx;
      const tailY = ptHead.y - screenVy * p.lengthPx;

      const grad = windCtx.createLinearGradient(tailX, tailY, ptHead.x, ptHead.y);
      grad.addColorStop(0, 'rgba(186, 230, 253, 0)');
      grad.addColorStop(0.55, `rgba(186, 230, 253, ${dissolveAlpha * 0.72})`);
      grad.addColorStop(1, `rgba(224, 242, 254, ${dissolveAlpha})`);

      windCtx.strokeStyle = grad;
      windCtx.lineWidth = p.lineWidth;
      windCtx.lineCap = 'round';
      windCtx.lineJoin = 'round';
      windCtx.beginPath();
      windCtx.moveTo(tailX, tailY);
      windCtx.lineTo(ptHead.x, ptHead.y);
      windCtx.stroke();

      const arrowLen = 10.5;
      const arrowAngle = 0.48;
      const leftX = ptHead.x - arrowLen * Math.cos(headAngle - arrowAngle);
      const leftY = ptHead.y - arrowLen * Math.sin(headAngle - arrowAngle);
      const rightX = ptHead.x - arrowLen * Math.cos(headAngle + arrowAngle);
      const rightY = ptHead.y - arrowLen * Math.sin(headAngle + arrowAngle);

      windCtx.strokeStyle = `rgba(240, 249, 255, ${dissolveAlpha})`;
      windCtx.lineWidth = Math.max(2.2, p.lineWidth * 0.95);
      windCtx.lineCap = 'round';
      windCtx.lineJoin = 'round';
      windCtx.beginPath();
      windCtx.moveTo(leftX, leftY);
      windCtx.lineTo(ptHead.x, ptHead.y);
      windCtx.lineTo(rightX, rightY);
      windCtx.stroke();
    }

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(animateWindStream);
    }
  }

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(animateWindStream);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => syncRotatedMapSize(true));
}
initWindStreamLayer();
initWindCompassDrag();
setMapRotation(mapRotationDeg, { animate: false, persist: false });
