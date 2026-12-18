// ----------------------------------------------------
// 4. Game Controls, State Sync & Bootstrap
// ----------------------------------------------------
let currentGameStatus = 'WAITING';
let currentGameCourseType = 'L1';

function handleGameStartStopToggle() {
  if (!hasAdminAccess()) return;
  if (currentGameStatus === 'COUNTDOWN_30S' || currentGameStatus === 'RACING') {
    triggerGameStop();
  } else {
    triggerGameStart();
  }
}

function triggerGameStart() {
  fetch('/api/game/start', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({})
  }).then(async (r) => {
    const res = await r.json().catch(() => ({}));
    if (r.status === 403) {
      handleAdminForbiddenResponse(res);
      return;
    }
    if (res && res.status) updateGameControlsUI(res.status);
  }).catch(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'GAME_START' }));
    }
  });
}

function triggerGameStop() {
  fetch('/api/game/stop', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({})
  }).then(async (r) => {
    const res = await r.json().catch(() => ({}));
    if (r.status === 403) {
      handleAdminForbiddenResponse(res);
      return;
    }
    if (res && res.state) handleGameStateUpdate(res.state);
    updateGameControlsUI('STOPPED');
  }).catch(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'GAME_STOP' }));
    }
  });
}

function triggerGameReset() {
  if (!hasAdminAccess()) return;
  if (currentGameStatus === 'COUNTDOWN_30S' || currentGameStatus === 'RACING') {
    alert('게임이 정지(Stop)된 상태에서만 대기/리셋이 가능합니다.');
    return;
  }
  fetch('/api/game/reset', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({})
  }).then(async (r) => {
    const res = await r.json().catch(() => ({}));
    if (r.status === 403) {
      handleAdminForbiddenResponse(res);
      return;
    }
    if (res && res.error) { alert(res.error); return; }
    if (res && res.state) handleGameStateUpdate(res.state);
    updateGameControlsUI('WAITING');
  }).catch(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'GAME_RESET' }));
    }
  });
}

function setGameCourse(courseType) {
  if (!hasAdminAccess()) return;
  currentGameCourseType = (courseType === 'L2') ? 'L2' : 'L1';
  updateGameCourseUI(currentGameCourseType);
  drawGameCourseGuideLine(currentGameCourseType);

  fetch('/api/game/course', {
    method: 'POST',
    headers: getAdminHeaders(),
    body: JSON.stringify({ courseType: currentGameCourseType })
  }).then(async (r) => {
    if (r.status === 403) {
      handleAdminForbiddenResponse(await r.json().catch(() => ({})));
    }
  }).catch(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'SET_COURSE_TYPE', courseType: currentGameCourseType }));
    }
  });
}

function updateGameCourseUI(courseType) {
  currentGameCourseType = (courseType === 'L2') ? 'L2' : 'L1';
  const btnL1 = document.getElementById('btnGameCourseL1');
  const btnL2 = document.getElementById('btnGameCourseL2');
  const activeInfo = document.getElementById('activeCourseInfo');

  const canAdmin = typeof hasAdminAccess === 'function' ? hasAdminAccess() : true;
  if (btnL1 && btnL2) {
    if (currentGameCourseType === 'L2') {
      btnL2.className = 'px-2.5 py-1 text-xs font-black rounded-md transition bg-indigo-600 text-white shadow';
      btnL1.className = 'px-2.5 py-1 text-xs font-bold rounded-md transition text-slate-400 hover:text-white';
    } else {
      btnL1.className = 'px-2.5 py-1 text-xs font-black rounded-md transition bg-indigo-600 text-white shadow';
      btnL2.className = 'px-2.5 py-1 text-xs font-bold rounded-md transition text-slate-400 hover:text-white';
    }
    [btnL1, btnL2].forEach(b => {
      b.disabled = !canAdmin;
      if (!canAdmin) b.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
    });
  }
  if (activeInfo) {
    activeInfo.textContent = (currentGameCourseType === 'L2')
      ? 'L2 코스 (Start➔M1➔M2➔M4➔M1➔M2➔M4➔M1➔M2➔피니시)'
      : 'L1 코스 (Start➔M1➔M2➔M4➔M1➔M2➔피니시)';
  }
}

let lastControlsUiKey = '';

function updateGameControlsUI(status) {
  currentGameStatus = status || 'WAITING';
  const startBtn = document.getElementById('btnGameStart');
  const startIcon = document.getElementById('btnGameStartIcon');
  const startText = document.getElementById('btnGameStartText');
  const resetBtn = document.getElementById('btnGameReset');
  const canAdmin = typeof hasAdminAccess === 'function' ? hasAdminAccess() : true;
  const uiKey = `${currentGameStatus}|${canAdmin}`;
  if (lastControlsUiKey === uiKey) return;
  lastControlsUiKey = uiKey;

  if (currentGameStatus === 'COUNTDOWN_30S' || currentGameStatus === 'RACING') {
    if (startBtn) {
      startBtn.className = 'px-4 py-1.5 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-black text-xs md:text-sm rounded-lg shadow-lg shadow-rose-950/60 transition flex items-center space-x-1.5 active:scale-95 cursor-pointer whitespace-nowrap';
    }
    if (startIcon) startIcon.className = 'fa-solid fa-stop text-white text-xs';
    if (startText) startText.textContent = '게임 Stop (정지)';
    if (resetBtn) {
      resetBtn.disabled = true;
      resetBtn.className = 'px-3 py-1.5 bg-slate-900 text-slate-500 border border-slate-800 rounded-md text-xs font-bold transition flex items-center space-x-1 opacity-40 cursor-not-allowed pointer-events-none whitespace-nowrap';
    }
  } else {
    if (startBtn) {
      startBtn.className = 'px-4 py-1.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs md:text-sm rounded-lg shadow-lg shadow-emerald-950/60 transition flex items-center space-x-1.5 active:scale-95 cursor-pointer whitespace-nowrap';
    }
    if (startIcon) startIcon.className = 'fa-solid fa-play text-slate-950 text-xs';
    if (startText) startText.textContent = '게임 Start (30초 카운트)';
    if (resetBtn) {
      resetBtn.disabled = !canAdmin;
      resetBtn.className = 'px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 rounded-md text-xs font-bold transition flex items-center space-x-1 active:scale-95 cursor-pointer whitespace-nowrap';
    }
  }

  if (!canAdmin) {
    if (startBtn) {
      startBtn.disabled = true;
      startBtn.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
    }
    if (resetBtn) {
      resetBtn.disabled = true;
      resetBtn.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
    }
  } else if (startBtn) {
    startBtn.disabled = false;
  }

  updateMarksDraggableState();
}

function setTrailMode(fullMode, syncToServer = true) {
  isFullTrailMode = !!fullMode;
  const canAdmin = typeof hasAdminAccess === 'function' ? hasAdminAccess() : true;

  const gameLabel = document.getElementById('gameTrailLabel');
  const gameBtn = document.getElementById('gameTrailBtn');
  if (gameLabel) gameLabel.textContent = isFullTrailMode ? '항적 ON' : '항적 OFF';
  if (gameBtn) {
    gameBtn.className = isFullTrailMode
      ? 'px-2.5 py-1.5 bg-cyan-950 hover:bg-cyan-900 text-cyan-200 border border-cyan-700/80 rounded-md text-xs font-bold transition flex items-center space-x-1 whitespace-nowrap'
      : 'px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-md text-xs font-bold transition flex items-center space-x-1 whitespace-nowrap';
    gameBtn.disabled = !canAdmin;
    if (!canAdmin) gameBtn.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
  }

  const trailLabel = document.getElementById('trailToggleLabel');
  const trailIcon = document.getElementById('trailToggleIcon');
  const trailBtn = document.getElementById('trailToggleBtn');
  if (trailLabel) trailLabel.textContent = isFullTrailMode ? '전체 항적 (ON)' : '200m 웨이크 (OFF)';
  if (trailIcon) trailIcon.className = isFullTrailMode ? 'fa-solid fa-toggle-on text-cyan-300' : 'fa-solid fa-toggle-off text-slate-400';
  if (trailBtn) {
    trailBtn.disabled = !canAdmin;
    trailBtn.classList.toggle('opacity-40', !canAdmin);
    trailBtn.classList.toggle('cursor-not-allowed', !canAdmin);
    trailBtn.classList.toggle('pointer-events-none', !canAdmin);
  }

  if (gameEngineState && Array.isArray(gameEngineState.players)) {
    gameEngineState.players.forEach(p => {
      if (gamePlayerTrails[p.id]) {
        try { map.removeLayer(gamePlayerTrails[p.id]); } catch (_) {}
        delete gamePlayerTrails[p.id];
      }
      renderGamePlayerTrail(p, isFullTrailMode);
    });
  }

  if (syncToServer && hasAdminAccess()) {
    fetch('/api/game/trail-mode', {
      method: 'POST',
      headers: getAdminHeaders(),
      body: JSON.stringify({ isFullTrailMode })
    }).then(async (r) => {
      if (r.status === 403) {
        handleAdminForbiddenResponse(await r.json().catch(() => ({})));
      }
    }).catch(() => {});
  }
}

function toggleTrailMode() {
  if (!hasAdminAccess()) return;
  setTrailMode(!isFullTrailMode, true);
}

function handleGameStateUpdate(state) {
  if (!state) return;
  gameEngineState = state;

  if (state.status === 'WAITING' && (!state.players || state.players.every(p => p.trailLength === 0 || (p.trail && p.trail.length <= 1)))) {
    gameBusTrailCache.clear();
  }
  hydrateDeltaTrails(state.players, gamePlayerTrailCache, 300);
  hydrateDeltaTrails(state.hangangBuses, gameBusTrailCache, 100);

  if (state.wind) {
    if (state.wind.direction !== undefined) {
      TRUE_WIND_FROM = state.wind.direction;
      BASE_WIND_FROM = state.wind.direction;
    }
    if (state.wind.speedKnots !== undefined) {
      TRUE_WIND_SPEED = state.wind.speedKnots;
      BASE_WIND_SPEED = state.wind.speedKnots;
    }
    updateWindHudDisplay();
  }

  if (state.isFullTrailMode !== undefined && state.isFullTrailMode !== isFullTrailMode) {
    setTrailMode(state.isFullTrailMode, false);
  }

  if (state.status) {
    updateGameControlsUI(state.status);
  }

  const count = state.players ? state.players.length : 0;
  const countBadge = document.getElementById('gamePlayerCountBadge');
  if (countBadge) countBadge.textContent = `👥 참여자 ${count}명`;

  const statusInd = document.getElementById('gameStatusIndicator');
  if (state.status === 'WAITING') {
    if (statusInd) statusInd.textContent = `대기: 출발선 30m 후방 (${state.courseType || 'L1'} 코스)`;
    applyGameClock({ status: 'WAITING', timerText: '00:30', timerLabel: '게임 카운트다운 대기', startTimeText: '--:--:--' });
  } else if (state.status === 'STOPPED') {
    if (statusInd) statusInd.textContent = '일시 정지 (STOPPED)';
    applyGameClock({ status: 'STOPPED', timerText: 'STOPPED', timerLabel: '게임 일시 정지', startTimeText: '--:--:--' });
  } else if (state.status === 'COUNTDOWN_30S' || state.status === 'COUNTDOWN_60S') {
    const sec = state.countdownSeconds !== undefined ? state.countdownSeconds : 30;
    if (statusInd) statusInd.textContent = `카운트다운: ${sec}초`;
    applyGameClock({ status: state.status, timerText: `00:${String(sec).padStart(2, '0')}`, timerLabel: '게임 스타트 카운트다운 (30초)', startTimeText: '--:--:--' });
  } else if (state.status === 'RACING') {
    if (statusInd) statusInd.textContent = '레이스 진행중 (RACING)';
    const elapsedSec = state.startTime ? Math.max(0, Math.round((Date.now() - state.startTime) / 1000)) : 0;
    const h = Math.floor(elapsedSec / 3600);
    const m = Math.floor((elapsedSec % 3600) / 60);
    const s = elapsedSec % 60;
    const timeStr = (h > 0)
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    applyGameClock({
      status: 'RACING',
      timerText: timeStr,
      timerLabel: '🎮 게임 진행 중 (RACING)',
      startTimeText: new Date(state.startTime || Date.now()).toLocaleTimeString()
    });
  } else if (state.status === 'FINISHED') {
    if (statusInd) statusInd.textContent = '경기 종료 (FINISHED)';
    applyGameClock({ status: 'FINISHED', timerText: 'FINISH', timerLabel: '🏁 경기 종료', startTimeText: lastRenderedStartTimeText || '--:--:--' });
  }

  const briefBtn = document.getElementById('btnCoachBriefing');
  if (briefBtn) {
    const highlight = state.status === 'FINISHED' || state.hasBriefing;
    briefBtn.className = highlight
      ? 'hidden sm:flex px-2.5 py-1 bg-amber-600/30 hover:bg-amber-500/45 text-amber-200 border border-amber-400/80 rounded-md text-xs font-black transition items-center space-x-1 whitespace-nowrap shadow-md animate-pulse'
      : 'hidden sm:flex px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-600/70 rounded-md text-xs font-bold transition items-center space-x-1 whitespace-nowrap';
  }
  if (state.status === 'WAITING' || state.status === 'COUNTDOWN_30S') {
    if (typeof latestRaceBriefing !== 'undefined') latestRaceBriefing = null;
    if (typeof briefingModalAutoOpened !== 'undefined') briefingModalAutoOpened = false;
    if (typeof closeCoachBriefingModal === 'function') closeCoachBriefingModal();
  }

  if (state.courseType && state.courseType !== currentGameCourseType) {
    updateGameCourseUI(state.courseType);
    drawGameCourseGuideLine(state.courseType);
  }
  if (state.marks) {
    renderMarks(state.marks);
  }
  if (state.players) {
    renderGamePlayers(state.players);
    renderGameLeaderboard(state.players);
  }
  if (state.hangangBuses) {
    renderHangangBuses(state.hangangBuses);
  }
  if (typeof syncDemoModeFromState === 'function') {
    syncDemoModeFromState(state);
  }
}

// Bootstrap
renderMarks(PLUS_MARKS);
if (typeof centerMapOnCourse === 'function') centerMapOnCourse(PLUS_MARKS, 16);
drawGameCourseGuideLine('L1');
renderLandHazardZones();
setTrailMode(false, false);
initLeaderboardResizer();
applyAccessPermissions();
fetchAdminStatus();
renderPlayerJoinQr(getPlayerRemoteUrl());
fetchTunnelDetails();

if (window.innerWidth <= 768) {
  switchMobileTab('map');
}

fetch(`/health?t=${Date.now()}`, { cache: 'no-store' }).then(r => r.json()).then(res => {
  if (res && res.version) {
    if (typeof handleServerVersionInfo === 'function') {
      handleServerVersionInfo(res.version);
    } else {
      const vb = document.getElementById('gameVersionBadge');
      if (vb) vb.textContent = `v${res.version}`;
    }
  }
}).catch(() => {});

fetch('/api/marks').then(r => r.json()).then(res => {
  if (res && res.success && res.marks) {
    renderMarks(res.marks);
    recomputeWindVectors();
    drawGameCourseGuideLine();
    if (typeof hasUserInteractedWithMap !== 'undefined' && !hasUserInteractedWithMap && typeof centerMapOnCourse === 'function') {
      centerMapOnCourse(res.marks, 16);
    }
  }
}).catch(() => {});

fetch('/api/game/state').then(r => r.json()).then(res => {
  if (res && res.success) handleGameStateUpdate(res);
}).catch(() => {});

connect();
