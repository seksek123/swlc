/**
 * coachBriefing.js
 * Olympic / National-Team Head Coach Level Post-Race Briefing Generator
 *
 * Synthesizes per-boat telemetry (trim, VMG, gennaker discipline, rudder drag, No-Go time,
 * start delay, leg splits) and World Sailing RRS incident logs into an authoritative
 * coaching evaluation report in Korean.
 */

function formatSecLabel(sec) {
  if (sec === null || sec === undefined || isNaN(sec)) return '--:--';
  const s = Math.max(0, Math.round(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function round1(v) {
  return Math.round((v || 0) * 10) / 10;
}

function pct(part, total) {
  if (!total || total <= 0) return 0;
  return Math.round((part / total) * 100);
}

function computeDerivedMetrics(player) {
  const st = player.stats || {};
  const ticks = st.racingTicks || 0;
  const incidents = Array.isArray(player.incidentLog) ? player.incidentLog : [];

  const rrsCollisionCount = incidents.filter(i => i.category === 'BOAT_COLLISION').length;
  const markTouchCount = incidents.filter(i => i.category === 'MARK_TOUCH').length;
  const gateCount = incidents.filter(i => i.category === 'GATE').length;
  const ocsCount = incidents.filter(i => i.category === 'OCS').length;
  const busDragCount = incidents.filter(i => i.category === 'HANGANG_BUS').length;

  const avgSpeedKnots = ticks > 0 ? round1(st.totalSpeedSum / ticks) : round1(player.speedKnots || 0);
  const maxSpeedKnots = round1(Math.max(st.maxSpeedKnots || 0, player.speedKnots || 0));
  const optimalTrimPct = pct(st.optimalTrimTicks || 0, ticks);
  const luffingPct = pct(st.luffingTicks || 0, ticks);
  const stalledPct = pct(st.stalledTicks || 0, ticks);
  const heavyRudderPct = pct(st.heavyRudderTicks || 0, ticks);
  const upwindVmgKnots = (st.upwindTicks || 0) > 0 ? round1(st.upwindVmgSum / st.upwindTicks) : 0;
  const downwindVmgKnots = (st.downwindTicks || 0) > 0 ? round1(st.downwindVmgSum / st.downwindTicks) : 0;
  const gennakerDownwindPct = (st.downwindTicks || 0) > 0 ? pct(st.gennakerDownwindTicks || 0, st.downwindTicks) : 0;
  const gennakerUpwindMistakeSec = round1((st.gennakerUpwindMistakeTicks || 0) * 0.05);
  const noGoTotalSec = round1(st.noGoTimeTotalSec || 0);

  return {
    avgSpeedKnots,
    maxSpeedKnots,
    optimalTrimPct,
    luffingPct,
    stalledPct,
    heavyRudderPct,
    upwindVmgKnots,
    downwindVmgKnots,
    gennakerDownwindPct,
    gennakerUpwindMistakeSec,
    noGoTotalSec,
    noGoEntries: st.noGoEntries || 0,
    tackCount: st.tackCount || 0,
    gybeCount: st.gybeCount || 0,
    startDelaySec: st.startCrossDelaySec !== null && st.startCrossDelaySec !== undefined ? round1(st.startCrossDelaySec) : null,
    totalDistanceM: Math.round(st.totalDistanceM || 0),
    legSplits: Array.isArray(st.legSplits) ? st.legSplits.slice() : [],
    penaltyCount: incidents.length,
    rrsCollisionCount,
    markTouchCount,
    gateCount,
    ocsCount,
    busDragCount
  };
}

function computeCoachGrade(player, allPlayers, metrics) {
  const totalBoats = Math.max(1, allPlayers.length);
  const rank = player.finishRank || player.rank || totalBoats;
  const rankRatio = totalBoats > 1 ? (totalBoats - rank) / (totalBoats - 1) : (player.status === 'FINISHED' ? 1 : 0.65);

  let score = 52;
  score += Math.round(rankRatio * 24);
  if (player.status === 'FINISHED') score += 8;
  score += Math.round((metrics.optimalTrimPct / 100) * 14);
  if (metrics.gennakerDownwindPct >= 65) score += 5;
  else if (metrics.gennakerDownwindPct >= 35) score += 2;

  score -= metrics.rrsCollisionCount * 9;
  score -= metrics.markTouchCount * 7;
  score -= metrics.gateCount * 8;
  score -= metrics.ocsCount * 8;
  score -= metrics.busDragCount * 5;
  score -= Math.min(8, Math.round(metrics.noGoTotalSec * 0.6));
  score -= Math.min(8, Math.round(metrics.gennakerUpwindMistakeSec * 0.8));
  if (metrics.heavyRudderPct >= 25) score -= 4;

  const clamped = Math.max(30, Math.min(99, score));
  let overallGrade = 'C';
  if (clamped >= 93) overallGrade = 'S';
  else if (clamped >= 87) overallGrade = 'A+';
  else if (clamped >= 80) overallGrade = 'A';
  else if (clamped >= 72) overallGrade = 'B+';
  else if (clamped >= 64) overallGrade = 'B';
  else if (clamped >= 55) overallGrade = 'C+';

  return { gradeScore: clamped, overallGrade };
}

function buildPenaltiesSection(player) {
  const incidents = Array.isArray(player.incidentLog) ? player.incidentLog : [];
  return incidents.map(inc => ({
    timeSec: round1(inc.timeSec || 0),
    timeLabel: formatSecLabel(inc.timeSec || 0),
    ruleCode: inc.ruleCode || 'RRS',
    category: inc.category || 'RULE',
    title: inc.title || '규칙 위반',
    detail: inc.detail || '',
    impact: inc.penaltyType || '페널티 적용'
  }));
}

function buildStrengths(player, metrics, rank, totalBoats) {
  const strengths = [];

  if (player.status === 'FINISHED' && rank === 1 && totalBoats > 1) {
    strengths.push(`치열한 ${totalBoats}척 플릿 경쟁에서 안정적인 코스 매니지먼트로 1위 골인을 확정지었습니다.`);
  } else if (player.status === 'FINISHED' && rank <= Math.ceil(totalBoats / 2)) {
    strengths.push(`전체 ${totalBoats}척 중 상위권(${rank}위)으로 완주하며 레이스 완주력과 순위 방어 능력을 보여주었습니다.`);
  }

  if (metrics.penaltyCount === 0) {
    strengths.push('경기 전반에 걸쳐 RRS(충돌·마크터치·OCS·Gate) 위반 없는 완전한 클린 세일링을 유지해 불필요한 360°/720° 회전 손실을 막았습니다.');
  }

  if (metrics.optimalTrimPct >= 60) {
    strengths.push(`유효 레이스 구간의 ${metrics.optimalTrimPct}%에서 최적 세일 트림을 유지해 평균 선속 ${metrics.avgSpeedKnots}kts(최고 ${metrics.maxSpeedKnots}kts)의 높은 추진 효율을 이끌어냈습니다.`);
  } else if (metrics.avgSpeedKnots >= 10.5) {
    strengths.push(`풍속 변화를 활용한 리치/브로드 구간의 가속 감각이 뛰어나 평균 ${metrics.avgSpeedKnots}kts(최고 ${metrics.maxSpeedKnots}kts)의 빠른 속도를 기록했습니다.`);
  }

  if (metrics.gennakerDownwindPct >= 60 && metrics.gennakerUpwindMistakeSec <= 2.0) {
    strengths.push(`풍하 구간의 ${metrics.gennakerDownwindPct}%에서 제네이커를 적시에 전개하고 풍상 오인 전개(총 ${metrics.gennakerUpwindMistakeSec}초)를 억제해 다운윈드 VMG ${metrics.downwindVmgKnots}kts를 극대화했습니다.`);
  }

  if (metrics.startDelaySec !== null && metrics.startDelaySec >= 0 && metrics.startDelaySec <= 4.0 && metrics.ocsCount === 0) {
    strengths.push(`스타트 건 직후 ${metrics.startDelaySec.toFixed(1)}초 만에 OCS 없이 출발선을 통과해 초기 레이닝(Lane) 선점 기반을 잘 마련했습니다.`);
  }

  if (metrics.upwindVmgKnots >= 5.2) {
    strengths.push(`풍상 비팅 구간에서 평균 VMG ${metrics.upwindVmgKnots}kts를 지켜내며 바람 대비 전진 효율을 양호하게 유지했습니다.`);
  }

  if (metrics.heavyRudderPct <= 10 && metrics.tackCount <= 14) {
    strengths.push(`급격한 러더 조타 비율이 ${metrics.heavyRudderPct}%로 낮아 수중 저항(Rudder Drag) 손실을 최소화한 부드러운 헬밍을 구사했습니다.`);
  }

  if (strengths.length < 2) {
    strengths.push(`총 항해 거리 ${metrics.totalDistanceM}m 동안 최고 선속 ${metrics.maxSpeedKnots}kts를 기록하며 코스 완주를 향한 기본 조종 감각을 확보했습니다.`);
    if (metrics.noGoTotalSec <= 4.0) {
      strengths.push(`노고존(No-Go Zone) 체류 시간을 총 ${metrics.noGoTotalSec}초 이내로 억제해 시속 상실 구간을 잘 피했습니다.`);
    } else {
      strengths.push(`마크 라운딩 및 방향 전환(${metrics.tackCount}회 택, ${metrics.gybeCount}회 자이브) 과정을 끝까지 수행하며 코스 완주 경험을 축적했습니다.`);
    }
  }

  return strengths.slice(0, 4);
}

function buildRegrets(player, metrics) {
  const regrets = [];

  if (metrics.rrsCollisionCount > 0) {
    regrets.push(`선박 간 시각적 충돌로 RRS 720° 2회전 페널티가 ${metrics.rrsCollisionCount}회 부과되어, 즉각 감속 및 2회전 회항으로 큰 거리·시간 손실이 발생했습니다.`);
  }
  if (metrics.markTouchCount > 0) {
    regrets.push(`마크·부표 접촉(RRS 제31조)이 ${metrics.markTouchCount}회 발생해 라운딩 직전/직후 흐름이 끊기고 360° 벌칙 회항을 수행해야 했습니다.`);
  }
  if (metrics.ocsCount > 0) {
    regrets.push(`스타트 건 이전에 출발선을 넘는 OCS 반칙(${metrics.ocsCount}회)으로 출발선 후방 복귀에 귀중한 초반 시간을 소모했습니다.`);
  }
  if (metrics.gateCount > 0) {
    regrets.push(`중간 레그 중 금지된 Start/Finish 게이트 통과 반칙(${metrics.gateCount}회)이 발생해 RC/Pin 외곽 회항으로 순위가 하락했습니다.`);
  }
  if (metrics.gennakerUpwindMistakeSec >= 2.0) {
    regrets.push(`풍상(TWA ≤75°) 구간에서 제네이커가 총 ${metrics.gennakerUpwindMistakeSec}초 동안 잘못 전개되어 속도가 60% 급감하는 치명적 손실을 입었습니다.`);
  } else if (metrics.downwindVmgKnots > 0 && metrics.gennakerDownwindPct < 45) {
    regrets.push(`풍하 구간의 제네이커 활용률이 ${metrics.gennakerDownwindPct}%에 그쳐, 브로드 리치(+30% 속도 부스트) 구간에서 충분한 추월 탄력을 얻지 못했습니다.`);
  }
  if (metrics.noGoTotalSec >= 5.0) {
    regrets.push(`노고존(바람 정면 ±42°) 진입 누적이 ${metrics.noGoTotalSec}초(${metrics.noGoEntries}회)에 달해 보트 스피드가 0kts 근처로 떨어지며 리스타트 가속 손실이 반복되었습니다.`);
  }
  if (metrics.luffingPct >= 22 || metrics.stalledPct >= 22) {
    const bias = metrics.luffingPct >= metrics.stalledPct
      ? `세일 과개방 러핑(${metrics.luffingPct}%)`
      : `시트 과긴장 스톨(${metrics.stalledPct}%)`;
    regrets.push(`풍각 변화에 따른 시트 트림 추종이 늦어 ${bias} 구간이 길어졌고, 최적 트림 유지율(${metrics.optimalTrimPct}%)이 목표치(70%+)에 못 미쳤습니다.`);
  }
  if (metrics.heavyRudderPct >= 18) {
    regrets.push(`전체 주행의 ${metrics.heavyRudderPct}%에서 24° 이상의 과도한 러더 꺾임을 사용해 방향 전환마다 수중 항력 브레이크가 걸렸습니다.`);
  }
  if (metrics.busDragCount > 0) {
    regrets.push(`한강버스 항로 안전 반경(${metrics.busDragCount}회)에 접근해 5초간 항주파에 끌려가며 원치 않는 항로 이탈을 겪었습니다.`);
  }
  if (player.status !== 'FINISHED') {
    regrets.push(`현재 ${player.legName || '레이스 진행 중'} 단계에서 종료되어(DNF) 최종 피니시 라인 통과 기록을 남기지 못했습니다.`);
  }

  if (regrets.length === 0) {
    if (metrics.startDelaySec !== null && metrics.startDelaySec > 6.0) {
      regrets.push(`스타트 건 이후 출발선 통과까지 ${metrics.startDelaySec.toFixed(1)}초가 소요되어 초반 클리어 에어 선점이 약간 늦었습니다.`);
    } else {
      regrets.push(`전반적으로 매우 견고한 레이스를 펼쳤으나, 일부 변침 구간의 미세한 최적 트림 손실(${Math.max(0, 100 - metrics.optimalTrimPct)}%)을 더 줄일 여지가 남아 있습니다.`);
    }
  }

  return regrets.slice(0, 4);
}

function buildImprovements(player, metrics) {
  const tips = [];

  if (metrics.rrsCollisionCount > 0 || metrics.markTouchCount > 0) {
    tips.push('RRS Part 2 전술 선행 판단 훈련: 교차 전 포트-스타보드(10조)·풍상-풍하(11조) 우선권을 20~30m 전에 미리 판독하고, 마크 반경 110m 존 진입 전 안쪽/바깥쪽 오버랩 정리로 720°·360° 페널티를 원천 차단하세요.');
  }
  if (metrics.ocsCount > 0 || (metrics.startDelaySec !== null && metrics.startDelaySec > 6.0)) {
    tips.push('Time-on-Distance(시간-거리) 스타트 루틴: 30초 카운트다운 중 T-12초~T-8초 구간에서 시트 트림과 가속 각도(TWA 48°~52°)를 먼저 맞춰 건과 동시에 2초 이내로 출발선을 통과하세요.');
  }
  if (metrics.noGoTotalSec >= 4.0) {
    tips.push('노고존 3초 진입 방지 조타: 클로즈홀드(TWA 45°~50°)에서 태킹 시 러더를 끝까지 유지해 90°(반대 택 45°)를 단번에 통과하고, 타겟 각도 직전에 러더를 0°로 복원해 데드존 체류를 끊으세요.');
  }
  if (metrics.optimalTrimPct < 68 || metrics.luffingPct >= 18 || metrics.stalledPct >= 18) {
    tips.push('AWA 기준 세일 트림 매칭: 풍향 대비 보트 각도가 변할 때마다 메인·집 시트를 동시에 보정(풍상 14~22°, 빔 32~42°, 브로드 55~70°)하여 텔테일 흐름을 살린 최적 트림 75% 이상을 목표로 삼으세요.');
  }
  if (metrics.gennakerUpwindMistakeSec >= 1.5 || metrics.gennakerDownwindPct < 60) {
    tips.push('Mark 2 전개 / Mark 4 선회 전 회수 드릴: 리치 마크(M2)를 도는 즉시 TWA 85° 이상 구간에서 제네이커를 올리고, 풍하 마크(M4) 접근 30m 전에 먼저 내려 풍상 복귀 시 속도 60% 급락을 막으세요.');
  }
  if (metrics.heavyRudderPct >= 15) {
    tips.push('저항 최소화 소타각(Micro-Steer) 습관: 직진 보정이나 완만한 각도 수정에는 러더 각도를 ±8°~±15° 이내로 유지하고, 세일 밸런스로 자연스러운 선회를 유도하세요.');
  }
  if (metrics.gateCount > 0) {
    tips.push('코스 레이아웃 및 게이트 금지 구역 인지: 마지막 피니시 레그 전까지 RC–Pin 라인은 절대 통과 금지 게이트임을 염두에 두고, M4 라운딩 후 RC/Pin 외곽 항로를 선택하세요.');
  }
  if (metrics.busDragCount > 0) {
    tips.push('한강버스 항로 85m 안전 이격: 서쪽 수로(가양↔월드컵대교) 주행 시 접근 중인 한강버스 진행 선상과 85m 이상 간격을 두고, 부득이할 경우 선수 앞이 아닌 선미 뒤쪽을 통과하세요.');
  }

  const defaults = [
    '풍상 VMG 극대화 페이스 훈련: 바람 변화(시프트)와 마크 방위를 동시에 보며 불필요한 원거리 오버슈트(Layline 초과 항해)를 줄여 코스 최단 시간 완주를 노리세요.',
    '마크 3정거리(110m) 진입 셋업 루틴: 모든 마크는 반시계(Port) 회항이므로, 진입 전 넓은 각도에서 접근해 안쪽으로 좁게 빠져나오는 "Wide-In, Tight-Out" 궤적을 구사하세요.',
    '프리-스타트 라인 포지셔닝 고도화: 출발 10초 전 RC선·Pin 중 유리한 엔드(Favored End)와 맑은 바람길(Clear Air)을 먼저 점유해 첫 레그부터 선두권을 장악하세요.'
  ];
  for (const d of defaults) {
    if (tips.length >= 3) break;
    tips.push(d);
  }

  return tips.slice(0, 4);
}

function buildClosingNote(player, allPlayers, metrics, gradeInfo) {
  const totalBoats = Math.max(1, allPlayers.length);
  const rank = player.finishRank || player.rank || totalBoats;
  const leader = allPlayers
    .filter(p => p.status === 'FINISHED' && p.elapsedSeconds !== null && p.elapsedSeconds !== undefined)
    .sort((a, b) => parseFloat(a.elapsedSeconds) - parseFloat(b.elapsedSeconds))[0];

  let gapSentence = '';
  if (player.status === 'FINISHED' && leader && leader.id !== player.id) {
    const gap = Math.max(0, round1(parseFloat(player.elapsedSeconds) - parseFloat(leader.elapsedSeconds)));
    gapSentence = ` 1위(${leader.name})와의 기록 차이는 ${gap.toFixed(1)}초로,`;
  } else if (player.status === 'FINISHED' && rank === 1) {
    gapSentence = totalBoats > 1
      ? ' 이번 레이스 선두 주자로서 플릿 전체 페이스를 성공적으로 주도했으며,'
      : ' 단독 타임 트라이얼 완주를 통해 안정적인 보트 컨트롤을 증명했으며,';
  } else {
    gapSentence = ' 이번 경기 데이터를 기준으로 보트 핸들링 패턴이 뚜렷하게 확인되었으며,';
  }

  let primaryFocus = '트림 일관성과 마크 라운딩 직후 가속 연결';
  if (metrics.rrsCollisionCount > 0 || metrics.markTouchCount > 0) {
    primaryFocus = 'RRS 우선권 선행 판독 및 마크 주변 안전 거리 확보';
  } else if (metrics.gennakerUpwindMistakeSec >= 2.0) {
    primaryFocus = 'Mark 4 진입 전 제네이커 조기 회수 습관화';
  } else if (metrics.noGoTotalSec >= 5.0) {
    primaryFocus = '신속한 태킹 완료 및 노고존 회피';
  } else if (metrics.optimalTrimPct < 60) {
    primaryFocus = 'AWA 연동 실시간 메인/집 시트 트림 정밀도 향상';
  }

  return `[수석 요트 지도자 총평] ${player.name} 선수는 종합 평가 ${gradeInfo.overallGrade}(${gradeInfo.gradeScore}점, ${player.status === 'FINISHED' ? `${rank}위 완주` : '미완주'})를 기록했습니다.${gapSentence} 다음 레이스에서는 특히 "${primaryFocus}"에 집중하여 VMG 손실 구간을 걷어낸다면 한 단계 더 높은 포디엄 퍼포먼스를 발휘할 것입니다.`;
}

function generatePlayerBriefing(player, allPlayers = [], raceMeta = {}) {
  const list = Array.isArray(allPlayers) && allPlayers.length > 0 ? allPlayers : [player];
  const metrics = computeDerivedMetrics(player);
  const gradeInfo = computeCoachGrade(player, list, metrics);
  const rank = player.finishRank || player.rank || list.length;

  let coachHeadline = '';
  if (gradeInfo.overallGrade === 'S' || (player.status === 'FINISHED' && rank === 1 && metrics.penaltyCount === 0)) {
    coachHeadline = `무결점 규칙 준수와 날카로운 VMG 운영이 돋보인 챔피언십 레벨 레이스 (${gradeInfo.overallGrade})`;
  } else if (metrics.penaltyCount >= 2) {
    coachHeadline = `기본 주행 잠재력은 충분하나 ${metrics.penaltyCount}건의 규칙 반칙 회항으로 포디엄 속도를 잃은 아쉬운 레이스`;
  } else if (player.status === 'FINISHED') {
    coachHeadline = `트림 효율 ${metrics.optimalTrimPct}%·평균 ${metrics.avgSpeedKnots}kts를 기록한 ${rank}위 완주 (보완 시 상위 도약 유력)`;
  } else {
    coachHeadline = `완주 전 경기가 종료되었으나 핵심 항해 데이터가 확보되어 다음 레이스 도약의 기준점을 세웠습니다.`;
  }

  return {
    playerId: player.id,
    name: player.name,
    sailNo: player.sailNo || 'GM',
    color: player.color || '#00f0ff',
    colorName: player.colorName || '',
    status: player.status,
    finishRank: player.finishRank || null,
    liveRank: player.rank || rank,
    elapsedSeconds: player.elapsedSeconds || null,
    courseType: raceMeta.courseType || 'L1',
    courseName: raceMeta.courseName || 'L1 코스',
    overallGrade: gradeInfo.overallGrade,
    gradeScore: gradeInfo.gradeScore,
    coachHeadline,
    metrics,
    penalties: buildPenaltiesSection(player),
    strengths: buildStrengths(player, metrics, rank, list.length),
    regrets: buildRegrets(player, metrics),
    improvements: buildImprovements(player, metrics),
    coachClosingNote: buildClosingNote(player, list, metrics, gradeInfo)
  };
}

function generateRaceBriefing(gameEngine) {
  const players = Array.from(gameEngine.players ? gameEngine.players.values() : []);
  const sorted = [...players].sort((a, b) => {
    if (a.finishRank && b.finishRank) return a.finishRank - b.finishRank;
    if (a.finishRank) return -1;
    if (b.finishRank) return 1;
    return (a.rank || 999) - (b.rank || 999);
  });

  const courseType = gameEngine.courseType || 'L1';
  const courseName = (gameEngine.getGameState && gameEngine.getGameState().courseName) || courseType;
  const raceMeta = {
    courseType,
    courseName,
    windDirection: Math.round(gameEngine.windDirection || 317),
    windSpeed: round1(gameEngine.windSpeed || 25)
  };

  const boats = sorted.map(p => {
    const briefing = generatePlayerBriefing(p, sorted, raceMeta);
    p.coachBriefing = briefing;
    return briefing;
  });

  const finishedCount = boats.filter(b => b.status === 'FINISHED').length;
  const winner = boats.find(b => b.finishRank === 1) || boats[0] || null;
  const fleetPenaltyTotals = boats.reduce((acc, b) => {
    acc.total += b.metrics.penaltyCount;
    acc.rrsCollisions += b.metrics.rrsCollisionCount;
    acc.markTouches += b.metrics.markTouchCount;
    acc.ocs += b.metrics.ocsCount;
    acc.gate += b.metrics.gateCount;
    acc.hangangBus += b.metrics.busDragCount;
    return acc;
  }, { total: 0, rrsCollisions: 0, markTouches: 0, ocs: 0, gate: 0, hangangBus: 0 });

  const fleetSummary = winner
    ? `${courseName} (풍향 ${raceMeta.windDirection}° / ${raceMeta.windSpeed}kts)에서 총 ${boats.length}척 중 ${finishedCount}척 완주 · 선두 ${winner.name}(${winner.overallGrade}, ${winner.elapsedSeconds ? `${winner.elapsedSeconds}s` : '진행중'})`
    : `${courseName} 참가 선박이 없습니다.`;

  return {
    generatedAt: Date.now(),
    status: gameEngine.status || 'FINISHED',
    ...raceMeta,
    totalPlayers: boats.length,
    finishedCount,
    winner: winner ? { playerId: winner.playerId, name: winner.name, elapsedSeconds: winner.elapsedSeconds, overallGrade: winner.overallGrade } : null,
    fleetPenaltyTotals,
    fleetSummary,
    boats
  };
}

module.exports = {
  generatePlayerBriefing,
  generateRaceBriefing,
  formatSecLabel
};
