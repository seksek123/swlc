// ----------------------------------------------------
// 3. Access Permissions, Player Join QR, Collapsible Panels & WebSocket
// ----------------------------------------------------
const ADMIN_KEY_STORAGE = 'yrg_admin_key';
const isLocalHostClient = (
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname === '::1' ||
  window.location.hostname === ''
);
let isLocalServerAdmin = isLocalHostClient;
let isAdminKeyEnabled = false;
let isRemoteAdminUnlocked = false;
let storedAdminKey = '';
try { storedAdminKey = sessionStorage.getItem(ADMIN_KEY_STORAGE) || ''; } catch (_) {}

let ws = null;
let currentTunnelInfo = { active: false, status: 'STARTING', tunnelUrl: null, remoteUrl: null, lanRemoteUrl: null };
let qrMode = 'tunnel'; // 'tunnel' (Cloudflare public HTTPS) | 'lan' (Same Wi-Fi LAN IP)
let tunnelPollTimer = null;
let currentMobileTab = 'map';
let isLeaderboardCollapsed = false;
let isWindHudCollapsed = false;
let isQrHubCollapsed = false;
let customLeaderboardHeight = null;

function hasAdminAccess() {
  return isLocalServerAdmin || isRemoteAdminUnlocked;
}

function getAdminHeaders(extra) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
  if (storedAdminKey) {
    headers['x-admin-key'] = storedAdminKey;
  }
  return headers;
}

function syncWsAdminAuth() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (!isLocalServerAdmin && storedAdminKey) {
    ws.send(JSON.stringify({ type: 'ADMIN_AUTH', adminKey: storedAdminKey }));
  } else if (!isLocalServerAdmin && !storedAdminKey) {
    ws.send(JSON.stringify({ type: 'ADMIN_LOGOUT' }));
  }
}

function handleAdminForbiddenResponse(data) {
  if (isLocalServerAdmin) return;
  storedAdminKey = '';
  try { sessionStorage.removeItem(ADMIN_KEY_STORAGE); } catch (_) {}
  isRemoteAdminUnlocked = false;
  if (data && typeof data.adminKeyEnabled === 'boolean') {
    isAdminKeyEnabled = data.adminKeyEnabled;
  }
  applyAccessPermissions();
  if (isAdminKeyEnabled) {
    openAdminAuthModal('운영자 PIN(ADMIN_KEY) 인증이 필요합니다.');
  }
}

async function fetchAdminStatus() {
  try {
    const res = await fetch('/api/admin/status', {
      headers: storedAdminKey ? { 'x-admin-key': storedAdminKey } : {}
    });
    const data = await res.json();
    if (!data || !data.success) return;
    isLocalServerAdmin = !!data.isLocal;
    isAdminKeyEnabled = !!data.adminKeyEnabled;
    isRemoteAdminUnlocked = !isLocalServerAdmin && !!data.isAdmin;
    if (!isLocalServerAdmin && storedAdminKey && !data.isAdmin) {
      storedAdminKey = '';
      try { sessionStorage.removeItem(ADMIN_KEY_STORAGE); } catch (_) {}
    }
    applyAccessPermissions();
    if (typeof updateGameControlsUI === 'function' && typeof currentGameStatus !== 'undefined') {
      updateGameControlsUI(currentGameStatus);
    }
    if (typeof updateMarksDraggableState === 'function') {
      updateMarksDraggableState();
    }
    syncWsAdminAuth();
  } catch (_) {}
}

function applyAccessPermissions() {
  const modeBadge = document.getElementById('accessModeBadge');
  const modeIcon = document.getElementById('accessModeIcon');
  const modeText = document.getElementById('accessModeText');
  const authBtn = document.getElementById('btnAdminAuth');
  const authIcon = document.getElementById('btnAdminAuthIcon');
  const authText = document.getElementById('btnAdminAuthText');
  const canAdmin = hasAdminAccess();

  if (isLocalServerAdmin) {
    if (modeBadge) modeBadge.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-600/70 whitespace-nowrap flex items-center shadow';
    if (modeIcon) modeIcon.className = 'fa-solid fa-shield-halved mr-1 text-emerald-400';
    if (modeText) modeText.textContent = '운영자 모드';
    if (authBtn) authBtn.classList.add('hidden');
  } else if (isRemoteAdminUnlocked) {
    if (modeBadge) modeBadge.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-emerald-950/80 text-emerald-300 border border-emerald-600/70 whitespace-nowrap flex items-center shadow';
    if (modeIcon) modeIcon.className = 'fa-solid fa-shield-halved mr-1 text-emerald-400';
    if (modeText) modeText.textContent = '운영자 모드 (원격)';
    if (authBtn) {
      authBtn.classList.remove('hidden');
      authBtn.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-amber-200 hover:text-white border border-amber-500/60 whitespace-nowrap flex items-center gap-1 transition cursor-pointer shadow';
      authBtn.title = '원격 운영자 인증 해제';
    }
    if (authIcon) authIcon.className = 'fa-solid fa-unlock text-amber-300';
    if (authText) authText.textContent = '인증 해제';
  } else {
    if (modeBadge) modeBadge.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-600/70 whitespace-nowrap flex items-center shadow';
    if (modeIcon) modeIcon.className = 'fa-solid fa-eye mr-1 text-amber-400';
    if (modeText) modeText.textContent = '관전 모드 (원격)';
    if (authBtn) {
      if (isAdminKeyEnabled) {
        authBtn.classList.remove('hidden');
        authBtn.className = 'text-[10px] font-black px-2 py-0.5 rounded bg-cyan-950/85 hover:bg-cyan-800/90 text-cyan-200 hover:text-white border border-cyan-500/70 whitespace-nowrap flex items-center gap-1 transition cursor-pointer shadow';
        authBtn.title = '원격 운영자 PIN(ADMIN_KEY) 인증';
        if (authIcon) authIcon.className = 'fa-solid fa-key text-cyan-300';
        if (authText) authText.textContent = '운영자 인증';
      } else {
        authBtn.classList.add('hidden');
      }
    }
  }

  ['btnGameStart', 'btnGameReset', 'btnGameCourseL1', 'btnGameCourseL2', 'gameTrailBtn', 'trailToggleBtn', 'windAdjustBtn', 'windAdjustPill', 'btnDemoMode', 'btnResetCourseDir'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!canAdmin) {
      if ('disabled' in el) el.disabled = true;
      el.classList.add('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
    } else {
      if ('disabled' in el) el.disabled = false;
      el.classList.remove('opacity-40', 'cursor-not-allowed', 'pointer-events-none');
    }
  });

  if (canAdmin && typeof updateGameControlsUI === 'function' && typeof currentGameStatus !== 'undefined') {
    updateGameControlsUI(currentGameStatus);
  }
  if (typeof updateMarksDraggableState === 'function') {
    updateMarksDraggableState();
  }
}

function handleAdminAuthButtonClick() {
  if (isRemoteAdminUnlocked) {
    clearAdminAuth();
  } else {
    openAdminAuthModal();
  }
}

function openAdminAuthModal(errorMessage) {
  const modal = document.getElementById('adminAuthModal');
  const input = document.getElementById('adminKeyInput');
  const errEl = document.getElementById('adminAuthError');
  if (modal) modal.classList.remove('hidden');
  if (input) {
    input.value = '';
    setTimeout(() => { try { input.focus(); } catch (_) {} }, 30);
  }
  if (errEl) {
    if (errorMessage) {
      errEl.textContent = errorMessage;
      errEl.classList.remove('hidden');
    } else {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
  }
}

function closeAdminAuthModal() {
  const modal = document.getElementById('adminAuthModal');
  const errEl = document.getElementById('adminAuthError');
  if (modal) modal.classList.add('hidden');
  if (errEl) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
  }
}

function clearAdminAuth() {
  storedAdminKey = '';
  try { sessionStorage.removeItem(ADMIN_KEY_STORAGE); } catch (_) {}
  isRemoteAdminUnlocked = false;
  syncWsAdminAuth();
  applyAccessPermissions();
  closeAdminAuthModal();
}

async function submitAdminAuth(event) {
  if (event && event.preventDefault) event.preventDefault();
  const input = document.getElementById('adminKeyInput');
  const errEl = document.getElementById('adminAuthError');
  const candidate = input ? input.value.trim() : '';
  if (!candidate) {
    if (errEl) {
      errEl.textContent = '운영자 PIN(ADMIN_KEY)을 입력해주세요.';
      errEl.classList.remove('hidden');
    }
    if (input) input.focus();
    return;
  }

  try {
    const res = await fetch('/api/admin/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminKey: candidate })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data && data.isAdmin) {
      storedAdminKey = candidate;
      try { sessionStorage.setItem(ADMIN_KEY_STORAGE, candidate); } catch (_) {}
      isRemoteAdminUnlocked = !isLocalServerAdmin;
      isAdminKeyEnabled = true;
      closeAdminAuthModal();
      applyAccessPermissions();
      syncWsAdminAuth();
    } else {
      if (errEl) {
        errEl.textContent = (data && data.message) ? data.message : '운영자 PIN(ADMIN_KEY)이 올바르지 않습니다.';
        errEl.classList.remove('hidden');
      }
      if (input) input.select();
    }
  } catch (_) {
    if (errEl) {
      errEl.textContent = '서버 인증 요청 중 네트워크 오류가 발생했습니다.';
      errEl.classList.remove('hidden');
    }
  }
}

function isLoopbackHostUrl(url) {
  if (!url) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\b/i.test(url);
}

function getPlayerRemoteUrl() {
  const hostRemote = `${window.location.protocol}//${window.location.host}/remote`;
  const tunnelRemote = (currentTunnelInfo && currentTunnelInfo.active && currentTunnelInfo.remoteUrl) ? currentTunnelInfo.remoteUrl : null;
  const lanRemote = (currentTunnelInfo && currentTunnelInfo.lanRemoteUrl) ? currentTunnelInfo.lanRemoteUrl : null;

  if (qrMode === 'lan') {
    if (lanRemote) return lanRemote;
    if (!isLoopbackHostUrl(hostRemote)) return hostRemote;
    return tunnelRemote || null;
  }

  // Default ('tunnel') mode: prefer active Cloudflare URL, else host URL if opened via non-localhost IP, else LAN fallback
  if (tunnelRemote) return tunnelRemote;
  if (!isLoopbackHostUrl(hostRemote)) return hostRemote;
  return lanRemote || null;
}

function setQrMode(mode) {
  qrMode = (mode === 'lan') ? 'lan' : 'tunnel';
  const btnTunnel = document.getElementById('btnQrModeTunnel');
  const btnLan = document.getElementById('btnQrModeLan');
  if (btnTunnel && btnLan) {
    if (qrMode === 'lan') {
      btnLan.className = 'py-1 text-[10px] font-black rounded-md transition bg-cyan-600 text-white shadow';
      btnTunnel.className = 'py-1 text-[10px] font-bold rounded-md transition text-slate-300 hover:text-white';
    } else {
      btnTunnel.className = 'py-1 text-[10px] font-black rounded-md transition bg-purple-600 text-white shadow';
      btnLan.className = 'py-1 text-[10px] font-bold rounded-md transition text-slate-300 hover:text-white';
    }
  }
  updateTunnelUI(currentTunnelInfo);
}

function renderPlayerJoinQr(remoteUrl) {
  const container = document.getElementById('remoteQrCode');
  if (!container) return;
  container.innerHTML = '';
  const targetUrl = remoteUrl || getPlayerRemoteUrl();

  if (!targetUrl) {
    container.innerHTML = '<div class="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-amber-300 text-[11px] font-bold p-2 text-center rounded-lg"><i class="fa-solid fa-spinner fa-spin text-lg mb-1.5 text-cyan-400"></i><span>접속 주소 생성 중...</span></div>';
    return;
  }

  if (typeof QRCode !== 'undefined') {
    try {
      new QRCode(container, {
        text: targetUrl,
        width: 144,
        height: 144,
        colorDark: '#020617',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.L
      });
      return;
    } catch (e) {
      console.warn('[QR] Render failed:', e);
    }
  }
  container.innerHTML = `<div class="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-200 text-[10px] p-2 text-center rounded"><span class="font-bold text-purple-300">REMOTE</span><span class="break-all mt-1">${targetUrl}</span></div>`;
}

function startTunnelPolling() {
  if (tunnelPollTimer) return;
  tunnelPollTimer = setInterval(() => {
    if (currentTunnelInfo && currentTunnelInfo.active) {
      clearInterval(tunnelPollTimer);
      tunnelPollTimer = null;
      return;
    }
    fetchTunnelDetails();
  }, 2500);
}

function updateTunnelUI(info) {
  if (!info) return;
  currentTunnelInfo = info;
  const statusBadge = document.getElementById('tunnelStatusBadge');
  const domainText = document.getElementById('tunnelDomainText');
  const qrMini = document.getElementById('qrMiniSummary');
  const helpEl = document.getElementById('qrHelpText');
  const effectiveUrl = getPlayerRemoteUrl();

  if (info.active && info.tunnelUrl) {
    if (tunnelPollTimer) {
      clearInterval(tunnelPollTimer);
      tunnelPollTimer = null;
    }
    if (statusBadge) {
      statusBadge.className = 'text-[9px] px-1.5 py-0.5 rounded font-black bg-emerald-950/45 text-emerald-300 border border-emerald-500/70 flex items-center shadow';
      statusBadge.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse mr-1"></span>Cloudflare';
    }
    if (qrMini) {
      qrMini.textContent = 'Cloudflare ON';
      qrMini.classList.remove('hidden');
    }
    if (helpEl) {
      helpEl.textContent = (qrMode === 'lan' && info.lanRemoteUrl)
        ? '같은 Wi-Fi 스마트폰으로 스캔하세요'
        : 'LTE/5G/Wi-Fi 어떤 폰으로도 스캔 가능';
    }
  } else {
    startTunnelPolling();
    if (statusBadge) {
      statusBadge.className = 'text-[9px] px-1.5 py-0.5 rounded font-bold bg-amber-950/45 text-amber-300 border border-amber-500/70 flex items-center shadow';
      statusBadge.innerHTML = info.lanRemoteUrl
        ? '<i class="fa-solid fa-wifi mr-1"></i>Wi-Fi 가능'
        : '<i class="fa-solid fa-spinner fa-spin mr-1"></i>터널 연결 중';
    }
    if (qrMini) {
      qrMini.textContent = info.lanRemoteUrl ? 'Wi-Fi' : '연결중';
      qrMini.classList.remove('hidden');
    }
    if (helpEl) {
      helpEl.textContent = info.lanRemoteUrl
        ? '터널 연결 중 (같은 Wi-Fi 즉시 입장 가능)'
        : '외부 접속 터널 주소 생성 중...';
    }
  }

  if (domainText) {
    domainText.textContent = effectiveUrl ? effectiveUrl.replace(/^https?:\/\//, '') : '외부 접속 주소 대기 중...';
    domainText.title = effectiveUrl || 'Cloudflare Quick Tunnel 생성 대기중';
  }

  renderPlayerJoinQr(effectiveUrl);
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
  if (!url) {
    alert('외부/로컬 접속 주소를 생성하는 중입니다. 잠시 후 다시 시도해주세요.');
    return;
  }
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

let knownServerVersion = null;
let pendingVersionReload = false;

function handleServerVersionInfo(version) {
  if (!version || typeof version !== 'string') return;
  const vb = document.getElementById('gameVersionBadge');
  if (vb) vb.textContent = `v${version}`;

  if (knownServerVersion === null) {
    knownServerVersion = version;
    return;
  }
  if (version !== knownServerVersion && !pendingVersionReload) {
    pendingVersionReload = true;
    let toast = document.getElementById('versionReloadToast');
    if (!toast && document.body) {
      toast = document.createElement('div');
      toast.id = 'versionReloadToast';
      toast.className = 'fixed top-14 left-1/2 -translate-x-1/2 z-[120] px-4 py-2 rounded-xl bg-cyan-950/95 border-2 border-cyan-400 text-cyan-100 text-xs font-black shadow-2xl flex items-center gap-2 backdrop-blur-md';
      toast.textContent = `🔄 새 버전 v${version} 배포 감지 — 최신 화면으로 자동 새로고침 중...`;
      document.body.appendChild(toast);
    }
    setTimeout(() => {
      window.location.reload();
    }, 900);
  }
}

function checkServerVersionHealth() {
  fetch(`/health?t=${Date.now()}`, { cache: 'no-store' })
    .then(r => r.json())
    .then(res => {
      if (res && res.version) handleServerVersionInfo(res.version);
    })
    .catch(() => {});
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkServerVersionHealth();
  }
});

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);

  ws.onopen = () => {
    syncWsAdminAuth();
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'SERVER_VERSION' && msg.data && msg.data.version) {
        handleServerVersionInfo(msg.data.version);
      } else if (msg.type === 'ADMIN_AUTH_RESULT' && msg.data) {
        isLocalServerAdmin = !!msg.data.isLocal;
        if (!isLocalServerAdmin) {
          isRemoteAdminUnlocked = !!msg.data.isAdmin;
          if (!isRemoteAdminUnlocked && msg.data.error === 'INVALID_ADMIN_KEY') {
            storedAdminKey = '';
            try { sessionStorage.removeItem(ADMIN_KEY_STORAGE); } catch (_) {}
          }
          applyAccessPermissions();
        }
      } else if (msg.type === 'TUNNEL_STATUS' && msg.data) {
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
      } else if (msg.type === 'GAME_ALL_FINISHED' && msg.data) {
        if (msg.data.briefing) latestRaceBriefing = msg.data.briefing;
        if (typeof openCoachBriefingModal === 'function' && !briefingModalAutoOpened) {
          briefingModalAutoOpened = true;
          setTimeout(() => openCoachBriefingModal(), 1800);
        }
      } else if (msg.type === 'GAME_PENALTY_ALERT' && msg.data) {
        showGamePenaltyAlert(msg.data);
      } else if (msg.type === 'TRAIL_MODE_UPDATE' && msg.data && msg.data.isFullTrailMode !== undefined) {
        setTrailMode(msg.data.isFullTrailMode, false);
      } else if (msg.type === 'MARKS_UPDATED' && msg.marks) {
        if (typeof isDraggingCompass === 'undefined' || !isDraggingCompass) {
          renderMarks(msg.marks);
          recomputeWindVectors();
          drawGameCourseGuideLine();
        }
      }
    } catch (_) {}
  };

  ws.onclose = () => {
    setTimeout(connect, 2000);
  };
}
