// ----------------------------------------------------
// 2. Game Boat, Hangang Bus, Trails, Clock & Leaderboard Rendering
// ----------------------------------------------------
let gameEngineState = null;
let gamePlayerMarkers = {};
let gamePlayerTrails = {};
let hangangBusMarkers = {};
let hangangBusDangerZones = {};
let isFullTrailMode = false;
const gamePlayerTrailCache = new Map();
const gameBusTrailCache = new Map();
let latestRaceBriefing = null;
let currentBriefingPlayerId = null;
let briefingModalAutoOpened = false;

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let lastRenderedTimerText = '';
let lastRenderedTimerLabel = '';
let lastRenderedStartTimeText = '';
let lastRenderedClockMode = '';
let lastClockStatus = 'WAITING';

function formatGameRaceTime(seconds) {
  if (seconds === null || seconds === undefined || isNaN(seconds) || seconds === '') {
    return '--:--.-';
  }
  const totalSec = Math.max(0, parseFloat(seconds));
  const totalTenths = Math.round(totalSec * 10);
  const tenths = totalTenths % 10;
  const totalWholeSec = Math.floor(totalTenths / 10);
  const s = totalWholeSec % 60;
  const m = Math.floor((totalWholeSec % 3600) / 60);
  const h = Math.floor(totalWholeSec / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${mm}:${ss}.${tenths}`;
  }
  return `${mm}:${ss}.${tenths}`;
}

function playStartHorn() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    [260, 390].forEach(freq => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
    });
  } catch (_) {}
}

function playFinishFanfare() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    [
      { f: 523.25, start: 0.0, dur: 0.14 },
      { f: 659.25, start: 0.15, dur: 0.14 },
      { f: 783.99, start: 0.30, dur: 0.18 },
      { f: 1046.5, start: 0.50, dur: 0.75 }
    ].forEach(n => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.f, ctx.currentTime + n.start);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + n.start);
      gain.gain.exponentialRampToValueAtTime(0.28, ctx.currentTime + n.start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + n.start);
      osc.stop(ctx.currentTime + n.start + n.dur + 0.05);
    });
  } catch (_) {}
}

function triggerGameStartGunCelebration() {
  const banner = document.getElementById('startCelebrationBanner');
  if (banner) {
    banner.classList.remove('hidden');
    setTimeout(() => banner.classList.add('hidden'), 4500);
  }
  const flash = document.getElementById('screenStartFlash');
  if (flash) {
    flash.classList.remove('hidden');
    flash.style.opacity = '1';
    setTimeout(() => {
      flash.style.opacity = '0';
      setTimeout(() => flash.classList.add('hidden'), 700);
    }, 800);
  }
  playStartHorn();
}

function showGameFinishBanner(data) {
  const banner = document.getElementById('finishBanner');
  if (!banner || !data) return;
  playFinishFanfare();
  if (typeof confetti === 'function') {
    confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 } });
  }
  const medal = data.rank === 1 ? '🥇' : (data.rank === 2 ? '🥈' : (data.rank === 3 ? '🥉' : '🏁'));
  const titleEl = document.getElementById('finishBannerTitle');
  const subEl = document.getElementById('finishBannerSub');
  if (titleEl) titleEl.innerHTML = `${medal} <span class="text-amber-300 font-black">${data.rank}위 골인!</span> ${data.name}`;
  if (subEl) subEl.textContent = `소요 시간: ${formatGameRaceTime(data.elapsedSeconds)} (${data.elapsedSeconds}초) • 코스: ${data.courseName || data.courseType || 'L1'}`;
  banner.classList.remove('hidden');
  banner.style.display = 'flex';
  setTimeout(() => {
    banner.classList.add('hidden');
    banner.style.display = 'none';
  }, 6000);
}

function showGamePenaltyAlert(data) {
  const banner = document.getElementById('penaltyAlertBanner');
  const textEl = document.getElementById('penaltyAlertText');
  if (!banner || !textEl || !data) return;
  textEl.innerHTML = `<span class="font-bold text-amber-300">${data.name}</span>: ${data.reason}`;
  banner.classList.remove('hidden');
  setTimeout(() => banner.classList.add('hidden'), 4500);
}

function handleGameCountdownSync(data) {
  if (!data) return;
  const sec = data.countdownSeconds !== undefined ? data.countdownSeconds : 30;
  applyGameClock({
    status: data.status || 'COUNTDOWN_30S',
    timerText: `00:${String(sec).padStart(2, '0')}`,
    timerLabel: '게임 스타트 카운트다운 (30초)',
    startTimeText: '--:--:--'
  });
}

function applyGameClock({ status, timerText, timerLabel, startTimeText }) {
  const timerLed = document.getElementById('raceTimerLed');
  const labelEl = document.getElementById('timerLabel');
  const timerBox = document.getElementById('timerBoxContainer');
  const startTimeLed = document.getElementById('startTimeLed');

  if (startTimeLed && startTimeText && startTimeText !== lastRenderedStartTimeText) {
    startTimeLed.textContent = startTimeText;
    lastRenderedStartTimeText = startTimeText;
  }
  if (timerLed && timerText && timerText !== lastRenderedTimerText) {
    timerLed.textContent = timerText;
    lastRenderedTimerText = timerText;
  }
  if (labelEl && timerLabel && timerLabel !== lastRenderedTimerLabel) {
    labelEl.textContent = timerLabel;
    lastRenderedTimerLabel = timerLabel;
  }

  const mode = (status === 'COUNTDOWN_30S' || status === 'COUNTDOWN_60S')
    ? 'COUNTDOWN'
    : (status === 'RACING' ? 'RACING' : 'WAITING');

  if (mode !== lastRenderedClockMode) {
    lastRenderedClockMode = mode;
    if (mode === 'COUNTDOWN') {
      if (labelEl) labelEl.className = 'text-[9px] font-black uppercase tracking-wider text-amber-400 mb-0.5';
      if (timerLed) timerLed.className = 'font-neon text-3xl md:text-4xl neon-active-amber relative tracking-widest text-center select-none';
      if (timerBox) timerBox.className = 'neon-panel-amber px-5 py-1 rounded-xl relative flex items-center justify-center min-w-[165px]';
    } else {
      if (labelEl) labelEl.className = 'text-[9px] font-black uppercase tracking-widest text-cyan-300 mb-0.5';
      if (timerLed) timerLed.className = 'font-neon text-3xl md:text-4xl neon-active-blue relative tracking-widest text-center select-none';
      if (timerBox) timerBox.className = 'neon-panel px-5 py-1 rounded-xl relative flex items-center justify-center min-w-[165px]';
    }
  }

  if (lastClockStatus === 'COUNTDOWN_30S' && status === 'RACING') {
    triggerGameStartGunCelebration();
  }
  lastClockStatus = status || lastClockStatus;
}

function hydrateDeltaTrails(entities, cacheMap, maxLen) {
  if (!Array.isArray(entities)) return;
  entities.forEach(ent => {
    if (!ent || !ent.id) return;
    if (Array.isArray(ent.trail)) {
      cacheMap.set(ent.id, ent.trail.slice(-maxLen));
      return;
    }
    let cached = (ent.trailLength === 0) ? [] : (cacheMap.get(ent.id) || []);
    if (ent.lastTrailPoint) {
      const lp = cached[cached.length - 1];
      const np = ent.lastTrailPoint;
      if (!lp || lp.time !== np.time || lp.lat !== np.lat || lp.lon !== np.lon) {
        cached = cached.concat([np]);
        if (cached.length > maxLen) cached = cached.slice(-maxLen);
      }
    }
    cacheMap.set(ent.id, cached);
    ent.trail = cached;
  });
}

function getGameBoatSvg(p) {
  const color = p.color || '#00f0ff';
  const heading = p.heading || 0;
  const isGennaker = !!p.isGennakerHoisted;
  const mainSheet = Math.max(8, Math.min(80, p.mainSheetAngle !== undefined ? p.mainSheetAngle : 25));
  const jibSheet = Math.max(8, Math.min(70, p.jibSheetAngle !== undefined ? p.jibSheetAngle : 25));
  const rudderAngle = Math.max(-35, Math.min(35, p.rudderAngle !== undefined ? p.rudderAngle : 0));

  const twd = (gameEngineState && gameEngineState.wind) ? gameEngineState.wind.direction : TRUE_WIND_FROM;
  const relWind = ((twd - heading + 540) % 360) - 180;
  const sailSide = relWind < 0 ? 1 : -1;

  const boomRad = sailSide * (mainSheet * Math.PI / 180);
  const boomX = 18 + Math.sin(boomRad) * 22;
  const boomY = 16 + Math.cos(boomRad) * 22;
  const bellyX = 18 + Math.sin(boomRad * 0.55) * 12 + sailSide * 2.2;
  const bellyY = 16 + Math.cos(boomRad * 0.55) * 12;

  const jibRad = sailSide * (jibSheet * Math.PI / 180);
  const jibClewX = 18 + Math.sin(jibRad) * 13;
  const jibClewY = 4 + Math.cos(jibRad) * 13;

  const rudRad = rudderAngle * Math.PI / 180;
  const rudX = 18 + Math.sin(rudRad) * 8.5;
  const rudY = 43 + Math.cos(rudRad) * 8.5;

  let gennakerHtml = '';
  if (isGennaker) {
    const genGradId = `genGrad_${String(p.id).replace(/[^a-zA-Z0-9]/g, '_')}`;
    const genClewX = 18 + sailSide * 18;
    const genClewY = 11;
    gennakerHtml = `
      <defs>
        <linearGradient id="${genGradId}" x1="${sailSide > 0 ? '0%' : '100%'}" y1="0%" x2="${sailSide > 0 ? '100%' : '0%'}" y2="100%">
          <stop offset="0%" stop-color="#ff007f" />
          <stop offset="50%" stop-color="#ffaa00" />
          <stop offset="100%" stop-color="#00f0ff" />
        </linearGradient>
      </defs>
      <line x1="18" y1="4" x2="18" y2="-4" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="18" cy="-4" r="1.4" fill="#38bdf8"/>
      <path d="M 18,-4 C ${18 + sailSide * 16},-8 ${18 + sailSide * 26},3 ${genClewX},${genClewY} C ${18 + sailSide * 12},16 18,15 18,15 Z"
            fill="url(#${genGradId})" stroke="#ffffff" stroke-width="1.2"
            style="filter: drop-shadow(${sailSide * 2}px 2px 4px rgba(0,0,0,0.6));" />
      <path d="M 18,-4 Q ${18 + sailSide * 12},4 ${genClewX},${genClewY}" stroke="rgba(255,255,255,0.9)" stroke-width="1.0" stroke-dasharray="2.5, 2" fill="none"/>
    `;
  }

  const isInNoGo = (Math.abs(relWind) < 45.0) || !!p.isLuffing;
  const isGhost = !!p.isDemoGhost;
  const isHero = !!p.isDemoHero;
  const svgOpacityStyle = isGhost ? 'overflow: visible; opacity: 0.56;' : 'overflow: visible;';
  const hullFillOpacity = isGhost ? '0.68' : '1.0';
  const hullStrokeColor = isGhost ? color : '#ffffff';
  const hullStrokeDash = isGhost ? 'stroke-dasharray="3.5, 2.5" stroke-width="1.9"' : 'stroke-width="1.4"';
  const sailStrokeDash = isGhost ? 'stroke-dasharray="3, 2"' : '';
  const sailFillColor = isGhost ? 'rgba(226,232,240,0.42)' : 'rgba(255,255,255,0.95)';
  const jibFillColor = isGhost ? 'rgba(226,232,240,0.40)' : 'rgba(255,255,255,0.96)';
  const hullShadow = isGhost
    ? `drop-shadow(0 0 4px ${color}66)`
    : (isHero ? `drop-shadow(0 0 9px ${color})` : `drop-shadow(0 0 6px ${color}80)`);

  return `
    <div class="yacht-marker-container flex items-center justify-center pointer-events-auto" style="transform: rotate(${heading}deg); width:36px; height:54px; overflow: visible;">
      <svg width="36" height="54" viewBox="0 0 36 54" fill="none" xmlns="http://www.w3.org/2000/svg" style="${svgOpacityStyle}" overflow="visible">
        <path d="M 18,3 L 7.05,-23.42 A 28.6 28.6 0 0 1 28.95,-23.42 Z"
              fill="${isInNoGo ? 'rgba(244,63,94,0.36)' : 'rgba(244,63,94,0.18)'}"
              stroke="${isInNoGo ? '#f43f5e' : 'rgba(244,63,94,0.65)'}"
              stroke-width="0.9" stroke-dasharray="2.5, 1.5" />
        <path d="M 18 3 C 27 10, 28 36, 25 43 L 11 43 C 8 36, 9 10, 18 3 Z"
              fill="${color}" fill-opacity="${hullFillOpacity}" stroke="${hullStrokeColor}" ${hullStrokeDash} style="filter: ${hullShadow};"/>
        <path d="M 14 27 L 22 27 L 21 41 L 15 41 Z" fill="#0f172a" opacity="${isGhost ? '0.45' : '0.85'}" />
        ${isGennaker ? '' : `<path d="M 18 4 Q ${18 + sailSide * 5} 9 ${jibClewX} ${jibClewY} L 18 16 Z" fill="${jibFillColor}" stroke="${isGhost ? color : '#38bdf8'}" stroke-width="0.9" ${sailStrokeDash} />`}
        <path d="M 18 16 Q ${bellyX} ${bellyY} ${boomX} ${boomY} L 18 36 Z" fill="${sailFillColor}" stroke="${color}" stroke-width="1.1" ${sailStrokeDash} />
        <line x1="18" y1="16" x2="${boomX}" y2="${boomY}" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" ${sailStrokeDash} />
        <circle cx="18" cy="16" r="2.0" fill="#ffffff" stroke="#0f172a" stroke-width="0.9" />
        <line x1="18" y1="43" x2="${rudX}" y2="${rudY}" stroke="#38bdf8" stroke-width="2.8" stroke-linecap="round" />
        <circle cx="18" cy="43" r="1.6" fill="#ffffff" stroke="#0f172a" stroke-width="0.7" />
        ${gennakerHtml}
      </svg>
    </div>
  `;
}

function getGameBoatMarkerHtml(p) {
  const speedKnots = (p.speedKnots !== undefined ? p.speedKnots : 0.0);
  const speedStr = `${speedKnots.toFixed(1)}kts`;
  let badgeHtml = '';
  const posLabel = p.pointOfSail || '풍상';
  const namePrefix = p.isDemoHero ? '📱 ' : '';
  let labelText = `${namePrefix}${p.name}-${posLabel}-${speedStr}`;
  let borderColor = p.color || '#38bdf8';
  const dotColor = p.color || '#38bdf8';
  const pillExtraStyle = p.isDemoGhost
    ? 'opacity: 0.78; border-style: dashed; background-color: rgba(2, 6, 23, 0.56);'
    : (p.isDemoHero ? 'box-shadow: 0 0 10px rgba(34, 211, 238, 0.55); background-color: rgba(8, 51, 68, 0.68);' : 'background-color: rgba(2, 6, 23, 0.52);');

  if (p.finishRank) {
    badgeHtml = `<div class="absolute -top-11 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-lg bg-emerald-900/75 border border-white/60 text-[10px] font-black text-white whitespace-nowrap shadow-xl overlay-text-shadow flex items-center space-x-1 z-50 pointer-events-none"><span>🏁</span><span>${p.finishRank}위 골인 (${p.elapsedSeconds}s)</span></div>`;
    labelText = `${p.name}-🏆${p.finishRank}위(${speedStr})`;
    borderColor = '#10b981';
  } else if (p.isOcs) {
    badgeHtml = `<div class="absolute -top-12 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-red-700/75 via-rose-700/75 to-amber-700/75 border-2 border-white/70 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none"><span class="text-xs">⚠️</span><span>OCS 반칙! (출발선 후방 복귀)</span></div>`;
    labelText = `${p.name}-⚠️OCS(${speedStr})`;
    borderColor = '#ef4444';
  } else if (p.isPenalized) {
    const targetDeg = p.penaltyTargetDeg || 360;
    const degRemaining = Math.max(0, Math.round(targetDeg - (p.penaltyRotatedDeg || 0)));
    badgeHtml = `<div class="absolute -top-12 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-amber-800/75 via-orange-800/75 to-red-800/75 border-2 border-amber-300/70 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none"><span class="text-xs">⚠️</span><span>${targetDeg}° 벌칙 회항 (${degRemaining}° 남음)</span></div>`;
    labelText = `${p.name}-⚠️${targetDeg}°(${degRemaining}°)-${speedStr}`;
    borderColor = '#f59e0b';
  } else if (p.isDraggedByBus) {
    const remSec = (p.draggedRemainingSec !== undefined ? p.draggedRemainingSec : 5.0).toFixed(1);
    badgeHtml = `<div class="absolute -top-12 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-purple-800/75 via-indigo-800/75 to-rose-800/75 border-2 border-purple-300/70 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none"><span class="text-xs">🚌</span><span>한강버스 흡입! (${remSec}s)</span></div>`;
    labelText = `${p.name}-🚌버스흡입(${speedStr})`;
    borderColor = '#a855f7';
  } else if (p.inNoGo) {
    if (speedKnots <= 0.05) {
      badgeHtml = `<div class="absolute -top-12 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-red-800/75 via-rose-800/75 to-slate-900/75 border-2 border-rose-400/70 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none"><span class="text-xs">🚫</span><span>노고존 정지 (0.0kts)</span></div>`;
      labelText = `${p.name}-🚫노고존(0.0k)`;
      borderColor = '#f43f5e';
    } else {
      const remSec = Math.max(0, 5.0 - (p.noGoTimeSec || 0)).toFixed(1);
      badgeHtml = `<div class="absolute -top-12 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-amber-800/75 to-rose-800/75 border-2 border-amber-300/70 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none"><span class="text-xs">⚠️</span><span>노고존 감속 (${remSec}s)</span></div>`;
      labelText = `${p.name}-⚠️노고존-${speedStr}`;
      borderColor = '#f59e0b';
    }
  }

  return `
    <div class="relative flex items-center justify-center pointer-events-auto cursor-pointer" onclick="inspectGamePlayer('${p.id}')">
      ${getGameBoatSvg(p)}
      <div class="absolute inset-0 pointer-events-none map-upright-center">
        ${badgeHtml}
        <div class="absolute left-6 -top-3 px-2 py-0.5 rounded-full border text-[10px] font-extrabold text-white whitespace-nowrap shadow-xl flex items-center space-x-1.5 z-40 pointer-events-none overlay-text-shadow" style="border-color: ${borderColor}; ${pillExtraStyle}">
          <span class="w-2 h-2 rounded-full" style="background-color: ${dotColor};"></span>
          <span class="text-white font-extrabold tracking-tight">${labelText}</span>
        </div>
      </div>
    </div>
  `;
}

function getHangangBusIconMetrics() {
  const z = (typeof map !== 'undefined' && map && typeof map.getZoom === 'function') ? map.getZoom() : 16;
  const scale = Math.max(0.45, Math.min(2.0, Math.pow(2, z - 16)));
  const width = Math.round(36 * scale);
  const height = Math.round(66 * scale);
  return {
    width,
    height,
    anchorX: Math.round(width / 2),
    anchorY: Math.round(height / 2)
  };
}

function getHangangBusSvg(bus, width = 36, height = 66) {
  const heading = bus.heading || 0;
  return `
    <div class="hangang-bus-container flex items-center justify-center pointer-events-auto" style="transform: rotate(${heading}deg); width:${width}px; height:${height}px; overflow: visible;">
      <svg width="${width}" height="${height}" viewBox="0 0 72 135" fill="none" xmlns="http://www.w3.org/2000/svg" style="overflow: visible;" overflow="visible">
        <path d="M 12 125 C 6 150 -2 175 -14 200 M 24 125 C 18 150 10 175 2 200" stroke="rgba(255,255,255,0.75)" stroke-width="3.0" stroke-linecap="round" stroke-dasharray="5, 3" />
        <path d="M 60 125 C 66 150 74 175 86 200 M 48 125 C 54 150 62 175 70 200" stroke="rgba(255,255,255,0.75)" stroke-width="3.0" stroke-linecap="round" stroke-dasharray="5, 3" />
        <path d="M 36 122 L 36 185" stroke="rgba(56,189,248,0.75)" stroke-width="4.0" stroke-linecap="round" stroke-dasharray="4, 4" />
        <path d="M 18 10 C 23 25, 25 110, 24 124 L 12 124 C 11 110, 13 25, 18 10 Z" fill="#003da5" stroke="#ffffff" stroke-width="1.2" />
        <path d="M 54 10 C 49 25, 47 110, 48 124 L 60 124 C 61 110, 59 25, 54 10 Z" fill="#003da5" stroke="#ffffff" stroke-width="1.2" />
        <path d="M 18 20 C 18 13, 54 13, 54 20 L 56 118 C 56 122, 16 122, 16 118 Z" fill="#ffffff" stroke="#003da5" stroke-width="1.5" style="filter: drop-shadow(0 4px 10px rgba(0,0,0,0.6));" />
        <path d="M 22 22 C 25 17, 47 17, 50 22 L 52 35 L 20 35 Z" fill="#0f172a" stroke="#00e5ff" stroke-width="1.1" />
        <path d="M 24 24 C 28 20, 44 20, 48 24 L 49 32 L 23 32 Z" fill="#38bdf8" opacity="0.75" />
        <rect x="17" y="37" width="38" height="3" fill="#003da5" />
        <rect x="17" y="41" width="38" height="1.8" fill="#00e5ff" />
        <rect x="18" y="46" width="6" height="56" rx="2" fill="#0f172a" stroke="#00e5ff" stroke-width="0.8" />
        <rect x="48" y="46" width="6" height="56" rx="2" fill="#0f172a" stroke="#00e5ff" stroke-width="0.8" />
        <rect x="27" y="46" width="18" height="54" rx="4" fill="#f1f5f9" stroke="#94a3b8" stroke-width="1.0" />
        <text x="36" y="82" fill="#003da5" font-size="6.5" font-weight="900" text-anchor="middle">한강버스</text>
        <text x="36" y="90" fill="#0284c7" font-size="4.2" font-weight="800" text-anchor="middle">HANGANG BUS</text>
        <circle cx="16" cy="22" r="2.2" fill="#ef4444" />
        <circle cx="56" cy="22" r="2.2" fill="#22c55e" />
      </svg>
    </div>
  `;
}

function getHangangBusMarkerHtml(bus, width = 36, height = 66) {
  return `
    <div class="relative flex items-center justify-center pointer-events-auto cursor-pointer">
      ${getHangangBusSvg(bus, width, height)}
      <div class="absolute inset-0 pointer-events-none map-upright-center">
        <div class="absolute -top-10 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-xl bg-gradient-to-r from-blue-950/70 via-sky-900/70 to-indigo-950/70 border-2 border-cyan-400/75 text-[11px] font-black text-white whitespace-nowrap shadow-2xl overlay-text-shadow flex items-center space-x-1.5 z-50 pointer-events-none">
          <span class="text-xs">🚌</span>
          <span class="text-cyan-300 font-extrabold">${bus.name}</span>
          <span class="text-white">(${bus.destination}행 ${bus.speedKnots ? bus.speedKnots.toFixed(1) : '17.6'}k)</span>
        </div>
      </div>
    </div>
  `;
}

function ensureHangangBusZoomListener() {
  if (typeof map !== 'undefined' && map && typeof map.on === 'function' && !window._hangangBusZoomBound) {
    window._hangangBusZoomBound = true;
    map.on('zoomend', () => {
      if (typeof gameEngineState !== 'undefined' && gameEngineState && Array.isArray(gameEngineState.hangangBuses)) {
        renderHangangBuses(gameEngineState.hangangBuses);
      }
    });
  }
}

function renderHangangBuses(buses) {
  ensureHangangBusZoomListener();
  const activeIds = new Set(buses.filter(b => b.active).map(b => b.id));
  for (const id in hangangBusMarkers) {
    if (!activeIds.has(id)) {
      try { map.removeLayer(hangangBusMarkers[id]); } catch (_) {}
      delete hangangBusMarkers[id];
    }
  }
  for (const id in hangangBusDangerZones) {
    if (!activeIds.has(id)) {
      try { map.removeLayer(hangangBusDangerZones[id]); } catch (_) {}
      delete hangangBusDangerZones[id];
    }
  }

  const metrics = getHangangBusIconMetrics();

  buses.forEach(bus => {
    if (!bus.active) return;
    let marker = hangangBusMarkers[bus.id];
    let dangerZone = hangangBusDangerZones[bus.id];
    const dangerRadiusM = bus.dangerRadiusM || 68.0;
    const html = getHangangBusMarkerHtml(bus, metrics.width, metrics.height);

    const busKey = `${bus.name}|${bus.destination}|${Math.round(bus.heading || 0)}|${(bus.speedKnots || 17.6).toFixed(1)}|${metrics.width}x${metrics.height}`;

    if (!marker) {
      marker = L.marker([bus.lat, bus.lon], {
        icon: L.divIcon({
          html,
          className: 'hangang-bus-div-icon',
          iconSize: [metrics.width, metrics.height],
          iconAnchor: [metrics.anchorX, metrics.anchorY]
        }),
        zIndexOffset: 880
      }).addTo(map);
      marker._lastBusKey = busKey;
      marker._lastSizeKey = `${metrics.width}x${metrics.height}`;
      hangangBusMarkers[bus.id] = marker;

      dangerZone = L.circle([bus.lat, bus.lon], {
        radius: dangerRadiusM,
        color: '#a855f7',
        weight: 2,
        dashArray: '5, 5',
        fillColor: '#c084fc',
        fillOpacity: 0.14
      }).addTo(map);
      dangerZone.bindTooltip(`⚠️ ${bus.name} ${Math.round(dangerRadiusM)}m 접근 금지 구역 (항주파 흡입)`, { permanent: false, direction: 'top' });
      hangangBusDangerZones[bus.id] = dangerZone;
    } else {
      marker.setLatLng([bus.lat, bus.lon]);
      if (marker._lastBusKey !== busKey) {
        const sizeKey = `${metrics.width}x${metrics.height}`;
        const el = marker.getElement();
        if (el && marker._lastSizeKey === sizeKey) {
          el.innerHTML = html;
        } else {
          marker.setIcon(L.divIcon({
            html,
            className: 'hangang-bus-div-icon',
            iconSize: [metrics.width, metrics.height],
            iconAnchor: [metrics.anchorX, metrics.anchorY]
          }));
          marker._lastSizeKey = sizeKey;
        }
        marker._lastBusKey = busKey;
      }
      if (dangerZone) {
        dangerZone.setLatLng([bus.lat, bus.lon]);
        if (typeof dangerZone.getRadius === 'function' && dangerZone.getRadius() !== dangerRadiusM) {
          dangerZone.setRadius(dangerRadiusM);
        }
      }
    }
  });
}

function renderGamePlayers(players) {
  const activeIds = new Set(players.map(p => p.id));
  for (const id in gamePlayerMarkers) {
    if (!activeIds.has(id)) {
      try { map.removeLayer(gamePlayerMarkers[id]); } catch (_) {}
      delete gamePlayerMarkers[id];
      if (gamePlayerTrails[id]) {
        try { map.removeLayer(gamePlayerTrails[id]); } catch (_) {}
        delete gamePlayerTrails[id];
      }
    }
  }

  players.forEach(p => {
    let marker = gamePlayerMarkers[p.id];
    const newHtml = getGameBoatMarkerHtml(p);
    const stateKey = `${p.heading}_${p.rudderAngle}_${p.mainSheetAngle}_${p.jibSheetAngle}_${p.isGennakerHoisted}_${(p.speedKnots || 0).toFixed(1)}_${p.isOcs}_${p.isPenalized}_${p.penaltyTargetDeg || 360}_${p.penaltyRotatedDeg}_${p.finishRank}_${p.inNoGo}_${Math.floor(p.noGoTimeSec || 0)}_${p.pointOfSail}_${p.isDraggedByBus}_${Math.floor((p.draggedRemainingSec || 0) * 10)}_${!!p.isDemoHero}_${!!p.isDemoGhost}`;
    const desiredZ = p.isDemoHero ? 970 : (p.isDemoGhost ? 905 : 950);

    if (!marker) {
      marker = L.marker([p.lat, p.lon], {
        icon: L.divIcon({ className: 'game-yacht-marker-div', iconSize: [36, 54], iconAnchor: [18, 27], html: newHtml }),
        zIndexOffset: desiredZ
      }).addTo(map);
      marker._lastStateKey = stateKey;
      gamePlayerMarkers[p.id] = marker;
    } else {
      marker.setLatLng([p.lat, p.lon]);
      if (typeof marker.setZIndexOffset === 'function') marker.setZIndexOffset(desiredZ);
      if (marker._lastStateKey !== stateKey) {
        const el = marker.getElement();
        if (el) el.innerHTML = newHtml;
        else marker.setIcon(L.divIcon({ className: 'game-yacht-marker-div', iconSize: [36, 54], iconAnchor: [18, 27], html: newHtml }));
        marker._lastStateKey = stateKey;
      }
    }

    if (p.trail && p.trail.length > 0) {
      renderGamePlayerTrail(p, isFullTrailMode);
    }
  });
}

function renderGamePlayerTrail(p, isFull) {
  if (!p || !p.id) return;
  const boatColor = p.color || '#00f0ff';

  const isGhost = !!p.isDemoGhost;
  const isHero = !!p.isDemoHero;

  if (isFull) {
    if (gamePlayerTrails[p.id] && typeof gamePlayerTrails[p.id].clearLayers === 'function') {
      try { map.removeLayer(gamePlayerTrails[p.id]); } catch (_) {}
      delete gamePlayerTrails[p.id];
    }
    const latlngs = (p.trail || []).map(pt => [pt.lat, pt.lon]);
    if (latlngs.length < 2) return;
    if (!gamePlayerTrails[p.id]) {
      gamePlayerTrails[p.id] = L.polyline(latlngs, {
        color: boatColor,
        weight: isGhost ? 2.0 : (isHero ? 3.5 : 3.0),
        opacity: isGhost ? 0.42 : (isHero ? 0.92 : 0.85),
        dashArray: isGhost ? '4, 6' : null
      }).addTo(map);
    } else {
      gamePlayerTrails[p.id].setLatLngs(latlngs);
    }
  } else {
    if (gamePlayerTrails[p.id] && typeof gamePlayerTrails[p.id].setLatLngs === 'function') {
      try { map.removeLayer(gamePlayerTrails[p.id]); } catch (_) {}
      delete gamePlayerTrails[p.id];
    }
    const raw = p.trail || [];
    const pts = p.lat && p.lon ? [{ lat: p.lat, lon: p.lon, dist: 0 }] : [];
    const maxDistM = 200.0;
    let cumDist = 0;
    const cosLat = p.lat ? Math.cos(p.lat * Math.PI / 180) : 0.7927;

    for (let i = raw.length - 1; i >= 0; i--) {
      const prev = pts[pts.length - 1];
      const cur = raw[i];
      const segDist = Math.hypot((cur.lat - prev.lat) * 111000, (cur.lon - prev.lon) * 111000 * cosLat);
      if (segDist < 0.15) continue;
      if (cumDist + segDist >= maxDistM) {
        const ratio = Math.max(0, Math.min(1, (maxDistM - cumDist) / segDist));
        pts.push({ lat: prev.lat + ratio * (cur.lat - prev.lat), lon: prev.lon + ratio * (cur.lon - prev.lon), dist: maxDistM });
        break;
      }
      cumDist += segDist;
      pts.push({ lat: cur.lat, lon: cur.lon, dist: cumDist });
    }
    if (pts.length < 2) {
      const existing = gamePlayerTrails[p.id];
      if (existing && Array.isArray(existing._wakeBands)) {
        existing._wakeBands.forEach(band => band.setLatLngs([]));
      }
      return;
    }

    let lg = gamePlayerTrails[p.id];
    if (!lg || typeof lg.clearLayers !== 'function' || !Array.isArray(lg._wakeBands) || lg._wakeGhost !== isGhost || lg._wakeColor !== boatColor) {
      if (lg) {
        try { map.removeLayer(lg); } catch (_) {}
      }
      lg = L.layerGroup().addTo(map);
      lg._wakeGhost = isGhost;
      lg._wakeColor = boatColor;
      lg._wakeBands = [];
      for (let b = 0; b < 5; b++) {
        const tMid = (b + 0.5) / 5;
        lg._wakeBands.push(
          L.polyline([], {
            color: boatColor,
            weight: parseFloat(Math.max(1.0, (isGhost ? 2.0 : 3.2) - 1.6 * tMid).toFixed(2)),
            opacity: parseFloat(Math.max(0.06, (isGhost ? 0.42 : 0.90) * Math.pow(1.0 - tMid, 1.4)).toFixed(3)),
            dashArray: isGhost ? '4, 6' : null,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false
          }).addTo(lg)
        );
      }
      gamePlayerTrails[p.id] = lg;
    }

    const bandPts = [[], [], [], [], []];
    for (let i = 0; i < pts.length; i++) {
      const pCur = pts[i];
      const idx = Math.min(4, Math.max(0, Math.floor((pCur.dist / maxDistM) * 5)));
      if (i > 0) {
        const pPrev = pts[i - 1];
        const prevIdx = Math.min(4, Math.max(0, Math.floor((pPrev.dist / maxDistM) * 5)));
        if (idx !== prevIdx) {
          for (let b = prevIdx + 1; b < idx; b++) {
            bandPts[b].push([pPrev.lat, pPrev.lon], [pCur.lat, pCur.lon]);
          }
          bandPts[idx].push([pPrev.lat, pPrev.lon]);
        }
      }
      bandPts[idx].push([pCur.lat, pCur.lon]);
    }
    for (let b = 0; b < 5; b++) {
      lg._wakeBands[b].setLatLngs(bandPts[b].length >= 2 ? bandPts[b] : []);
    }
  }
}

function getLeaderboardPenaltyDetail(p) {
  if (!p || p.finishRank || p.status === 'FINISHED') return '';
  if (p.penaltyReason && (p.hasActivePenalty || p.isOcs || p.isPenalized || p.isGatePenalized || p.isDraggedByBus)) {
    return p.penaltyReason;
  }
  if (p.isDraggedByBus) return '🚌 한강버스 항주파 68m 접근 (5초 흡입)';
  if (p.isOcs) return '⚠️ OCS 조기 출발 (출발선 후방 복귀 필요)';
  if (p.isGatePenalized) return '⚠️ Gate 금지구역 통과 (외곽 회항 필요)';
  if (p.isPenalized) return '⚠️ RRS 규칙 반칙 (360° 벌칙 회항 필요)';
  return '';
}

function renderGameLeaderboard(players) {
  const container = document.getElementById('leaderboardList');
  if (!container) return;
  container.innerHTML = '';

  const isRaceEnded = (gameEngineState && (gameEngineState.status === 'FINISHED' || gameEngineState.status === 'STOPPED'));
  const finishedCount = players.filter(p => p.finishRank || p.status === 'FINISHED').length;

  const fleetBadge = document.getElementById('fleetCountBadge');
  if (fleetBadge) {
    fleetBadge.textContent = isRaceEnded
      ? `경기종료 (${finishedCount}/${players.length})`
      : (finishedCount > 0 ? `게이머 ${players.length}척 (${finishedCount} 완주)` : `게이머 ${players.length}척`);
  }

  const miniSummary = document.getElementById('leaderboardMiniSummary');
  if (miniSummary) {
    if (isRaceEnded) {
      miniSummary.textContent = '• 경기종료';
      miniSummary.className = 'text-[10px] font-black text-emerald-400 ml-1 inline';
    } else if (finishedCount > 0) {
      miniSummary.textContent = `• ${finishedCount}척 골인`;
      miniSummary.className = 'text-[10px] font-black text-amber-300 ml-1 inline';
    } else {
      miniSummary.textContent = '';
      miniSummary.className = 'hidden';
    }
  }

  if (players.length === 0) {
    container.innerHTML = '<div class="text-center text-xs text-slate-300 py-6">우측 <span class="text-purple-300 font-bold">입장 QR</span>로<br>스마트폰 리모콘을 연결하세요.</div>';
    return;
  }

  const sorted = [...players].sort((a, b) => {
    if (a.finishRank && b.finishRank) return a.finishRank - b.finishRank;
    if (a.finishRank) return -1;
    if (b.finishRank) return 1;
    return (a.rank || 999) - (b.rank || 999);
  });

  sorted.forEach((p, idx) => {
    const item = document.createElement('div');
    item.className = 'py-1.5 px-2 flex flex-col text-xs hover:bg-slate-900/35 rounded cursor-pointer transition';
    item.onclick = () => inspectGamePlayer(p.id);

    const hasFinished = !!(p.finishRank || p.status === 'FINISHED');
    const finishTimeStr = hasFinished ? formatGameRaceTime(p.elapsedSeconds) : null;

    let statusBadge = '';
    if (hasFinished) {
      statusBadge = `<div class="text-right flex flex-col items-end"><span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-emerald-950/40 text-emerald-300 border border-emerald-500/70">골인 #${p.finishRank || p.rank}</span><span class="text-[10px] font-mono font-black text-amber-300">${finishTimeStr || '--:--.-'}</span></div>`;
    } else if (isRaceEnded) {
      statusBadge = `<span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-slate-800/40 text-slate-300 border border-slate-600/60">DNF</span>`;
    } else if (p.isDraggedByBus) {
      statusBadge = `<span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-purple-950/40 text-purple-300 border border-purple-500/70 animate-pulse">🚌 버스흡입</span>`;
    } else if (p.isGatePenalized) {
      statusBadge = `<span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-rose-950/40 text-rose-300 border border-rose-500/70 animate-pulse">⚠️ Gate</span>`;
    } else if (p.isOcs) {
      statusBadge = `<span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-red-950/40 text-red-300 border border-red-500/70 animate-pulse">OCS</span>`;
    } else if (p.isPenalized) {
      const targetDeg = p.penaltyTargetDeg || 360;
      statusBadge = `<span class="px-1.5 py-0.2 rounded text-[10px] font-black bg-amber-950/40 text-amber-300 border border-amber-500/70 animate-pulse">${targetDeg}° (${p.penaltyRotatedDeg || 0}°)</span>`;
    } else {
      const posText = p.pointOfSail ? `<span class="text-[9px] font-black px-1 py-0.5 rounded bg-slate-800/40 text-amber-300 border border-slate-600/60 mr-1">${p.pointOfSail}</span>` : '';
      statusBadge = `<div class="flex items-center justify-end">${posText}<span class="text-[10px] text-cyan-300 font-bold">${p.legName || '대기'}</span></div>`;
    }

    const rankNumber = p.finishRank || p.rank || (idx + 1);
    let rankBadgeStyle = 'w-5 h-5 rounded-md bg-slate-800/40 border border-slate-600/60 text-slate-200 font-bold text-[10px] flex items-center justify-center shrink-0';
    if (p.hasActivePenalty) rankBadgeStyle = 'w-5 h-5 rounded-md bg-rose-950/45 border border-rose-500/70 text-rose-300 font-black text-[10px] flex items-center justify-center shrink-0';
    else if (rankNumber === 1 && hasFinished) rankBadgeStyle = 'w-5 h-5 rounded-md bg-amber-500/25 border border-amber-400 text-amber-300 font-black text-[10px] flex items-center justify-center shrink-0';
    else if (hasFinished) rankBadgeStyle = 'w-5 h-5 rounded-md bg-emerald-950/40 border border-emerald-500/70 text-emerald-300 font-black text-[10px] flex items-center justify-center shrink-0';

    const penaltyDetail = getLeaderboardPenaltyDetail(p);
    const penaltySubRowHtml = penaltyDetail
      ? `<div class="pl-7 mt-0.5 text-[10px] font-bold text-rose-300 leading-tight break-words">↳ ${escapeHtml(penaltyDetail)}</div>`
      : '';

    const demoTagHtml = p.isDemoHero
      ? `<span class="text-[9px] font-black px-1 py-0.2 rounded bg-cyan-950/60 text-cyan-200 border border-cyan-400/70 ml-1">📱 리모콘</span>`
      : (p.isDemoGhost ? `<span class="text-[9px] font-bold px-1 py-0.2 rounded bg-slate-800/40 text-slate-300 border border-dashed border-slate-500/70 ml-1">AI</span>` : '');

    item.innerHTML = `
      <div class="w-full flex items-center justify-between gap-1 ${p.isDemoGhost ? 'opacity-70' : ''}">
        <div class="flex items-center space-x-2 truncate mr-1">
          <div class="${rankBadgeStyle}">${rankNumber}</div>
          <div class="w-2.5 h-2.5 rounded-full flex-shrink-0 ${p.isDemoGhost ? 'border border-dashed border-white/70 opacity-80' : ''}" style="background-color: ${p.color};"></div>
          <div class="truncate">
            <span class="font-extrabold text-white text-xs">${escapeHtml(p.name)}</span>${demoTagHtml}
            <span class="text-[10px] text-slate-300 ml-1 font-mono">${(p.speedKnots || 0).toFixed(1)}k</span>
          </div>
        </div>
        <div class="flex-shrink-0">${statusBadge}</div>
      </div>
      ${penaltySubRowHtml}
    `;
    container.appendChild(item);
  });
}

function inspectGamePlayer(playerId) {
  if (!gameEngineState || !gameEngineState.players) return;
  const p = gameEngineState.players.find(x => x.id === playerId);
  if (!p) return;
  const card = document.getElementById('inspectorCard');
  if (!card) return;

  document.getElementById('inspectorClassBadge').textContent = '🎮 J/80 게임';
  document.getElementById('inspectorSailNo').textContent = p.sailNo || 'GM';
  document.getElementById('inspectorName').innerHTML = `${p.name} <span class="text-xs font-normal" style="color:${p.color}">(${p.colorName || ''})</span>`;
  document.getElementById('inspectorSpeed').textContent = `${(p.speedKnots || 0).toFixed(1)} kts`;
  document.getElementById('inspectorHeading').textContent = `${p.heading || 0}°`;

  let stText = '출발 대기중';
  if (p.finishRank || p.status === 'FINISHED') stText = `🏆 #${p.finishRank || p.rank}위 완주 (${formatGameRaceTime(p.elapsedSeconds)})`;
  else if (p.isDraggedByBus) stText = '🚌 한강버스 항주파 흡입 중';
  else if (p.isGatePenalized) stText = '⚠️ Gate 통과 반칙 (외곽 회항 필요)';
  else if (p.isOcs) stText = '⚠️ OCS 반칙 (출발선 후방 복귀 필요)';
  else if (p.isPenalized) {
    const targetDeg = p.penaltyTargetDeg || 360;
    stText = `⚠️ ${targetDeg}° 벌칙 회항 (${p.penaltyRotatedDeg || 0}° / ${targetDeg}°)`;
  }
  else if (p.status === 'RACING') stText = `레이싱 중 (${p.legName || 'Leg ' + p.leg}) [${p.rank}위]`;

  document.getElementById('inspectorScore').textContent = stText;
  const briefBtn = document.getElementById('inspectorBriefingBtn');
  if (briefBtn) {
    const canShowBriefing = (p.status === 'FINISHED') || (gameEngineState && (gameEngineState.status === 'FINISHED' || gameEngineState.status === 'STOPPED' || gameEngineState.hasBriefing));
    briefBtn.classList.toggle('hidden', !canShowBriefing);
    briefBtn.onclick = () => openCoachBriefingModal(p.id);
  }
  card.classList.remove('hidden');
}

function closeInspector() {
  const card = document.getElementById('inspectorCard');
  if (card) card.classList.add('hidden');
}

async function openCoachBriefingModal(preferredPlayerId = null) {
  const modal = document.getElementById('coachBriefingModal');
  if (!modal) return;
  modal.classList.remove('hidden');

  if (!latestRaceBriefing) {
    try {
      const res = await fetch('/api/game/briefing');
      const data = await res.json();
      if (data && data.briefing) latestRaceBriefing = data.briefing;
    } catch (_) {}
  } else {
    fetch('/api/game/briefing')
      .then(r => r.json())
      .then(data => {
        if (data && data.briefing) {
          latestRaceBriefing = data.briefing;
          renderCoachBriefingModal(latestRaceBriefing, preferredPlayerId || currentBriefingPlayerId);
        }
      })
      .catch(() => {});
  }

  renderCoachBriefingModal(latestRaceBriefing, preferredPlayerId);
}

function closeCoachBriefingModal() {
  const modal = document.getElementById('coachBriefingModal');
  if (modal) modal.classList.add('hidden');
}

function selectBriefingBoat(playerId) {
  currentBriefingPlayerId = playerId;
  if (latestRaceBriefing) renderCoachBriefingModal(latestRaceBriefing, playerId);
}

function getGradeBadgeStyle(grade) {
  if (grade === 'S' || grade === 'A+') return 'from-amber-400 to-yellow-500 text-slate-950 border-amber-200';
  if (grade === 'A' || grade === 'B+') return 'from-emerald-400 to-cyan-500 text-slate-950 border-emerald-200';
  if (grade === 'B' || grade === 'C+') return 'from-sky-500 to-indigo-500 text-white border-sky-300';
  return 'from-rose-600 to-orange-600 text-white border-rose-300';
}

function renderCoachBriefingModal(briefing, preferredPlayerId = null) {
  const metaEl = document.getElementById('briefingRaceMeta');
  const tabsEl = document.getElementById('briefingBoatTabs');
  const bodyEl = document.getElementById('briefingBoatContent');
  if (!tabsEl || !bodyEl) return;

  if (!briefing || !Array.isArray(briefing.boats) || briefing.boats.length === 0) {
    if (metaEl) metaEl.textContent = '아직 참가한 선박이 없습니다.';
    tabsEl.innerHTML = '';
    bodyEl.innerHTML = '<div class="text-center text-sm text-slate-400 py-12">경기에 참가한 선박이 생기면 수석 지도자 브리핑을 확인할 수 있습니다.</div>';
    return;
  }

  if (metaEl) metaEl.textContent = briefing.fleetSummary || `${briefing.courseName} · 총 ${briefing.totalPlayers}척`;

  const selected = briefing.boats.find(b => b.playerId === (preferredPlayerId || currentBriefingPlayerId)) || briefing.boats[0];
  currentBriefingPlayerId = selected.playerId;

  tabsEl.innerHTML = briefing.boats.map(b => {
    const active = b.playerId === selected.playerId;
    const rankLabel = b.finishRank ? `#${b.finishRank}` : (b.status === 'FINISHED' ? '완주' : `진행 #${b.liveRank}`);
    const cls = active
      ? 'bg-cyan-600/35 border-cyan-400 text-white shadow-lg'
      : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700 text-slate-300';
    return `
      <button onclick="selectBriefingBoat('${escapeHtml(b.playerId)}')" class="px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center space-x-2 whitespace-nowrap flex-shrink-0 ${cls}">
        <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color:${escapeHtml(b.color)}"></span>
        <span>${escapeHtml(b.name)}</span>
        <span class="text-[10px] font-mono text-amber-300">${rankLabel}</span>
        <span class="px-1.5 py-0.2 rounded bg-slate-950/70 text-[10px] font-black text-cyan-300">${escapeHtml(b.overallGrade)}</span>
      </button>
    `;
  }).join('');

  const m = selected.metrics || {};
  const gradeCls = getGradeBadgeStyle(selected.overallGrade);
  const rankDisplay = selected.finishRank
    ? `🏆 ${selected.finishRank}위 완주 (${formatGameRaceTime(selected.elapsedSeconds)})`
    : `현재 ${selected.liveRank}위 (미완주)`;

  const penaltiesHtml = (selected.penalties && selected.penalties.length > 0)
    ? selected.penalties.map(p => `
        <div class="p-2.5 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-black text-rose-200">[${escapeHtml(p.ruleCode)}] ${escapeHtml(p.title)}</span>
            <span class="font-mono text-[11px] text-amber-300 shrink-0">${escapeHtml(p.timeLabel)} · ${escapeHtml(p.impact)}</span>
          </div>
          <p class="text-slate-200 leading-relaxed">${escapeHtml(p.detail)}</p>
        </div>
      `).join('')
    : '<div class="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs font-bold text-emerald-200">✓ 경기 중 발생한 RRS 반칙이나 항로 페널티가 없는 모범적 클린 세일링입니다.</div>';

  const renderBulletList = (items, dotColor) => (items || []).map(txt => `
    <li class="flex items-start space-x-2 text-xs md:text-sm text-slate-200 leading-relaxed">
      <span class="mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0 ${dotColor}"></span>
      <span>${escapeHtml(txt)}</span>
    </li>
  `).join('');

  bodyEl.innerHTML = `
    <div class="p-4 rounded-2xl bg-slate-950/80 border border-slate-700/70 flex flex-col md:flex-row md:items-center justify-between gap-3">
      <div class="flex items-center space-x-3.5 min-w-0">
        <div class="w-14 h-14 rounded-2xl bg-gradient-to-br ${gradeCls} border-2 flex flex-col items-center justify-center shadow-xl flex-shrink-0">
          <span class="text-2xl font-black leading-none">${escapeHtml(selected.overallGrade)}</span>
          <span class="text-[10px] font-mono font-black opacity-80">${selected.gradeScore}pt</span>
        </div>
        <div class="min-w-0">
          <div class="flex items-center flex-wrap gap-2">
            <span class="w-3 h-3 rounded-full" style="background-color:${escapeHtml(selected.color)}"></span>
            <span class="text-lg font-black text-white">${escapeHtml(selected.name)}</span>
            <span class="text-xs font-mono text-slate-400">(${escapeHtml(selected.sailNo)})</span>
            <span class="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-600 text-xs font-bold text-amber-300">${rankDisplay}</span>
          </div>
          <p class="text-xs md:text-sm text-cyan-200 font-semibold mt-1">${escapeHtml(selected.coachHeadline)}</p>
        </div>
      </div>
    </div>

    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">평균 / 최고 속력</div>
        <div class="text-sm font-black font-mono text-cyan-300 mt-0.5">${m.avgSpeedKnots || 0} / ${m.maxSpeedKnots || 0}k</div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">최적 트림 비율</div>
        <div class="text-sm font-black font-mono text-emerald-300 mt-0.5">${m.optimalTrimPct || 0}%</div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">풍상 / 풍하 VMG</div>
        <div class="text-sm font-black font-mono text-amber-300 mt-0.5">${m.upwindVmgKnots || 0} / ${m.downwindVmgKnots || 0}k</div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">제네이커 활용률</div>
        <div class="text-sm font-black font-mono text-fuchsia-300 mt-0.5">${m.gennakerDownwindPct || 0}%</div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">노고존 체류</div>
        <div class="text-sm font-black font-mono text-rose-300 mt-0.5">${m.noGoTotalSec || 0}s</div>
      </div>
      <div class="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800">
        <div class="text-[11px] text-slate-400 font-bold">총 반칙 / 조타(T/G)</div>
        <div class="text-sm font-black font-mono text-white mt-0.5">${m.penaltyCount || 0}건 · ${m.tackCount || 0}/${m.gybeCount || 0}</div>
      </div>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="p-4 rounded-2xl bg-slate-950/65 border border-rose-500/35 space-y-2.5">
        <h3 class="text-sm font-black text-rose-300 flex items-center space-x-1.5"><span>⚖️</span><span>경기 중 반칙 및 RRS 판정 (${m.penaltyCount || 0}건)</span></h3>
        <div class="space-y-2">${penaltiesHtml}</div>
      </div>

      <div class="p-4 rounded-2xl bg-slate-950/65 border border-emerald-500/35 space-y-2.5">
        <h3 class="text-sm font-black text-emerald-300 flex items-center space-x-1.5"><span>🌟</span><span>잘한 점 (Strengths)</span></h3>
        <ul class="space-y-2">${renderBulletList(selected.strengths, 'bg-emerald-400')}</ul>
      </div>

      <div class="p-4 rounded-2xl bg-slate-950/65 border border-amber-500/35 space-y-2.5">
        <h3 class="text-sm font-black text-amber-300 flex items-center space-x-1.5"><span>🔍</span><span>아쉬웠던 점 (Areas of Regret)</span></h3>
        <ul class="space-y-2">${renderBulletList(selected.regrets, 'bg-amber-400')}</ul>
      </div>

      <div class="p-4 rounded-2xl bg-slate-950/65 border border-cyan-500/35 space-y-2.5">
        <h3 class="text-sm font-black text-cyan-300 flex items-center space-x-1.5"><span>🧭</span><span>향후 발전 방향 (Coach Action Plan)</span></h3>
        <ul class="space-y-2">${renderBulletList(selected.improvements, 'bg-cyan-400')}</ul>
      </div>
    </div>

    <div class="p-4 rounded-2xl bg-gradient-to-r from-indigo-950/65 via-slate-950/80 to-cyan-950/65 border border-cyan-400/40">
      <div class="text-xs font-black text-amber-300 mb-1">🎓 수석 요트 지도자 총평</div>
      <p class="text-xs md:text-sm text-slate-100 leading-relaxed">${escapeHtml(selected.coachClosingNote)}</p>
    </div>
  `;
}
