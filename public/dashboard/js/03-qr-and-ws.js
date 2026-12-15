// ----------------------------------------------------
// 3. Access Permissions, Player Join QR, Collapsible Panels & WebSocket
// ----------------------------------------------------
const isLocalAdmin = (
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname === '::1' ||
  window.location.hostname === ''
);

let ws = null;
let currentTunnelInfo = { active: false, status: 'STARTING', tunnelUrl: null, remoteUrl: null };
let currentMobileTab = 'map';
let isLeaderboardCollapsed = false;
let isWindHudCollapsed = false;
let isQrHubCollapsed = false;
let customLeaderboardHeight = null;

function applyAccessPermissions() {
  const modeBadge = document.getElementById('accessModeBadge');
  const modeIcon = document.getElementById('accessModeIcon');
  const modeText = document.getElementById('accessModeText');

  if (!isLocalAdmin) {
    if (modeBadge) modeBadge.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-600/70 whitespace-nowrap flex items-center shadow';
    if (modeIcon) modeIcon.className = 'fa-solid fa-eye mr-1 text-amber-400';
    if (modeText) modeText.textContent = '관전 모드 (원격)';

    ['btnGameStart', 'btnGameReset', 'btnGameCourseL1', 'btnGameCourseL2', 'gameTrailBtn', 'trailToggleBtn', 'windAdjustBtn'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.disabled = true;
        btn.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
      }
    });
  } else {
    if (modeBadge) modeBadge.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-600/70 whitespace-nowrap flex items-center shadow';
    if (modeIcon) modeIcon.className = 'fa-solid fa-shield-halved mr-1 text-emerald-400';
    if (modeText) modeText.textContent = '운영자 모드';
  }
}

function getPlayerRemoteUrl() {
  if (currentTunnelInfo && currentTunnelInfo.remoteUrl) return currentTunnelInfo.remoteUrl;
  return `${window.location.protocol}//${window.location.host}/remote`;
}

function renderPlayerJoinQr(remoteUrl) {
  const container = document.getElementById('remoteQrCode');
  if (!container) return;
  container.innerHTML = '';
  const targetUrl = remoteUrl || getPlayerRemoteUrl();

  if (typeof QRCode !== 'undefined') {
    try {
      new QRCode(container, {
        text: targetUrl,
        width: 128,
        height: 128,
        colorDark: '#020617',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
      return;
    } catch (e) {
      console.warn('[QR] Render failed:', e);
    }
  }
  container.innerHTML = `<div class="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-200 text-[10px] p-2 text-center rounded"><span class="font-bold text-purple-300">REMOTE</span><span class="break-all mt-1">${targetUrl}</span></div>`;
}

function updateTunnelUI(info) {
  if (!info) return;
  currentTunnelInfo = info;
  const statusBadge = document.getElementById('tunnelStatusBadge');
  const domainText = document.getElementById('tunnelDomainText');
  const qrMini = document.getElementById('qrMiniSummary');
  const remoteUrl = info.remoteUrl || `${window.location.protocol}//${window.location.host}/remote`;

  if (info.active && info.tunnelUrl) {
    if (statusBadge) {
      statusBadge.className = 'text-[9px] px-1.5 py-0.5 rounded font-black bg-emerald-950/45 text-emerald-300 border border-emerald-500/70 flex items-center shadow';
      statusBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse mr-1"></span>Cloudflare';
    }
    if (domainText) {
      domainText.textContent = remoteUrl.replace(/^https?:\/\//, '');
      domainText.title = remoteUrl;
    }
    if (qrMini) {
      qrMini.textContent = 'Cloudflare ON';
      qrMini.classList.remove('hidden');
    }
  } else {
    if (statusBadge) {
      statusBadge.className = 'text-[9px] px-1.5 py-0.5 rounded font-bold bg-amber-950/45 text-amber-300 border border-amber-500/70 flex items-center shadow';
      statusBadge.innerHTML = '<i class="fa-solid fa-wifi mr-1"></i>로컬/터널';
    }
    if (domainText) {
      domainText.textContent = remoteUrl.replace(/^https?:\/\//, '');
      domainText.title = remoteUrl;
    }
    if (qrMini) {
      qrMini.textContent = '대기';
      qrMini.classList.remove('hidden');
    }
  }

  renderPlayerJoinQr(remoteUrl);
}

async function fetchTunnelDetails() {
  try {
    const res = await fetch('/api/tunnel');
    const data = await res.json();
    if (data && data.success) updateTunnelUI(data);
  } catch (_) {}
}

async function copyRemoteUrl() {
  const url = getPlayerRemoteUrl();
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
    } else {
      const t = document.createElement('textarea');
      t.value = url;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      document.body.removeChild(t);
    }
    const labelEl = document.getElementById('remoteCopyLabel');
    if (labelEl) {
      const old = labelEl.textContent;
      labelEl.textContent = '복사 완료!';
      setTimeout(() => { labelEl.textContent = old; }, 1800);
    }
  } catch (_) {
    prompt('리모콘 입장 주소:', url);
  }
}

function toggleLeaderboardCollapse(forceState) {
  isLeaderboardCollapsed = (forceState !== undefined) ? forceState : !isLeaderboardCollapsed;
  const card = document.getElementById('leaderboardCard');
  const list = document.getElementById('leaderboardList');
  const handle = document.getElementById('leaderboardResizeHandle');
  const icon = document.getElementById('toggleLeaderboardIcon');
  const miniSummary = document.getElementById('leaderboardMiniSummary');

  if (isLeaderboardCollapsed) {
    if (list) list.classList.add('hidden');
    if (handle) handle.classList.add('hidden');
    if (miniSummary && miniSummary.textContent) miniSummary.classList.remove('hidden');
    if (card) {
      card.style.height = '';
      card.style.maxHeight = '';
      card.classList.remove('max-h-[min(42vh,360px)]');
      card.classList.add('max-h-10');
    }
    if (icon) icon.className = 'fa-solid fa-chevron-down text-xs text-cyan-400';
  } else {
    if (list) list.classList.remove('hidden');
    if (handle) handle.classList.remove('hidden');
    if (miniSummary) miniSummary.classList.add('hidden');
    if (card) {
      card.classList.remove('max-h-10');
      if (window.innerWidth <= 768) {
        card.classList.remove('max-h-[min(42vh,360px)]');
        card.style.maxHeight = '';
        card.style.height = '';
      } else if (customLeaderboardHeight) {
        card.style.maxHeight = 'none';
        card.style.height = `${customLeaderboardHeight}px`;
      } else {
        card.classList.add('max-h-[min(42vh,360px)]');
        card.style.height = '';
      }
    }
    if (icon) icon.className = 'fa-solid fa-chevron-up text-xs';
  }
}

function toggleWindHudCollapse(forceState) {
  isWindHudCollapsed = (forceState !== undefined) ? forceState : !isWindHudCollapsed;
  const body = document.getElementById('windHudBody');
  const icon = document.getElementById('toggleWindHudIcon');
  if (body) body.classList.toggle('hidden', isWindHudCollapsed);
  if (icon) icon.className = isWindHudCollapsed ? 'fa-solid fa-chevron-down text-xs text-cyan-400' : 'fa-solid fa-chevron-up text-xs';
}

function toggleQrHubCollapse(forceState) {
  isQrHubCollapsed = (forceState !== undefined) ? forceState : !isQrHubCollapsed;
  const body = document.getElementById('qrHubBody');
  const icon = document.getElementById('toggleQrHubIcon');
  if (body) body.classList.toggle('hidden', isQrHubCollapsed);
  if (icon) icon.className = isQrHubCollapsed ? 'fa-solid fa-chevron-down text-xs text-cyan-400' : 'fa-solid fa-chevron-up text-xs';
}

function initLeaderboardResizer() {
  const handle = document.getElementById('leaderboardResizeHandle');
  const card = document.getElementById('leaderboardCard');
  if (!handle || !card) return;
  let dragging = false;
  let startY = 0;
  let startH = 0;

  handle.addEventListener('mousedown', (e) => {
    if (window.innerWidth <= 768 || isLeaderboardCollapsed) return;
    dragging = true;
    startY = e.clientY;
    startH = card.getBoundingClientRect().height;
    card.style.transition = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const nextH = Math.max(130, Math.min(window.innerHeight - 90, startH + (e.clientY - startY)));
    customLeaderboardHeight = nextH;
    card.classList.remove('max-h-[min(42vh,360px)]');
    card.style.maxHeight = 'none';
    card.style.height = `${nextH}px`;
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    card.style.transition = '';
    if (customLeaderboardHeight) {
      try { localStorage.setItem('gameLeaderboardHeight', String(customLeaderboardHeight)); } catch (_) {}
    }
  });

  handle.addEventListener('dblclick', () => {
    customLeaderboardHeight = null;
    try { localStorage.removeItem('gameLeaderboardHeight'); } catch (_) {}
    card.style.height = '';
    card.style.maxHeight = '';
    card.classList.add('max-h-[min(42vh,360px)]');
  });
}

function switchMobileTab(tab) {
  const isMobile = window.innerWidth <= 768;
  if (isMobile && tab !== 'map' && currentMobileTab === tab) tab = 'map';
  currentMobileTab = tab;

  const lbCard = document.getElementById('leaderboardCard');
  const rightCol = document.getElementById('rightWidgetColumn');
  const windHud = document.getElementById('liveWindHud');
  const qrCard = document.getElementById('qrHubCard');
  const clockContainer = document.getElementById('officialClockContainer');
  const floatingMapBtn = document.getElementById('floatingMapModeContainer');

  ['mNavMap', 'mNavLeaderboard', 'mNavWind', 'mNavQr'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.classList.remove('text-cyan-400'); el.classList.add('text-slate-400'); }
  });

  if (!isMobile) {
    if (lbCard) lbCard.classList.remove('hidden', 'mobile-full-width-panel');
    if (rightCol) rightCol.classList.remove('hidden');
    if (windHud) windHud.classList.remove('hidden');
    if (qrCard) qrCard.classList.remove('hidden');
    if (clockContainer) clockContainer.classList.remove('opacity-0', 'pointer-events-none', 'hidden');
    if (floatingMapBtn) floatingMapBtn.classList.remove('opacity-0', 'pointer-events-none');
    return;
  }

  if (tab === 'map') {
    document.getElementById('mNavMap')?.classList.add('text-cyan-400');
    lbCard?.classList.add('hidden');
    rightCol?.classList.add('hidden');
    clockContainer?.classList.remove('opacity-0', 'pointer-events-none', 'hidden');
    floatingMapBtn?.classList.remove('opacity-0', 'pointer-events-none');
  } else if (tab === 'leaderboard') {
    document.getElementById('mNavLeaderboard')?.classList.add('text-cyan-400');
    if (lbCard) { lbCard.classList.remove('hidden'); lbCard.classList.add('mobile-full-width-panel'); toggleLeaderboardCollapse(false); }
    rightCol?.classList.add('hidden');
    clockContainer?.classList.add('opacity-0', 'pointer-events-none');
    floatingMapBtn?.classList.add('opacity-0', 'pointer-events-none');
  } else if (tab === 'wind') {
    document.getElementById('mNavWind')?.classList.add('text-cyan-400');
    lbCard?.classList.add('hidden');
    rightCol?.classList.remove('hidden');
    if (windHud) { windHud.classList.remove('hidden'); toggleWindHudCollapse(false); }
    qrCard?.classList.add('hidden');
    clockContainer?.classList.add('opacity-0', 'pointer-events-none');
    floatingMapBtn?.classList.add('opacity-0', 'pointer-events-none');
  } else if (tab === 'qr') {
    document.getElementById('mNavQr')?.classList.add('text-cyan-400');
    lbCard?.classList.add('hidden');
    rightCol?.classList.remove('hidden');
    windHud?.classList.add('hidden');
    if (qrCard) { qrCard.classList.remove('hidden'); toggleQrHubCollapse(false); }
    clockContainer?.classList.add('opacity-0', 'pointer-events-none');
    floatingMapBtn?.classList.add('opacity-0', 'pointer-events-none');
  }
}

window.addEventListener('resize', () => {
  switchMobileTab(window.innerWidth > 768 ? 'map' : currentMobileTab);
});

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'TUNNEL_STATUS' && msg.data) {
        updateTunnelUI(msg.data);
      } else if (msg.type === 'TICK_1HZ' && msg.game) {
        handleGameStateUpdate(msg.game);
      } else if ((msg.type === 'GAME_STATE_UPDATE' || msg.type === 'GAME_TICK') && msg.data) {
        handleGameStateUpdate(msg.data);
      } else if (msg.type === 'GAME_COUNTDOWN_SYNC' && msg.data) {
        handleGameCountdownSync(msg.data);
      } else if (msg.type === 'GAME_START_GUN') {
        triggerGameStartGunCelebration();
      } else if (msg.type === 'GAME_FINISH_EVENT' && msg.data) {
        showGameFinishBanner(msg.data);
      } else if (msg.type === 'GAME_PENALTY_ALERT' && msg.data) {
        showGamePenaltyAlert(msg.data);
      } else if (msg.type === 'TRAIL_MODE_UPDATE' && msg.data && msg.data.isFullTrailMode !== undefined) {
        setTrailMode(msg.data.isFullTrailMode, false);
      } else if (msg.type === 'MARKS_UPDATED' && msg.marks) {
        renderMarks(msg.marks);
        recomputeWindVectors();
        drawGameCourseGuideLine();
      }
    } catch (_) {}
  };

  ws.onclose = () => {
    setTimeout(connect, 2000);
  };
}
