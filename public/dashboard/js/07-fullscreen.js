// ============================================================================
// 07-fullscreen.js — 대시보드 전체화면 모드 (ESC 키로 종료)
//  - 상단 바를 숨기고 경기장(지도 + 투명 HUD)만 화면 전체에 표시
//  - 브라우저 Fullscreen API 사용 (지원하지 않거나 거부되면 CSS 의사 전체화면으로 대체)
//  - ESC: 네이티브 전체화면은 브라우저가 즉시 종료 → fullscreenchange로 UI 복귀
//         의사 전체화면은 keydown(Escape)으로 직접 종료 (열린 모달이 있으면 모달 우선)
// ============================================================================

let isFullscreenModeActive = false;
let fsExitHintTimer = null;

function getNativeFullscreenElement() {
  if (typeof document === 'undefined') return null;
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function requestNativeFullscreen(el) {
  try {
    if (el.requestFullscreen) return el.requestFullscreen({ navigationUI: 'hide' });
    if (el.webkitRequestFullscreen) { el.webkitRequestFullscreen(); return Promise.resolve(); }
  } catch (err) {
    return Promise.reject(err);
  }
  return Promise.reject(new Error('Fullscreen API not supported'));
}

function exitNativeFullscreen() {
  try {
    if (document.exitFullscreen) return document.exitFullscreen();
    if (document.webkitExitFullscreen) { document.webkitExitFullscreen(); return Promise.resolve(); }
  } catch (err) {
    return Promise.reject(err);
  }
  return Promise.resolve();
}

function refreshMapAfterFullscreenChange() {
  // 상단 바 표시/숨김으로 지도 영역 크기가 변하므로 Leaflet/회전 컨테이너 재계산
  const run = () => {
    if (typeof syncRotatedMapSize === 'function') {
      syncRotatedMapSize(true);
    } else if (typeof map !== 'undefined' && map && typeof map.invalidateSize === 'function') {
      map.invalidateSize({ animate: false, pan: false });
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => requestAnimationFrame(run));
    setTimeout(run, 350);
  } else {
    run();
  }
}

function updateFullscreenButtonUI() {
  if (typeof document === 'undefined') return;
  const icon = document.getElementById('btnFullscreenIcon');
  const label = document.getElementById('btnFullscreenLabel');
  const btn = document.getElementById('btnFullscreen');
  if (icon) icon.className = isFullscreenModeActive
    ? 'fa-solid fa-compress text-sky-300 text-xs'
    : 'fa-solid fa-expand text-sky-300 text-xs';
  if (label) label.textContent = isFullscreenModeActive ? '화면복귀' : '전체화면';
  if (btn) btn.title = isFullscreenModeActive ? '전체화면 종료 (ESC)' : '경기장 전체화면 보기 (ESC로 종료)';
}

function showFullscreenExitHint() {
  const hint = document.getElementById('fullscreenExitHint');
  if (!hint) return;
  hint.classList.remove('fs-hint-dim');
  if (fsExitHintTimer) clearTimeout(fsExitHintTimer);
  fsExitHintTimer = setTimeout(() => hint.classList.add('fs-hint-dim'), 3500);
}

function applyFullscreenModeState(active) {
  if (typeof document === 'undefined' || !document.body) return;
  const changed = isFullscreenModeActive !== !!active;
  isFullscreenModeActive = !!active;
  document.body.classList.toggle('fs-mode', isFullscreenModeActive);
  updateFullscreenButtonUI();
  if (isFullscreenModeActive) showFullscreenExitHint();
  if (changed) refreshMapAfterFullscreenChange();
}

function enterFullscreenMode() {
  if (isFullscreenModeActive) return;
  applyFullscreenModeState(true);
  // 네이티브 전체화면 시도 — 실패(iOS Safari 등)해도 의사 전체화면(상단 바 숨김)은 유지
  requestNativeFullscreen(document.documentElement).catch(() => {});
}

function exitFullscreenMode() {
  if (!isFullscreenModeActive && !getNativeFullscreenElement()) return;
  if (getNativeFullscreenElement()) {
    exitNativeFullscreen().catch(() => {});
  }
  applyFullscreenModeState(false);
}

function toggleFullscreenMode() {
  if (isFullscreenModeActive) exitFullscreenMode();
  else enterFullscreenMode();
}

function isAnyBlockingModalOpen() {
  const ids = ['howToPlayModal', 'coachBriefingModal', 'adminAuthModal'];
  return ids.some((id) => {
    const el = document.getElementById(id);
    return el && !el.classList.contains('hidden');
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  // 브라우저 ESC(또는 F11 등)로 네이티브 전체화면이 해제되면 대시보드 UI도 원상 복귀
  const onNativeFsChange = () => {
    if (!getNativeFullscreenElement() && isFullscreenModeActive) {
      applyFullscreenModeState(false);
    }
  };
  document.addEventListener('fullscreenchange', onNativeFsChange);
  document.addEventListener('webkitfullscreenchange', onNativeFsChange);

  // 의사 전체화면(네이티브 미지원) 상태에서의 ESC 종료 — capture 단계에서 모달 상태를 먼저 확인
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Esc') return;
    if (!isFullscreenModeActive) return;
    if (isAnyBlockingModalOpen()) return; // 모달이 열려 있으면 모달 닫기가 우선
    if (getNativeFullscreenElement()) return; // 네이티브는 브라우저가 처리
    exitFullscreenMode();
  }, true);

  // 전체화면 중 마우스를 움직이면 종료 안내를 잠시 다시 선명하게 표시
  document.addEventListener('mousemove', () => {
    if (isFullscreenModeActive) showFullscreenExitHint();
  }, { passive: true });
}
