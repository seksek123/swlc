/**
 * 06-demo-mode.js
 * Dashboard Demo Mode Controller:
 * - Launches/stops 3-boat L1 Demo Race (`demo_hero` remote-controlled + 2 faded dashed AI rivals)
 * - Overlays a 1:1 replica of `/remote` directly over `#qrHubCard`
 * - Runs Elite tactical autopilot in the browser to physically actuate the Demo Remote
 *   and emit those EXACT controls over WebSocket `GAME_CONTROL` (strict 1:1 sync!).
 */

let isDemoModeActive = false;
let demoHeroId = 'demo_hero';
let lastDemoRoundNumber = 0;
let demoAutoEnabled = true;
let demoAutopilotMemory = {};
let lastDemoGameState = null;
let demoTickTimer = null;
let demoPointerBound = false;
let demoLastEmitMs = 0;
let demoLastSentJson = '';
let demoGennakerPulseUntil = 0;
let demoLastZoneHighlight = 'rudder';
let demoLastZoneChangedMs = 0;

const demoCtrl = {
  rudderAngle: 0,
  mainSheetAngle: 64,
  jibSheetAngle: 58,
  isGennakerHoisted: false
};

function setDemoRemoteAutoUi() {
  const btn = document.getElementById('btnDemoAutoToggle');
  if (!btn) return;
  if (demoAutoEnabled) {
    btn.textContent = '🤖 자동';
    btn.className = 'px-1.5 py-0.5 rounded bg-emerald-950/85 hover:bg-emerald-900 border border-emerald-400/70 text-[10px] font-black text-emerald-200 transition cursor-pointer';
  } else {
    btn.textContent = '🖐️ 수동';
    btn.className = 'px-1.5 py-0.5 rounded bg-amber-950/85 hover:bg-amber-900 border border-amber-400/70 text-[10px] font-black text-amber-200 transition cursor-pointer';
  }
}

function setDemoUiVisibility(active) {
  isDemoModeActive = !!active;
  const overlay = document.getElementById('demoRemoteOverlay');
  const qrCard = document.getElementById('qrHubCard');
  const btn = document.getElementById('btnDemoMode');
  const btnLabel = document.getElementById('btnDemoModeLabel');

  if (overlay) {
    overlay.classList.toggle('hidden', !active);
  }
  if (qrCard) {
    if (active) {
      qrCard.classList.add('absolute', 'inset-0', 'opacity-15', 'pointer-events-none', 'overflow-hidden');
    } else {
      qrCard.classList.remove('absolute', 'inset-0', 'opacity-15', 'pointer-events-none', 'overflow-hidden');
    }
  }
  const canAdmin = typeof hasAdminAccess === 'function' ? hasAdminAccess() : true;
  if (btn && btnLabel) {
    if (active) {
      btn.className = 'px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white border border-cyan-300 rounded-md text-xs font-black transition flex items-center space-x-1 whitespace-nowrap shadow-[0_0_14px_rgba(34,211,238,0.55)]';
      btnLabel.textContent = '데모 종료';
    } else {
      btn.className = 'px-2.5 py-1 bg-cyan-950/85 hover:bg-cyan-800/90 text-cyan-200 hover:text-white border border-cyan-400/70 rounded-md text-xs font-bold transition flex items-center space-x-1 whitespace-nowrap shadow-sm';
      btnLabel.textContent = '데모모드';
    }
    btn.disabled = !canAdmin;
    if (!canAdmin) btn.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
  }

  if (active) {
    bindDemoRemoteInteractions();
    setDemoRemoteAutoUi();
    updateDemoRemoteSlidersUi();
    startDemoActuatorLoop();
  } else {
    stopDemoActuatorLoop();
    lastDemoRoundNumber = 0;
  }
}

async function toggleDemoMode() {
  if (typeof hasAdminAccess === 'function' && !hasAdminAccess()) {
    if (typeof isAdminKeyEnabled !== 'undefined' && isAdminKeyEnabled && typeof openAdminAuthModal === 'function') {
      openAdminAuthModal('데모 모드 제어에는 운영자 인증이 필요합니다.');
    }
    return;
  }
  try {
    const endpoint = isDemoModeActive ? '/api/game/demo/stop' : '/api/game/demo/start';
    if (!isDemoModeActive) {
      demoAutoEnabled = true;
      demoAutopilotMemory = {};
      demoLastSentJson = '';
      demoCtrl.rudderAngle = 0;
      demoCtrl.mainSheetAngle = 64;
      demoCtrl.jibSheetAngle = 58;
      demoCtrl.isGennakerHoisted = false;
      demoLastZoneHighlight = 'rudder';
      demoLastZoneChangedMs = 0;
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: typeof getAdminHeaders === 'function' ? getAdminHeaders() : { 'Content-Type': 'application/json' },
      body: JSON.stringify(isDemoModeActive ? {} : { countdownSeconds: 6 })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && typeof handleAdminForbiddenResponse === 'function') {
      handleAdminForbiddenResponse(data);
      return;
    }
    if (!res.ok || !data.success) {
      if (typeof showGameToast === 'function') {
        showGameToast(data.error || '데모모드 전환에 실패했습니다.', 'error');
      }
      return;
    }
    if (data.state && typeof handleGameStateUpdate === 'function') {
      handleGameStateUpdate(data.state);
    } else {
      setDemoUiVisibility(!!data.isDemoMode);
    }
    if (typeof showGameToast === 'function') {
      showGameToast(
        data.isDemoMode
          ? '🎬 데모모드 시작! 리모콘 조작과 L1 3척 경기가 1:1 동기화됩니다.'
          : '⏹️ 데모모드가 종료되었습니다.',
        'info'
      );
    }
  } catch (err) {
    console.error('[DemoMode] Toggle error:', err);
  }
}

function toggleDemoRemoteAuto() {
  demoAutoEnabled = !demoAutoEnabled;
  setDemoRemoteAutoUi();
  const badge = document.getElementById('demoActionBadge');
  if (badge) {
    badge.textContent = demoAutoEnabled
      ? '🤖 자동 시연 모드 활성 (리모콘 1:1 동기화)'
      : '🖐️ 수동 조종 모드 (리모콘을 직접 조작하세요!)';
  }
}

function handleDemoGennakerClick() {
  if (demoAutoEnabled) {
    demoAutoEnabled = false;
    setDemoRemoteAutoUi();
  }
  demoCtrl.isGennakerHoisted = !demoCtrl.isGennakerHoisted;
  demoGennakerPulseUntil = Date.now() + 700;
  updateDemoRemoteSlidersUi();
  highlightDemoZone('gennaker');
  emitDemoControlToServer(true);
}

function handleDemoStepBtn(sail, delta) {
  if (demoAutoEnabled) {
    demoAutoEnabled = false;
    setDemoRemoteAutoUi();
  }
  if (sail === 'jib') {
    demoCtrl.jibSheetAngle = Math.max(8, Math.min(70, Math.round(demoCtrl.jibSheetAngle + delta)));
    highlightDemoZone('jib');
  } else {
    demoCtrl.mainSheetAngle = Math.max(8, Math.min(80, Math.round(demoCtrl.mainSheetAngle + delta)));
    highlightDemoZone('main');
  }
  updateDemoRemoteSlidersUi();
  emitDemoControlToServer(true);
}

function handleDemoRudderBtn(val, isRelative) {
  if (demoAutoEnabled) {
    demoAutoEnabled = false;
    setDemoRemoteAutoUi();
  }
  const nextVal = isRelative ? (demoCtrl.rudderAngle + val) : val;
  demoCtrl.rudderAngle = Math.max(-35, Math.min(35, Math.round(nextVal)));
  updateDemoRemoteSlidersUi();
  highlightDemoZone('rudder');
  emitDemoControlToServer(true);
}

function bindDemoRemoteInteractions() {
  if (demoPointerBound) return;
  demoPointerBound = true;

  function attachVerticalDrag(trackId, minVal, maxVal, setter) {
    const track = document.getElementById(trackId);
    if (!track) return;
    let dragging = false;
    const applyPtr = (clientY) => {
      const rect = track.getBoundingClientRect();
      if (rect.height <= 0) return;
      const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const val = Math.round(minVal + ratio * (maxVal - minVal));
      if (demoAutoEnabled) {
        demoAutoEnabled = false;
        setDemoRemoteAutoUi();
      }
      setter(val);
      updateDemoRemoteSlidersUi();
      emitDemoControlToServer(false);
    };
    track.addEventListener('pointerdown', (e) => {
      dragging = true;
      if (track.setPointerCapture) track.setPointerCapture(e.pointerId);
      applyPtr(e.clientY);
    });
    track.addEventListener('pointermove', (e) => {
      if (dragging) applyPtr(e.clientY);
    });
    track.addEventListener('pointerup', () => { dragging = false; emitDemoControlToServer(true); });
    track.addEventListener('pointercancel', () => { dragging = false; });
  }

  attachVerticalDrag('demoJibTrack', 8, 70, (v) => {
    demoCtrl.jibSheetAngle = v;
    highlightDemoZone('jib');
  });
  attachVerticalDrag('demoMainTrack', 8, 80, (v) => {
    demoCtrl.mainSheetAngle = v;
    highlightDemoZone('main');
  });

  const rudTrack = document.getElementById('demoRudderTrack');
  if (rudTrack) {
    let draggingRud = false;
    const applyRudPtr = (clientX) => {
      const rect = rudTrack.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const val = Math.round(-35 + ratio * 70);
      if (demoAutoEnabled) {
        demoAutoEnabled = false;
        setDemoRemoteAutoUi();
      }
      demoCtrl.rudderAngle = Math.max(-35, Math.min(35, val));
      updateDemoRemoteSlidersUi();
      highlightDemoZone('rudder');
      emitDemoControlToServer(false);
    };
    rudTrack.addEventListener('pointerdown', (e) => {
      draggingRud = true;
      if (rudTrack.setPointerCapture) rudTrack.setPointerCapture(e.pointerId);
      applyRudPtr(e.clientX);
    });
    rudTrack.addEventListener('pointermove', (e) => {
      if (draggingRud) applyRudPtr(e.clientX);
    });
    rudTrack.addEventListener('pointerup', () => { draggingRud = false; emitDemoControlToServer(true); });
    rudTrack.addEventListener('pointercancel', () => { draggingRud = false; });
  }
}

function updateDemoRemoteSlidersUi() {
  // Jib (8..70)
  const jibVal = Math.round(demoCtrl.jibSheetAngle);
  const jibPct = Math.max(0, Math.min(100, ((jibVal - 8) / (70 - 8)) * 100));
  const elJibVal = document.getElementById('demoJibVal');
  const elJibFill = document.getElementById('demoJibFill');
  const elJibThumb = document.getElementById('demoJibThumb');
  const elJibSlider = document.getElementById('demoJibSlider');
  if (elJibVal) elJibVal.textContent = `${jibVal}°`;
  if (elJibFill) elJibFill.style.height = `${jibPct}%`;
  if (elJibThumb) elJibThumb.style.bottom = `calc(${jibPct * 0.68}% + 2px)`;
  if (elJibSlider) elJibSlider.value = jibVal;

  // Main (8..80)
  const mainVal = Math.round(demoCtrl.mainSheetAngle);
  const mainPct = Math.max(0, Math.min(100, ((mainVal - 8) / (80 - 8)) * 100));
  const elMainVal = document.getElementById('demoMainVal');
  const elMainFill = document.getElementById('demoMainFill');
  const elMainThumb = document.getElementById('demoMainThumb');
  const elMainSlider = document.getElementById('demoMainSlider');
  if (elMainVal) elMainVal.textContent = `${mainVal}°`;
  if (elMainFill) elMainFill.style.height = `${mainPct}%`;
  if (elMainThumb) elMainThumb.style.bottom = `calc(${mainPct * 0.68}% + 2px)`;
  if (elMainSlider) elMainSlider.value = mainVal;

  // Rudder (-35..+35)
  const rudVal = Math.round(demoCtrl.rudderAngle);
  const rudPct = Math.max(6, Math.min(94, ((rudVal + 35) / 70) * 100));
  const elRudVal = document.getElementById('demoRudderVal');
  const elRudThumb = document.getElementById('demoRudderThumb');
  const elRudSlider = document.getElementById('demoRudderSlider');
  if (elRudVal) {
    if (rudVal < -2) {
      elRudVal.textContent = `◀ 좌 ${Math.abs(rudVal)}°`;
      elRudVal.className = 'font-mono text-rose-300 font-black text-xs';
    } else if (rudVal > 2) {
      elRudVal.textContent = `우 ${rudVal}° ▶`;
      elRudVal.className = 'font-mono text-emerald-300 font-black text-xs';
    } else {
      elRudVal.textContent = '0° 직진';
      elRudVal.className = 'font-mono text-cyan-300 font-black text-xs';
    }
  }
  if (elRudThumb) elRudThumb.style.left = `${rudPct}%`;
  if (elRudSlider) elRudSlider.value = rudVal;

  // Gennaker toggle state
  const isGen = !!demoCtrl.isGennakerHoisted;
  const elGenBtn = document.getElementById('demoGennakerBtn');
  const elGenSt = document.getElementById('demoGennakerStatus');
  const elGenLbl = document.getElementById('demoGennakerLabel');
  if (elGenBtn && elGenSt && elGenLbl) {
    if (isGen) {
      elGenBtn.className = 'flex-1 py-1 px-2 rounded-lg border-2 border-fuchsia-300 bg-gradient-to-r from-fuchsia-700/90 to-pink-600/90 font-black text-[11px] text-white flex items-center justify-between transition shadow-[0_0_12px_rgba(232,121,249,0.65)] cursor-pointer';
      elGenSt.textContent = 'ON';
      elGenSt.className = 'text-[10px] font-mono font-black px-1.5 py-0.2 rounded bg-white text-fuchsia-700 border border-fuchsia-200';
      elGenLbl.textContent = '제네이커 ON (+30%)';
    } else {
      elGenBtn.className = 'flex-1 py-1 px-2 rounded-lg border border-fuchsia-400/70 bg-slate-800/90 hover:bg-slate-700 font-black text-[11px] text-white flex items-center justify-between transition cursor-pointer';
      elGenSt.textContent = 'OFF';
      elGenSt.className = 'text-[10px] font-mono font-black px-1.5 py-0.2 rounded bg-slate-950 text-slate-300 border border-slate-600';
      elGenLbl.textContent = '제네이커 전개';
    }
  }
}

function highlightDemoZone(zone) {
  const zones = {
    gennaker: document.getElementById('demoZoneGennaker'),
    jib: document.getElementById('demoZoneJib'),
    main: document.getElementById('demoZoneMain'),
    rudder: document.getElementById('demoZoneRudder')
  };
  Object.keys(zones).forEach(k => {
    if (zones[k]) zones[k].classList.toggle('tut-active-card', k === zone);
  });

  // Move animated finger onto the active thumb or Gennaker button inside #demoRemoteShell
  const shell = document.getElementById('demoRemoteShell');
  const finger = document.getElementById('demoFingerCursor');
  if (!shell || !finger || !isDemoModeActive) return;

  const targetElMap = {
    gennaker: document.getElementById('demoGennakerBtn'),
    jib: document.getElementById('demoJibThumb'),
    main: document.getElementById('demoMainThumb'),
    rudder: document.getElementById('demoRudderThumb')
  };
  const target = targetElMap[zone] || targetElMap.rudder;
  if (!target) return;

  const shellRect = shell.getBoundingClientRect();
  const tgtRect = target.getBoundingClientRect();
  if (shellRect.width <= 0 || tgtRect.width <= 0) return;

  const cx = tgtRect.left - shellRect.left + tgtRect.width * 0.5;
  const cy = tgtRect.top - shellRect.top + tgtRect.height * 0.5;
  finger.classList.remove('hidden');
  finger.style.left = `${Math.round(cx)}px`;
  finger.style.top = `${Math.round(cy)}px`;
}

function emitDemoControlToServer(force = false) {
  if (!isDemoModeActive) return;
  const payloadObj = {
    rudderAngle: Math.round(demoCtrl.rudderAngle),
    mainSheetAngle: Math.round(demoCtrl.mainSheetAngle),
    jibSheetAngle: Math.round(demoCtrl.jibSheetAngle),
    isGennakerHoisted: !!demoCtrl.isGennakerHoisted
  };
  const jsonStr = JSON.stringify(payloadObj);
  const now = Date.now();
  if (!force && jsonStr === demoLastSentJson && (now - demoLastEmitMs) < 350) {
    return;
  }
  demoLastEmitMs = now;
  demoLastSentJson = jsonStr;

  if (typeof ws !== 'undefined' && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'GAME_CONTROL',
      playerId: demoHeroId,
      controls: payloadObj
    }));
  } else {
    fetch('/api/game/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: demoHeroId, controls: payloadObj })
    }).catch(() => {});
  }
}

function slewValue(cur, target, maxStep) {
  const diff = target - cur;
  if (Math.abs(diff) <= maxStep) return target;
  return cur + Math.sign(diff) * maxStep;
}

function startDemoActuatorLoop() {
  if (demoTickTimer) clearInterval(demoTickTimer);
  demoTickTimer = setInterval(() => {
    if (!isDemoModeActive || !lastDemoGameState || !Array.isArray(lastDemoGameState.players)) return;
    const hero = lastDemoGameState.players.find(p => p.id === demoHeroId || p.isDemoHero);
    if (!hero) return;

    if (demoAutoEnabled && typeof window.DemoAutopilot !== 'undefined') {
      const plan = window.DemoAutopilot.computeDemoAutopilotControls(hero, {
        gameStatus: lastDemoGameState.status,
        countdownSeconds: lastDemoGameState.countdownSeconds,
        courseType: lastDemoGameState.courseType || 'L1',
        windDirection: lastDemoGameState.wind ? lastDemoGameState.wind.direction : 317,
        windSpeed: lastDemoGameState.wind ? lastDemoGameState.wind.speedKnots : 25,
        marks: lastDemoGameState.marks || (typeof gameEngineMarks !== 'undefined' ? gameEngineMarks : {}),
        hangangBuses: lastDemoGameState.hangangBuses || [],
        players: lastDemoGameState.players,
        memory: demoAutopilotMemory
      });

      const prevGen = demoCtrl.isGennakerHoisted;
      demoCtrl.rudderAngle = slewValue(demoCtrl.rudderAngle, plan.rudderAngle, 3.0);
      demoCtrl.mainSheetAngle = slewValue(demoCtrl.mainSheetAngle, plan.mainSheetAngle, 3.5);
      demoCtrl.jibSheetAngle = slewValue(demoCtrl.jibSheetAngle, plan.jibSheetAngle, 3.5);
      demoCtrl.isGennakerHoisted = !!plan.isGennakerHoisted;

      const nowMs = Date.now();
      if (demoCtrl.isGennakerHoisted !== prevGen) {
        demoGennakerPulseUntil = nowMs + 850;
      }

      const desiredZone = nowMs < demoGennakerPulseUntil ? 'gennaker' : (plan.activeControl || 'rudder');
      if (desiredZone !== demoLastZoneHighlight && (desiredZone === 'gennaker' || (nowMs - demoLastZoneChangedMs) >= 420)) {
        demoLastZoneHighlight = desiredZone;
        demoLastZoneChangedMs = nowMs;
      }
      const activeZone = (nowMs < demoGennakerPulseUntil) ? 'gennaker' : demoLastZoneHighlight;
      updateDemoRemoteSlidersUi();
      highlightDemoZone(activeZone);

      const badge = document.getElementById('demoActionBadge');
      if (badge && plan.actionHint) {
        badge.textContent = plan.actionHint;
      }
      emitDemoControlToServer(false);
    }
  }, 50);
}

function stopDemoActuatorLoop() {
  if (demoTickTimer) {
    clearInterval(demoTickTimer);
    demoTickTimer = null;
  }
  const finger = document.getElementById('demoFingerCursor');
  if (finger) finger.classList.add('hidden');
}

function syncDemoModeFromState(state) {
  if (!state) return;
  lastDemoGameState = Object.assign({}, lastDemoGameState || {}, state);
  if (state.marks) lastDemoGameState.marks = state.marks;
  if (state.demoHeroId) demoHeroId = state.demoHeroId;

  const serverDemo = !!state.isDemoMode;
  if (serverDemo !== isDemoModeActive) {
    setDemoUiVisibility(serverDemo);
  }
  if (!serverDemo) return;

  // Detect new infinite Demo loop round and reset remote actuator & autopilot memory cleanly
  const roundNum = state.demoRoundNumber || 1;
  if (roundNum !== lastDemoRoundNumber) {
    lastDemoRoundNumber = roundNum;
    demoAutopilotMemory = {};
    demoLastSentJson = '';
    demoCtrl.rudderAngle = 0;
    demoCtrl.mainSheetAngle = 64;
    demoCtrl.jibSheetAngle = 58;
    demoCtrl.isGennakerHoisted = false;
    updateDemoRemoteSlidersUi();
    const elRound = document.getElementById('demoRoundBadge');
    if (elRound) elRound.textContent = `L1 · R${roundNum} ∞`;
  }
  if (state.status === 'FINISHED') {
    const badge = document.getElementById('demoActionBadge');
    if (badge) badge.textContent = '🏆 경기 완주! 잠시 후 다음 라운드 자동 시작...';
  }

  // Sync top remote telemetry directly from demo_hero state
  const players = Array.isArray(state.players) ? state.players : [];
  const hero = players.find(p => p.id === demoHeroId || p.isDemoHero);
  if (!hero) return;

  const elName = document.getElementById('demoRemPlayerName');
  const elRank = document.getElementById('demoRemRank');
  const elClock = document.getElementById('demoRemClock');
  const elStatus = document.getElementById('demoRemRaceStatus');
  const elSpeed = document.getElementById('demoRemSpeed');
  const elPos = document.getElementById('demoRemPos');
  const elTwa = document.getElementById('demoRemTwa');
  const elTrim = document.getElementById('demoRemTrimBadge');
  const elAdvice = document.getElementById('demoGennakerAdvice');

  if (elName) elName.textContent = hero.name || '리모콘호';
  if (elRank) elRank.textContent = `#${hero.finishRank || hero.rank || 1}`;
  if (elSpeed) elSpeed.textContent = (hero.speedKnots !== undefined ? hero.speedKnots : 0).toFixed(1);
  if (elPos) elPos.textContent = hero.pointOfSail || '풍상';
  if (elTwa) elTwa.textContent = `${hero.twaDeg !== undefined ? hero.twaDeg : 0}°`;

  if (elClock) {
    if (state.status === 'COUNTDOWN_30S') {
      elClock.textContent = `T-${state.countdownSeconds || 0}s`;
    } else if (state.startTime && (state.status === 'RACING' || hero.status === 'FINISHED')) {
      const sec = hero.elapsedSeconds ? parseFloat(hero.elapsedSeconds) : Math.max(0, (Date.now() - state.startTime) / 1000);
      const mins = Math.floor(sec / 60);
      const rem = (sec % 60).toFixed(1).padStart(4, '0');
      elClock.textContent = `${String(mins).padStart(2, '0')}:${rem}`;
    } else {
      elClock.textContent = 'WAIT';
    }
  }

  if (elStatus) {
    if (hero.status === 'FINISHED') elStatus.textContent = `🏆 ${hero.finishRank}위 골인`;
    else if (hero.isOcs) elStatus.textContent = '⚠️ OCS';
    else if (hero.isPenalized) elStatus.textContent = '⚠️ 360°';
    else if (state.status === 'RACING') elStatus.textContent = hero.legName || '레이스중';
    else if (state.status === 'COUNTDOWN_30S') elStatus.textContent = '스타트 카운트';
    else elStatus.textContent = '대기';
  }

  if (elTrim) {
    if (hero.inNoGo) {
      elTrim.textContent = '노고존';
      elTrim.className = 'text-[9px] font-black px-1.5 rounded bg-rose-950/90 text-rose-300 border border-rose-500/60';
    } else if (hero.isOptimalTrim) {
      elTrim.textContent = '⚡ 최적';
      elTrim.className = 'text-[9px] font-black px-1.5 rounded bg-emerald-950/90 text-emerald-300 border border-emerald-400/70';
    } else {
      elTrim.textContent = '트림 조절';
      elTrim.className = 'text-[9px] font-black px-1.5 rounded bg-amber-950/80 text-amber-300 border border-amber-500/60';
    }
  }

  if (elAdvice) {
    const twa = hero.twaDeg || 0;
    if (twa >= 85) {
      elAdvice.textContent = '⬇️ 풍하/브로드 리치! 제네이커 ON (+30% 가속)';
      elAdvice.className = 'text-[9px] text-fuchsia-300 font-black text-center mt-0.5 truncate';
    } else {
      elAdvice.textContent = '⬆️ 풍상/클로즈홀드 (제네이커 OFF 권장)';
      elAdvice.className = 'text-[9px] text-slate-300 font-bold text-center mt-0.5 truncate';
    }
  }
}
