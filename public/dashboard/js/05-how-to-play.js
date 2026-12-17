// ----------------------------------------------------
// 5. Interactive Game Tutorial ("게임방법") Controller
// ----------------------------------------------------
const TUTORIAL_STEPS = [
  {
    id: 'rudder',
    title: '① 러더 (방향키) — 좌우 선회 조종',
    desc: '러더 슬라이더를 왼쪽(PORT, -35°)이나 오른쪽(STBD, +35°)으로 밀면 선미의 방향타가 꺾이며 요트가 회전합니다. 실제 리모콘에서는 손을 떼면 자동으로 0° 중앙으로 돌아옵니다.',
    tip: '💡 실전 팁: 직진 시에는 0° 부근을 유지하고, 선회할 때만 필요한 만큼 꺾어야 물 저항(속도 손실)을 줄일 수 있습니다.',
    cardId: 'tutCardRudder',
    targetId: 'tutSliderRudder',
    kind: 'slider',
    durationMs: 5600
  },
  {
    id: 'main',
    title: '② 메인 세일 (주 돛) — 바람에 맞춘 돛 각도 조절',
    desc: '바람 방향에 맞춰 메인 세일 각도를 조절합니다. 너무 조이면 돛에 공기가 막혀 감속(스톨)되고, 너무 풀면 펄럭이며 추진력을 잃습니다(러핑).',
    tip: '💡 실전 팁: 풍상(바람을 거스를 때)은 14~22°, 빔 리치(옆바람)는 32~42°, 풍하(뒷바람)는 55~75°가 최적입니다.',
    cardId: 'tutCardMain',
    targetId: 'tutSliderMain',
    kind: 'slider',
    durationMs: 6000
  },
  {
    id: 'jib',
    title: '③ 집 세일 (앞 돛) — 선수 가속 및 풍상 보조 트림',
    desc: '집 세일은 뱃머리 앞쪽 바람 흐름을 정리해 줍니다. 메인 세일과 함께 각도를 맞추면 "최적 트림" 불빛이 켜지며 최고 선속을 낼 수 있습니다.',
    tip: '💡 실전 팁: 메인 세일보다 약 2~6° 정도 더 안쪽으로 당겨 주면 두 돛 사이 슬롯 효과로 속도가 극대화됩니다.',
    cardId: 'tutCardJib',
    targetId: 'tutSliderJib',
    kind: 'slider',
    durationMs: 5200
  },
  {
    id: 'gennaker',
    title: '④ 제네이커 — 풍하 구간 +30% 폭발 가속 스위치',
    desc: '마크 2를 돌아 뒷바람(브로드 리치, 85° 이상)을 탈 때 제네이커 버튼을 누르면 화려한 대형 스피네커가 펴지며 속도가 30% 급상승합니다!',
    tip: '⚠️ 주의: 마크 4 앞에서 제네이커를 내리지 않고 풍상(75° 이하)으로 올라가면 저항 때문에 속도가 60% 급감합니다.',
    cardId: 'tutCardGennaker',
    targetId: 'tutBtnGennaker',
    kind: 'button',
    durationMs: 5400
  },
  {
    id: 'rules',
    title: '⑤ 코스 완주 및 월드세일링 핵심 규칙',
    desc: '출발선 출발 후 모든 부표를 반시계(배의 왼쪽=좌현에 마크) 방향으로 돌고, 마지막 피니시 라인을 먼저 통과하면 승리합니다!',
    tip: '🏆 경기가 끝나면 상단 "📋 경기 브리핑"과 리모콘 결과창에서 수석 요트 지도자의 맞춤 분석을 볼 수 있습니다.',
    cardId: 'tutCardRudder',
    targetId: 'tutSliderRudder',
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
  mainSheetAngle: 24,
  jibSheetAngle: 20,
  isGennakerHoisted: false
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

function updateTutFingerPosition(step) {
  const finger = document.getElementById('tutFingerCursor');
  const frame = document.getElementById('tutRemoteFrame');
  if (!finger || !frame) return;

  if (!tutState.autoPlay || !step || step.kind === 'rules') {
    finger.classList.add('hidden');
    finger.classList.remove('tut-finger-tap');
    return;
  }

  const target = document.getElementById(step.targetId);
  if (!target) return;

  const frameRect = frame.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  if (!frameRect.width || !rect.width) return;

  let x = rect.left - frameRect.left + rect.width * 0.5;
  const y = rect.top - frameRect.top + rect.height * 0.55;

  if (step.kind === 'slider') {
    const min = parseFloat(target.min || '0');
    const max = parseFloat(target.max || '100');
    const val = parseFloat(target.value || '0');
    const frac = Math.max(0, Math.min(1, (val - min) / (max - min || 1)));
    const thumbPad = 12;
    x = (rect.left - frameRect.left) + thumbPad + frac * Math.max(10, rect.width - thumbPad * 2);
  }

  finger.classList.remove('hidden');
  finger.style.left = `${Math.round(x)}px`;
  finger.style.top = `${Math.round(y)}px`;
}

function renderTutorialFrame(calloutOverride = '') {
  const perf = computeTutPerformance();
  const sailSide = perf.hdg <= 180 ? -1 : 1; // Wind from 0° North pushes boom toward leeward side

  // Sync slider inputs & readouts
  const sRud = document.getElementById('tutSliderRudder');
  const sMain = document.getElementById('tutSliderMain');
  const sJib = document.getElementById('tutSliderJib');
  if (sRud) sRud.value = Math.round(tutState.rudderAngle);
  if (sMain) sMain.value = Math.round(tutState.mainSheetAngle);
  if (sJib) sJib.value = Math.round(tutState.jibSheetAngle);

  const rudRounded = Math.round(tutState.rudderAngle);
  const vRud = document.getElementById('tutValRudder');
  if (vRud) {
    vRud.textContent = rudRounded === 0
      ? '0° 중앙'
      : (rudRounded < 0 ? `${rudRounded}° (좌현 PORT)` : `+${rudRounded}° (우현 STBD)`);
  }
  const vMain = document.getElementById('tutValMain');
  if (vMain) vMain.textContent = `${Math.round(tutState.mainSheetAngle)}°`;
  const vJib = document.getElementById('tutValJib');
  if (vJib) vJib.textContent = `${Math.round(tutState.jibSheetAngle)}°`;

  const btnGen = document.getElementById('tutBtnGennaker');
  const vGen = document.getElementById('tutValGennaker');
  if (btnGen && vGen) {
    if (tutState.isGennakerHoisted) {
      btnGen.className = 'w-full py-2 px-3 rounded-xl border-2 border-fuchsia-300 bg-gradient-to-r from-fuchsia-700 to-purple-700 text-white font-black text-xs flex items-center justify-between transition cursor-pointer shadow-lg';
      vGen.className = 'px-2 py-0.5 rounded text-[11px] font-mono bg-amber-400 text-slate-950 font-black';
      vGen.textContent = 'ON (+30%)';
    } else {
      btnGen.className = 'w-full py-2 px-3 rounded-xl border border-fuchsia-400/50 bg-slate-800 hover:bg-slate-700 text-white font-black text-xs flex items-center justify-between transition cursor-pointer';
      vGen.className = 'px-2 py-0.5 rounded text-[11px] font-mono bg-slate-950 text-slate-300 border border-slate-700';
      vGen.textContent = 'OFF';
    }
  }

  // Telemetry & Stage HUD
  const hSpeed = document.getElementById('tutHudSpeed');
  const hHdg = document.getElementById('tutHudHeading');
  const hPos = document.getElementById('tutHudPos');
  const hTrim = document.getElementById('tutHudTrim');
  const sSpeed = document.getElementById('tutStageSpeed');
  const sBadge = document.getElementById('tutStageBadge');

  if (hSpeed) hSpeed.textContent = perf.speed.toFixed(1);
  if (hHdg) hHdg.textContent = Math.round(perf.hdg);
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
    hTrim.className = `px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-sans font-black ${trimClass}`;
  }

  // Update SVG Yacht Graphics
  const boatGroup = document.getElementById('tutBoatGroup');
  if (boatGroup) {
    boatGroup.setAttribute('transform', `translate(190, 148) rotate(${perf.hdg.toFixed(1)})`);
  }

  // Rudder blade angle (bottom stern at y=46)
  const rudBlade = document.getElementById('tutRudderBlade');
  if (rudBlade) {
    const rRad = (tutState.rudderAngle * Math.PI) / 180;
    const rx = (Math.sin(rRad) * 22).toFixed(1);
    const ry = (46 + Math.cos(rRad) * 22).toFixed(1);
    rudBlade.setAttribute('x2', rx);
    rudBlade.setAttribute('y2', ry);
  }

  // Turn Direction Arc above bow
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

  // Mainsail & Boom (mast at 0, -16, boom length 54)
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

  // Jib Sail (bowstay at 0, -54, length 38)
  const jibPath = document.getElementById('tutJibSailPath');
  if (jibPath) {
    const jRad = sailSide * ((tutState.jibSheetAngle * Math.PI) / 180);
    const jx = Math.sin(jRad) * 36;
    const jy = -54 + Math.cos(jRad) * 36;
    const jBellyX = sailSide * 11 + Math.sin(jRad * 0.5) * 14;
    jibPath.setAttribute('d', `M 0 -54 Q ${jBellyX.toFixed(1)} -36 ${jx.toFixed(1)} ${jy.toFixed(1)} L 0 -16 Z`);
    jibPath.setAttribute('stroke', perf.isOptimal ? '#34d399' : '#10b981');
  }

  // Gennaker Spinnaker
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

  // Wake lines opacity scales with speed
  const wakeLines = document.getElementById('tutWakeLines');
  if (wakeLines) {
    wakeLines.setAttribute('opacity', perf.speed > 1 ? Math.min(0.95, 0.25 + perf.speed / 22).toFixed(2) : '0');
  }

  // Callout pill text
  const callout = document.getElementById('tutCalloutBadge');
  if (callout && calloutOverride) {
    callout.textContent = calloutOverride;
  }

  // Finger position
  updateTutFingerPosition(TUTORIAL_STEPS[tutState.stepIndex]);
}

function applyStepUI(stepIdx) {
  const step = TUTORIAL_STEPS[stepIdx] || TUTORIAL_STEPS[0];
  TUTORIAL_STEPS.forEach((s, idx) => {
    const tab = document.getElementById(`tutTab${idx}`);
    if (tab) {
      tab.className = idx === stepIdx
        ? 'px-3 py-1.5 rounded-xl border text-xs font-black transition whitespace-nowrap flex-shrink-0 bg-emerald-600/35 border-emerald-400 text-white shadow'
        : 'px-3 py-1.5 rounded-xl border text-xs font-bold transition whitespace-nowrap flex-shrink-0 bg-slate-800/70 border-slate-700 text-slate-300 hover:text-white';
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
      tutState.mainSheetAngle = 24;
      tutState.jibSheetAngle = 20;
      if (u < 0.35) {
        tutState.rudderAngle = lerp(0, -32, u / 0.35);
        calloutText = '⬅️ 러더 왼쪽(-32°) ➔ 요트가 반시계(PORT)로 회전!';
      } else if (u < 0.78) {
        tutState.rudderAngle = lerp(-32, 32, (u - 0.35) / 0.43);
        calloutText = '➡️ 러더 오른쪽(+32°) ➔ 요트가 시계(STBD)로 회전!';
      } else {
        tutState.rudderAngle = lerp(32, 0, (u - 0.78) / 0.22);
        calloutText = '🎯 러더 중앙(0°) ➔ 원하는 침로로 직진 유지';
      }
      tutState.heading = (tutState.heading + tutState.rudderAngle * 1.15 * dt + 360) % 360;
      if (tutState.heading > 135 && tutState.heading < 225) tutState.heading = 58;
    } else if (step.id === 'main') {
      tutState.isGennakerHoisted = false;
      tutState.rudderAngle = 0;
      tutState.heading = 76; // Close/Beam Reach -> optMain ~ 34°
      tutState.jibSheetAngle = 28;
      if (u < 0.32) {
        tutState.mainSheetAngle = lerp(34, 10, u / 0.32);
        calloutText = '과도하게 당기면 스톨(감속) 발생!';
      } else if (u < 0.68) {
        tutState.mainSheetAngle = lerp(10, 74, (u - 0.32) / 0.36);
        calloutText = '너무 풀면 세일이 펄럭이며 추진력 손실!';
      } else {
        tutState.mainSheetAngle = lerp(74, 34, (u - 0.68) / 0.32);
        calloutText = '✅ 34° 부근에서 바람을 가득 받아 최고 가속!';
      }
    } else if (step.id === 'jib') {
      tutState.isGennakerHoisted = false;
      tutState.rudderAngle = 0;
      tutState.heading = 50; // Close-Hauled -> optMain ~17°, optJib ~15°
      tutState.mainSheetAngle = 17;
      if (u < 0.45) {
        tutState.jibSheetAngle = lerp(18, 62, u / 0.45);
        calloutText = '앞 돛(집 세일)을 너무 풀면 풍상 추진력이 떨어집니다';
      } else {
        tutState.jibSheetAngle = lerp(62, 15, (u - 0.45) / 0.55);
        calloutText = '✅ 메인·집 세일을 함께 당겨 최적 트림 달성!';
      }
    } else if (step.id === 'gennaker') {
      tutState.rudderAngle = 0;
      tutState.heading = 132; // Broad Reach
      tutState.mainSheetAngle = 68;
      tutState.jibSheetAngle = 58;
      if (u < 0.28) {
        tutState.isGennakerHoisted = false;
        calloutText = '풍하(브로드 리치 132°) 진입! 제네이커 버튼을 눌러보세요';
      } else {
        tutState.isGennakerHoisted = true;
        if (finger && u < 0.42) finger.classList.add('tut-finger-tap');
        calloutText = '🚀 제네이커 전개! 대형 스피네커로 속도 +30% 급상승!';
      }
    } else {
      // Rules demo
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
    // Manual sandbox motion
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

  tutState.isOpen = true;
  tutState.autoPlay = true;
  tutState.stepIndex = 0;
  tutState.heading = 55;
  tutState.rudderAngle = 0;
  tutState.mainSheetAngle = 24;
  tutState.jibSheetAngle = 20;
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
  if (controlKey === 'rudder') tutState.rudderAngle = v;
  else if (controlKey === 'main') tutState.mainSheetAngle = v;
  else if (controlKey === 'jib') tutState.jibSheetAngle = v;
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
