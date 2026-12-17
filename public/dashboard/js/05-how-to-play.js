// ----------------------------------------------------
// 5. Interactive Game Tutorial ("게임방법") Controller (1:1 Real Remote Replica)
// ----------------------------------------------------
const TUTORIAL_STEPS = [
  {
    id: 'rudder',
    title: '① 러더 (방향타) — 하단 가로 핸들 좌우 조종',
    desc: '실제 리모콘 맨 아래 "러더 (방향타)" 원형 핸들을 왼쪽(◀ 좌현)이나 오른쪽(우현 ▶)으로 드래그하거나 ◀ 5° / 0° / 5° ▶ 버튼을 눌러 요트 방향을 돌립니다. 손을 떼면 자동으로 0° 직진 위치로 복귀합니다.',
    tip: '💡 실전 팁: 직진할 때는 0° 부근을 유지하고, 선회할 때만 필요한 만큼만 꺾어야 물 저항(속도 손실)을 줄일 수 있습니다.',
    cardId: 'tutCardRudder',
    thumbId: 'tutThumbRudder',
    kind: 'rudder',
    durationMs: 5600
  },
  {
    id: 'main',
    title: '② 메인 세일 (주 돛) — 우측 세로 슬라이더 (당김 ▼ / 풀림 ▲)',
    desc: '리모콘 중단 오른쪽 초록색 세로 트랙을 위로 올리면 돛이 풀리고(80°), 아래로 내리면 돛이 당겨집니다(8°). 너무 조이면 스톨 감속, 너무 풀면 펄럭임(러핑)이 발생합니다.',
    tip: '💡 실전 팁: 풍상은 아래쪽(당김 14~22°), 빔 리치는 중간(32~42°), 풍하는 위쪽(풀림 55~75°)에 맞추세요.',
    cardId: 'tutCardMain',
    thumbId: 'tutThumbMain',
    kind: 'main',
    durationMs: 6000
  },
  {
    id: 'jib',
    title: '③ 집 세일 (앞 돛) — 좌측 세로 슬라이더 (당김 ▼ / 풀림 ▲)',
    desc: '리모콘 중단 왼쪽 하늘색 세로 트랙(8°~70°)으로 선수 앞 돛을 조절합니다. 메인 세일과 각도를 맞춰 "최적 트림" 상태가 되면 최고 선속을 낼 수 있습니다.',
    tip: '💡 실전 팁: 집 세일은 메인 세일보다 약 2~6° 정도 더 아래쪽(당김)으로 맞추면 슬롯 효과로 속도가 극대화됩니다.',
    cardId: 'tutCardJib',
    thumbId: 'tutThumbJib',
    kind: 'jib',
    durationMs: 5200
  },
  {
    id: 'gennaker',
    title: '④ 제네이커 — 상단 전개 스위치 (풍하 +30% 폭발 가속)',
    desc: '마크 2를 돌아 뒷바람(브로드 리치, 풍각 85° 이상)을 탈 때 리모콘 상단 "제네이커 전개" 버튼을 누르면 대형 스피네커가 펴지며 속도가 30% 급상승합니다!',
    tip: '⚠️ 주의: 마크 4 앞에서 제네이커를 끄지 않고 풍상(75° 이하)으로 올라가면 저항으로 속도가 60% 급감합니다.',
    cardId: 'tutCardGennaker',
    thumbId: 'tutBtnGennaker',
    kind: 'button',
    durationMs: 5400
  },
  {
    id: 'rules',
    title: '⑤ 코스 완주 및 월드세일링 핵심 규칙',
    desc: '출발선 통과 후 모든 부표를 반시계(배의 왼쪽=좌현에 마크) 방향으로 돌고, 마지막 피니시 라인을 가장 먼저 통과하면 승리합니다!',
    tip: '🏆 경기가 끝나면 상단 "📋 경기 브리핑"과 모바일 리모콘 결과창에서 수석 요트 지도자의 맞춤 분석을 볼 수 있습니다.',
    cardId: 'tutCardRudder',
    thumbId: 'tutThumbRudder',
    kind: 'rules',
    durationMs: 6500
  }
];

const tutState = {
  isOpen: false,
  autoPlay: true,
  stepIndex: 0,
  stepStartMs: 0,
  lastFrameMs: 0,
  rafId: null,
  heading: 55,
  rudderAngle: 0,
  mainSheetAngle: 25,
  jibSheetAngle: 25,
  isGennakerHoisted: false,
  interactionsBound: false
};

function lerp(a, b, t) {
  const c = Math.max(0, Math.min(1, t));
  return a + (b - a) * c;
}

function getTutOptimalSheets(twa) {
  let optMain = 18;
  let optJib = 16;
  if (twa <= 52) {
    optMain = 14 + ((Math.max(42, twa) - 42) / 10) * 4;
    optJib = 12 + ((Math.max(42, twa) - 42) / 10) * 4;
  } else if (twa <= 110) {
    const f = (twa - 52) / 58;
    optMain = 18 + f * 42;
    optJib = 16 + f * 36;
  } else {
    const f = (twa - 110) / 70;
    optMain = 60 + f * 22;
    optJib = 52 + f * 18;
  }
  return { optMain, optJib };
}

function computeTutPerformance() {
  const hdg = ((tutState.heading % 360) + 360) % 360;
  const twa = hdg > 180 ? 360 - hdg : hdg; // Wind from 0° North
  const inNoGo = twa < 42;
  const { optMain, optJib } = getTutOptimalSheets(twa);

  let posLabel = '클로즈홀드';
  if (inNoGo) posLabel = '노고존';
  else if (twa <= 55) posLabel = '클로즈홀드';
  else if (twa <= 75) posLabel = '클로즈리치';
  else if (twa <= 105) posLabel = '빔리치';
  else if (twa <= 155) posLabel = '브로드리치';
  else posLabel = '런';

  let baseSpeed = 8.5;
  if (twa < 42) baseSpeed = 0.0;
  else if (twa <= 65) baseSpeed = lerp(6.8, 10.2, (twa - 42) / 23);
  else if (twa <= 105) baseSpeed = lerp(10.2, 13.0, (twa - 65) / 40);
  else if (twa <= 145) baseSpeed = lerp(13.0, 15.4, (twa - 105) / 40);
  else baseSpeed = lerp(15.4, 10.8, (twa - 145) / 35);

  const diffM = Math.abs(tutState.mainSheetAngle - optMain);
  const diffJ = Math.abs(tutState.jibSheetAngle - optJib);
  const effM = Math.max(0.25, Math.cos((Math.min(82, diffM * 1.25) * Math.PI) / 180));
  const effJ = Math.max(0.25, Math.cos((Math.min(82, diffJ * 1.3) * Math.PI) / 180));
  const trimEff = inNoGo ? 0.05 : (0.65 * effM + 0.35 * effJ);
  const isOptimal = !inNoGo && diffM <= 7 && diffJ <= 7;
  const isLuffing = !inNoGo && tutState.mainSheetAngle > optMain + 14;
  const isStalled = !inNoGo && tutState.mainSheetAngle < optMain - 14;
  const rudderDrag = 1 - 0.16 * Math.pow(Math.abs(tutState.rudderAngle) / 35, 2);

  let genMult = 1.0;
  if (tutState.isGennakerHoisted) {
    genMult = twa <= 75 ? 0.40 : (twa >= 85 ? 1.30 : 0.85);
  }

  const speed = inNoGo ? 0.0 : Math.min(20.2, Math.max(0.4, baseSpeed * trimEff * rudderDrag * genMult));
  return { hdg, twa, inNoGo, posLabel, optMain, optJib, isOptimal, isLuffing, isStalled, speed };
}

function updateTutRudderVisual(angle) {
  const track = document.getElementById('tutTrackRudder');
  const thumb = document.getElementById('tutThumbRudder');
  const slider = document.getElementById('tutSliderRudder');
  if (slider) slider.value = Math.round(angle);
  if (!track || !thumb) return;

  if (Math.abs(angle) < 0.2) {
    thumb.style.transform = 'translate(-50%, -50%)';
    return;
  }
  const trackW = track.getBoundingClientRect().width || track.clientWidth || 260;
  const thumbW = thumb.clientWidth || 36;
  const maxTravelX = Math.max(1, (trackW - thumbW) / 2);
  const clamped = Math.max(-35, Math.min(35, angle));
  const offsetX = Math.round((clamped / 35) * maxTravelX);
  thumb.style.transform = `translate(calc(-50% + ${offsetX}px), -50%)`;
}

function updateTutVerticalSheetVisual(trackId, fillId, thumbId, sliderId, angle, minDeg, maxDeg) {
  const track = document.getElementById(trackId);
  const fill = document.getElementById(fillId);
  const thumb = document.getElementById(thumbId);
  const slider = document.getElementById(sliderId);
  if (slider) slider.value = Math.round(angle);
  const clamped = Math.max(minDeg, Math.min(maxDeg, angle));
  const ratio = (clamped - minDeg) / (maxDeg - minDeg || 1);
  if (fill) fill.style.height = `${Math.round(ratio * 100)}%`;
  if (track && thumb) {
    const trackH = track.clientHeight || 116;
    const thumbH = thumb.clientHeight || 36;
    const pad = 4;
    const maxTravel = Math.max(1, trackH - thumbH - pad * 2);
    thumb.style.bottom = `${Math.round(pad + ratio * maxTravel)}px`;
  }
}

function updateTutFingerPosition(step) {
  const finger = document.getElementById('tutFingerCursor');
  const frame = document.getElementById('tutRemoteFrame');
  if (!finger || !frame) return;

  if (!tutState.autoPlay || !step || step.kind === 'rules') {
    finger.classList.add('hidden');
    finger.classList.remove('tut-finger-tap');
    return;
  }

  const target = document.getElementById(step.thumbId);
  if (!target) return;

  const frameRect = frame.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  if (!frameRect.width || !rect.width) return;

  const x = (rect.left - frameRect.left) + rect.width * 0.52;
  const y = (rect.top - frameRect.top) + rect.height * 0.56;
  finger.classList.remove('hidden');
  finger.style.left = `${Math.round(x)}px`;
  finger.style.top = `${Math.round(y)}px`;
}

function renderTutorialFrame(calloutOverride = '') {
  const perf = computeTutPerformance();
  const sailSide = perf.hdg <= 180 ? -1 : 1;

  // Sync exact real-remote visual sliders (Horizontal Rudder + Vertical Main & Jib)
  updateTutRudderVisual(tutState.rudderAngle);
  updateTutVerticalSheetVisual('tutTrackMain', 'tutFillMain', 'tutThumbMain', 'tutSliderMain', tutState.mainSheetAngle, 8, 80);
  updateTutVerticalSheetVisual('tutTrackJib', 'tutFillJib', 'tutThumbJib', 'tutSliderJib', tutState.jibSheetAngle, 8, 70);

  const rudRounded = Math.round(tutState.rudderAngle);
  const vRud = document.getElementById('tutValRudder');
  if (vRud) {
    vRud.textContent = rudRounded === 0
      ? '0° 직진'
      : (rudRounded < 0 ? `${rudRounded}° (좌현)` : `+${rudRounded}° (우현)`);
  }
  const vMain = document.getElementById('tutValMain');
  if (vMain) vMain.textContent = `${Math.round(tutState.mainSheetAngle)}°`;
  const vJib = document.getElementById('tutValJib');
  if (vJib) vJib.textContent = `${Math.round(tutState.jibSheetAngle)}°`;

  const btnGen = document.getElementById('tutBtnGennaker');
  const vGen = document.getElementById('tutValGennaker');
  if (btnGen && vGen) {
    if (tutState.isGennakerHoisted) {
      btnGen.className = 'w-full py-1.5 px-2.5 rounded-xl border-2 border-fuchsia-300 bg-gradient-to-r from-fuchsia-700 to-purple-700 text-white font-black text-sm flex items-center justify-between transition cursor-pointer shadow-lg glow-magenta';
      vGen.className = 'text-xs font-mono font-black px-2 py-0.5 rounded-lg bg-amber-400 text-slate-950 border border-amber-200 shrink-0';
      vGen.textContent = 'ON (+30%)';
    } else {
      btnGen.className = 'w-full py-1.5 px-2.5 rounded-xl border-2 border-fuchsia-400/50 bg-slate-800 hover:bg-slate-700 text-white font-black text-sm flex items-center justify-between transition cursor-pointer shadow';
      vGen.className = 'text-xs font-mono font-black px-2 py-0.5 rounded-lg bg-slate-950 text-slate-300 border border-slate-600 shrink-0';
      vGen.textContent = 'OFF';
    }
  }

  // Telemetry & Stage HUD
  const hSpeed = document.getElementById('tutHudSpeed');
  const hHdg = document.getElementById('tutHudHeading');
  const hAwa = document.getElementById('tutHudAwa');
  const hPos = document.getElementById('tutHudPos');
  const hTrim = document.getElementById('tutHudTrim');
  const sSpeed = document.getElementById('tutStageSpeed');
  const sBadge = document.getElementById('tutStageBadge');

  if (hSpeed) hSpeed.textContent = perf.speed.toFixed(1);
  if (hHdg) hHdg.textContent = Math.round(perf.hdg);
  if (hAwa) hAwa.textContent = Math.round(perf.twa);
  if (hPos) hPos.textContent = perf.posLabel;
  if (sSpeed) sSpeed.textContent = `${perf.speed.toFixed(1)} kts`;

  let trimLabel = '트림 조절 중';
  let trimClass = 'text-amber-300';
  if (perf.inNoGo) {
    trimLabel = '🚫 노고존 정지';
    trimClass = 'text-rose-400';
  } else if (tutState.isGennakerHoisted && perf.twa <= 75) {
    trimLabel = '⚠️ 풍상 제네이커 감속!';
    trimClass = 'text-rose-400';
  } else if (tutState.isGennakerHoisted && perf.twa >= 85) {
    trimLabel = '🚀 제네이커 풀 부스트!';
    trimClass = 'text-fuchsia-300';
  } else if (perf.isOptimal) {
    trimLabel = '✅ 최적 트림';
    trimClass = 'text-emerald-300';
  } else if (perf.isLuffing) {
    trimLabel = '세일 펄럭임 (러핑)';
    trimClass = 'text-amber-300';
  } else if (perf.isStalled) {
    trimLabel = '과도 당김 (스톨)';
    trimClass = 'text-orange-300';
  }
  if (sBadge) {
    sBadge.textContent = trimLabel;
    sBadge.className = trimClass;
  }
  if (hTrim) {
    hTrim.textContent = trimLabel;
    hTrim.className = `px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 truncate flex-1 text-right font-black ${trimClass}`;
  }

  // Update SVG Yacht Graphics
  const boatGroup = document.getElementById('tutBoatGroup');
  if (boatGroup) {
    boatGroup.setAttribute('transform', `translate(190, 148) rotate(${perf.hdg.toFixed(1)})`);
  }

  const rudBlade = document.getElementById('tutRudderBlade');
  if (rudBlade) {
    const rRad = (tutState.rudderAngle * Math.PI) / 180;
    const rx = (Math.sin(rRad) * 22).toFixed(1);
    const ry = (46 + Math.cos(rRad) * 22).toFixed(1);
    rudBlade.setAttribute('x2', rx);
    rudBlade.setAttribute('y2', ry);
  }

  const turnArc = document.getElementById('tutTurnArc');
  if (turnArc) {
    if (Math.abs(tutState.rudderAngle) >= 4) {
      const dir = tutState.rudderAngle > 0 ? 1 : -1;
      const endX = dir > 0 ? 34 : -34;
      const sweep = dir > 0 ? 1 : 0;
      turnArc.setAttribute('d', `M 0 -70 A 70 70 0 0 ${sweep} ${endX} -61`);
      turnArc.setAttribute('opacity', '0.9');
    } else {
      turnArc.setAttribute('opacity', '0');
    }
  }

  const mainBoom = document.getElementById('tutMainBoom');
  const mainPath = document.getElementById('tutMainSailPath');
  if (mainBoom && mainPath) {
    const mRad = sailSide * ((tutState.mainSheetAngle * Math.PI) / 180);
    const bx = Math.sin(mRad) * 54;
    const by = -16 + Math.cos(mRad) * 54;
    const flutter = perf.isLuffing || perf.inNoGo ? Math.sin(Date.now() * 0.025) * 4 : 0;
    const bellyX = Math.sin(mRad * 0.55) * 32 + sailSide * 6 + flutter;
    const bellyY = -16 + Math.cos(mRad * 0.55) * 32;
    mainBoom.setAttribute('x2', bx.toFixed(1));
    mainBoom.setAttribute('y2', by.toFixed(1));
    mainPath.setAttribute('d', `M 0 -16 Q ${bellyX.toFixed(1)} ${bellyY.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)} L 0 36 Z`);
    mainPath.setAttribute('stroke', perf.isOptimal ? '#34d399' : (perf.isLuffing || perf.isStalled ? '#f59e0b' : '#6366f1'));
  }

  const jibPath = document.getElementById('tutJibSailPath');
  if (jibPath) {
    const jRad = sailSide * ((tutState.jibSheetAngle * Math.PI) / 180);
    const jx = Math.sin(jRad) * 36;
    const jy = -54 + Math.cos(jRad) * 36;
    const jBellyX = sailSide * 11 + Math.sin(jRad * 0.5) * 14;
    jibPath.setAttribute('d', `M 0 -54 Q ${jBellyX.toFixed(1)} -36 ${jx.toFixed(1)} ${jy.toFixed(1)} L 0 -16 Z`);
    jibPath.setAttribute('stroke', perf.isOptimal ? '#34d399' : '#38bdf8');
  }

  const genGroup = document.getElementById('tutGennakerGroup');
  const genPath = document.getElementById('tutGenPath');
  if (genGroup && genPath) {
    if (tutState.isGennakerHoisted) {
      const clewX = sailSide * 44;
      const ctrl1X = sailSide * 44;
      const ctrl2X = sailSide * 66;
      genPath.setAttribute('d', `M 0,-74 C ${ctrl1X},-84 ${ctrl2X},-50 ${clewX},-26 C ${sailSide * 28},-10 0,-18 0,-18 Z`);
      genGroup.setAttribute('opacity', '1');
    } else {
      genGroup.setAttribute('opacity', '0');
    }
  }

  const wakeLines = document.getElementById('tutWakeLines');
  if (wakeLines) {
    wakeLines.setAttribute('opacity', perf.speed > 1 ? Math.min(0.95, 0.25 + perf.speed / 22).toFixed(2) : '0');
  }

  const callout = document.getElementById('tutCalloutBadge');
  if (callout && calloutOverride) {
    callout.textContent = calloutOverride;
  }

  updateTutFingerPosition(TUTORIAL_STEPS[tutState.stepIndex]);
}

function applyStepUI(stepIdx) {
  const step = TUTORIAL_STEPS[stepIdx] || TUTORIAL_STEPS[0];
  TUTORIAL_STEPS.forEach((s, idx) => {
    const tab = document.getElementById(`tutTab${idx}`);
    if (tab) {
      tab.className = idx === stepIdx
        ? 'px-3 py-1.5 rounded-xl border text-xs font-black transition whitespace-nowrap flex-shrink-0 bg-emerald-600/45 border-emerald-300 text-white shadow'
        : 'px-3 py-1.5 rounded-xl border text-xs font-bold transition whitespace-nowrap flex-shrink-0 bg-slate-900/65 border-slate-600/70 text-slate-100 hover:text-white';
    }
  });

  ['tutCardGennaker', 'tutCardRudder', 'tutCardMain', 'tutCardJib'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('tut-active-card', id === step.cardId && step.kind !== 'rules');
  });

  const titleEl = document.getElementById('tutStepTitle');
  const descEl = document.getElementById('tutStepDesc');
  const tipEl = document.getElementById('tutStepTip');
  const rulesGrid = document.getElementById('tutRulesGrid');
  if (titleEl) titleEl.textContent = step.title;
  if (descEl) descEl.textContent = step.desc;
  if (tipEl) tipEl.textContent = step.tip;
  if (rulesGrid) rulesGrid.classList.toggle('hidden', step.kind !== 'rules');

  updateTutPlayButtonUI();
}

function updateTutPlayButtonUI() {
  const btn = document.getElementById('tutPlayToggleBtn');
  const icon = document.getElementById('tutPlayToggleIcon');
  const txt = document.getElementById('tutPlayToggleText');
  if (!btn || !icon || !txt) return;
  if (tutState.autoPlay) {
    btn.className = 'px-2.5 py-1.5 rounded-lg bg-emerald-950/80 hover:bg-emerald-800/80 text-emerald-200 border border-emerald-500/60 text-xs font-bold transition flex items-center space-x-1.5';
    icon.className = 'fa-solid fa-pause text-xs';
    txt.textContent = '자동 시연 중';
  } else {
    btn.className = 'px-2.5 py-1.5 rounded-lg bg-amber-950/80 hover:bg-amber-800/80 text-amber-200 border border-amber-500/60 text-xs font-bold transition flex items-center space-x-1.5';
    icon.className = 'fa-solid fa-play text-xs';
    txt.textContent = '자동 시연 다시보기';
  }
}

function bindTutTrackInteractions() {
  if (tutState.interactionsBound || typeof document === 'undefined') return;
  tutState.interactionsBound = true;

  const bindTrack = (trackId, axis, min, max, setter) => {
    const track = document.getElementById(trackId);
    if (!track) return;
    let dragging = false;
    const applyFromPoint = (clientX, clientY) => {
      const rect = track.getBoundingClientRect();
      let frac = 0.5;
      if (axis === 'x') {
        frac = (clientX - rect.left) / (rect.width || 1);
      } else {
        frac = (rect.bottom - clientY) / (rect.height || 1);
      }
      frac = Math.max(0, Math.min(1, frac));
      const val = Math.round(min + frac * (max - min));
      tutState.autoPlay = false;
      updateTutPlayButtonUI();
      setter(val);
      renderTutorialFrame();
    };
    track.addEventListener('pointerdown', (e) => {
      dragging = true;
      if (track.setPointerCapture) {
        try { track.setPointerCapture(e.pointerId); } catch (_) {}
      }
      applyFromPoint(e.clientX, e.clientY);
    });
    track.addEventListener('pointermove', (e) => {
      if (dragging) applyFromPoint(e.clientX, e.clientY);
    });
    const endDrag = () => { dragging = false; };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);
  };

  bindTrack('tutTrackRudder', 'x', -35, 35, v => { tutState.rudderAngle = v; });
  bindTrack('tutTrackMain', 'y', 8, 80, v => { tutState.mainSheetAngle = v; });
  bindTrack('tutTrackJib', 'y', 8, 70, v => { tutState.jibSheetAngle = v; });
}

function tickHowToPlay(nowMs) {
  if (!tutState.isOpen) return;
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - (tutState.lastFrameMs || nowMs)) / 1000));
  tutState.lastFrameMs = nowMs;

  let calloutText = '';
  const step = TUTORIAL_STEPS[tutState.stepIndex] || TUTORIAL_STEPS[0];

  if (tutState.autoPlay) {
    const elapsed = nowMs - tutState.stepStartMs;
    const u = Math.max(0, Math.min(1, elapsed / step.durationMs));
    const finger = document.getElementById('tutFingerCursor');
    if (finger) finger.classList.remove('tut-finger-tap');

    if (step.id === 'rudder') {
      tutState.isGennakerHoisted = false;
      tutState.mainSheetAngle = 25;
      tutState.jibSheetAngle = 25;
      if (u < 0.35) {
        tutState.rudderAngle = lerp(0, -32, u / 0.35);
        calloutText = '⬅️ 하단 러더 핸들 좌측(-32°) ➔ 요트가 왼쪽(좌현) 회전!';
      } else if (u < 0.78) {
        tutState.rudderAngle = lerp(-32, 32, (u - 0.35) / 0.43);
        calloutText = '➡️ 하단 러더 핸들 우측(+32°) ➔ 요트가 오른쪽(우현) 회전!';
      } else {
        tutState.rudderAngle = lerp(32, 0, (u - 0.78) / 0.22);
        calloutText = '🎯 러더 중앙(0°) ➔ 원하는 침로로 직진 유지';
      }
      tutState.heading = (tutState.heading + tutState.rudderAngle * 1.15 * dt + 360) % 360;
      if (tutState.heading > 135 && tutState.heading < 225) tutState.heading = 58;
    } else if (step.id === 'main') {
      tutState.isGennakerHoisted = false;
      tutState.rudderAngle = 0;
      tutState.heading = 76;
      tutState.jibSheetAngle = 28;
      if (u < 0.32) {
        tutState.mainSheetAngle = lerp(34, 10, u / 0.32);
        calloutText = '▼ 아래로 끝까지 당기면 스톨(감속) 발생!';
      } else if (u < 0.68) {
        tutState.mainSheetAngle = lerp(10, 74, (u - 0.32) / 0.36);
        calloutText = '▲ 위로 너무 풀면 세일이 펄럭이며 추진력 손실!';
      } else {
        tutState.mainSheetAngle = lerp(74, 34, (u - 0.68) / 0.32);
        calloutText = '✅ 34° 부근에서 바람을 가득 받아 최고 가속!';
      }
    } else if (step.id === 'jib') {
      tutState.isGennakerHoisted = false;
      tutState.rudderAngle = 0;
      tutState.heading = 50;
      tutState.mainSheetAngle = 17;
      if (u < 0.45) {
        tutState.jibSheetAngle = lerp(18, 62, u / 0.45);
        calloutText = '▲ 왼쪽 집세일을 너무 풀면 풍상 추진력이 떨어집니다';
      } else {
        tutState.jibSheetAngle = lerp(62, 15, (u - 0.45) / 0.55);
        calloutText = '▼ 집세일(15°)을 당겨 메인세일과 최적 트림 달성!';
      }
    } else if (step.id === 'gennaker') {
      tutState.rudderAngle = 0;
      tutState.heading = 132;
      tutState.mainSheetAngle = 68;
      tutState.jibSheetAngle = 58;
      if (u < 0.28) {
        tutState.isGennakerHoisted = false;
        calloutText = '풍하(브로드 리치 132°) 진입! 상단 제네이커 버튼을 터치하세요';
      } else {
        tutState.isGennakerHoisted = true;
        if (finger && u < 0.42) finger.classList.add('tut-finger-tap');
        calloutText = '🚀 제네이커 ON! 대형 스피네커로 속도 +30% 급상승!';
      }
    } else {
      tutState.isGennakerHoisted = false;
      tutState.rudderAngle = -14;
      tutState.heading = (52 - u * 45 + 360) % 360;
      if (tutState.heading < 44 && tutState.heading > 0) tutState.heading = 58;
      tutState.mainSheetAngle = 22;
      tutState.jibSheetAngle = 18;
      calloutText = '🚩 좌현(PORT) 마크 회항 + 규칙 준수로 가장 빠르게 골인하세요!';
    }

    if (elapsed >= step.durationMs) {
      const nextIdx = (tutState.stepIndex + 1) % TUTORIAL_STEPS.length;
      tutState.stepIndex = nextIdx;
      tutState.stepStartMs = nowMs;
      if (nextIdx === 0) tutState.heading = 55;
      applyStepUI(nextIdx);
    }
  } else {
    if (Math.abs(tutState.rudderAngle) >= 1) {
      tutState.heading = (tutState.heading + tutState.rudderAngle * 1.15 * dt + 360) % 360;
    }
    const perf = computeTutPerformance();
    calloutText = perf.inNoGo
      ? '🚫 바람 정면 노고존! 러더를 꺾어 45° 이상 벗어나세요'
      : `수동 체험 중 — 현재 ${perf.posLabel} (${perf.speed.toFixed(1)} kts)`;
  }

  renderTutorialFrame(calloutText);
  tutState.rafId = requestAnimationFrame(tickHowToPlay);
}

function openHowToPlayModal() {
  const modal = document.getElementById('howToPlayModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  bindTutTrackInteractions();

  tutState.isOpen = true;
  tutState.autoPlay = true;
  tutState.stepIndex = 0;
  tutState.heading = 55;
  tutState.rudderAngle = 0;
  tutState.mainSheetAngle = 25;
  tutState.jibSheetAngle = 25;
  tutState.isGennakerHoisted = false;
  tutState.stepStartMs = performance.now();
  tutState.lastFrameMs = performance.now();

  applyStepUI(0);
  renderTutorialFrame();
  if (tutState.rafId) cancelAnimationFrame(tutState.rafId);
  tutState.rafId = requestAnimationFrame(tickHowToPlay);
}

function closeHowToPlayModal() {
  const modal = document.getElementById('howToPlayModal');
  if (modal) modal.classList.add('hidden');
  tutState.isOpen = false;
  if (tutState.rafId) {
    cancelAnimationFrame(tutState.rafId);
    tutState.rafId = null;
  }
}

function selectHowToPlayStep(stepIdx) {
  const idx = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, parseInt(stepIdx, 10) || 0));
  tutState.stepIndex = idx;
  tutState.autoPlay = true;
  tutState.stepStartMs = performance.now();
  if (idx === 0) tutState.heading = 55;
  applyStepUI(idx);
  renderTutorialFrame();
}

function toggleHowToPlayAuto() {
  tutState.autoPlay = !tutState.autoPlay;
  if (tutState.autoPlay) {
    tutState.stepStartMs = performance.now();
  }
  updateTutPlayButtonUI();
  renderTutorialFrame();
}

function handleTutManualInput(controlKey, rawVal) {
  const v = parseFloat(rawVal);
  if (isNaN(v)) return;
  tutState.autoPlay = false;
  updateTutPlayButtonUI();
  if (controlKey === 'rudder') tutState.rudderAngle = Math.max(-35, Math.min(35, v));
  else if (controlKey === 'main') tutState.mainSheetAngle = Math.max(8, Math.min(80, v));
  else if (controlKey === 'jib') tutState.jibSheetAngle = Math.max(8, Math.min(70, v));
  renderTutorialFrame();
}

function handleTutStepBtn(controlKey, delta) {
  tutState.autoPlay = false;
  updateTutPlayButtonUI();
  if (controlKey === 'main') {
    tutState.mainSheetAngle = Math.max(8, Math.min(80, tutState.mainSheetAngle + delta));
  } else if (controlKey === 'jib') {
    tutState.jibSheetAngle = Math.max(8, Math.min(70, tutState.jibSheetAngle + delta));
  }
  renderTutorialFrame();
}

function handleTutRudderBtn(val, isDelta = false) {
  tutState.autoPlay = false;
  updateTutPlayButtonUI();
  if (isDelta) {
    tutState.rudderAngle = Math.max(-35, Math.min(35, tutState.rudderAngle + val));
  } else {
    tutState.rudderAngle = Math.max(-35, Math.min(35, val));
  }
  renderTutorialFrame();
}

function handleTutGennakerClick() {
  tutState.autoPlay = false;
  tutState.isGennakerHoisted = !tutState.isGennakerHoisted;
  updateTutPlayButtonUI();
  renderTutorialFrame();
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tutState.isOpen) {
      closeHowToPlayModal();
    }
  });
}
