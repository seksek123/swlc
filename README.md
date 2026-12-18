# ⛵ 서울수상레포츠센터 멀티플레이어 요트 레이스 게임 (swlc)

> **v0.2.3 · J/80 세일링 물리 엔진 × World Sailing RRS 판정 × 모바일 QR 리모콘 × 자동 데모 모드**  
> 한강 난지 특설 수역(가양대교 ↔ 월드컵대교)에서 스마트폰을 실제 요트 조종기(`/remote`)로 삼아 실시간 멀티플레이어 요트 레이스를 즐길 수 있는 독립형 Node.js 게임 플랫폼입니다.

---

## 🌟 주요 핵심 기능

### 1. 20Hz 실시간 세일링 물리 엔진 & 한강 경기장 뷰 (`/dashboard`)
- **J/80 세일링 물리 시뮬레이션**:
  - `20Hz`(50ms) 주기 물리 계산 및 `3.0x` 게임 시간 배율로 박진감 있는 레이스 진행.
  - True Wind Angle(TWA) 기반 폴라 스피드, 노고존(No-Go Zone, 42° 미만) 감속·정지(`0.0kts`), 메인/지브 시트 트림 효율(`isOptimalTrim`, `isLuffing`, `isStalled`), 힐 각도(Heel), 러더 유체 저항 반영.
  - **제네이커(Gennaker) 공기역학**: 풍하 주행(`TWA >= 85°`) 전개 시 속도 `+30%` 가속(최대 `20.5kts`), 풍상 구간 전개 시 페널티 감속.
- **한강 수역 및 시각 레이어**:
  - 동적 **바람 흐름 화살표 레이어**(50% 반투명·선명한 벡터 표시).
  - **나침반 드래그 360° 경기장 배경(뷰포트) 회전**: 대시보드 우측 **실시간 풍향/풍속** 팝업의 나침반을 마우스 드래그 또는 휠로 돌리거나 **`수평` · `수직` · `정북`** 버튼을 눌러 한강 배경과 경기장 화면 전체를 원하는 각도로 회전할 수 있습니다(실제 부표·선수·다리 라벨은 정립 유지, 경기 좌표 불변).
  - **교량 하부 통과 레이어링**: 모든 경기정·한강버스가 월드컵대교·가양대교 다리 아래(`bridgeDeckPane`)를 지나가도록 z-index/Pane 분리.
  - **0.25 단위 4배 정밀 줌**, 투명 배경 UI 패널(경기장 시야 극대화), 기본 항적 OFF(200m 꼬리 표시) / 전체 항적 ON 토글.

### 2. World Sailing 경기규칙(RRS) & 그래픽 선체 충돌 판정
- **그래픽 실선체 폴리곤 충돌 판정 (`worldSailingRules.js`)**:
  - 화면에 보이는 요트 7-꼭짓점 선체와 부표/RC선 원형 히트박스를 기하학적으로 직접 판정.
  - **RRS 10(포트-스타보드)**, **RRS 11(풍상-풍하)**, **RRS 12(전방정-후방정)**, **RRS 13(태킹 중)**, **RRS 18(마크 룸 110m 존)**, **RRS 31(마크 터치)** 자동 판정.
- **통일 360° 1회전 벌칙**:
  - 경기 속도감과 재미를 위해 모든 회전 페널티를 **360° 1회전**으로 통일하고, 좌측 실시간 순위표 이름 아래 발생한 반칙 내역을 즉시 표시.
- **엄격한 좌현 마크 회항 (Rule 28 Port Rounding)**:
  - **모든 마크는 반시계방향으로 좌현에 두고 돌아야 유효**(벌칙 수행 중 회항 불인정, 정횡·후방 사분면 `185°~305°` + 출구 방향 섹터 `5°~140°` + 다음 마크 침로 정렬 동시 충족 시 통과 인정).
- **스타트/피니시 외 전 구간 Gate 통과 금지 & OCS 복귀**:
  - **Gate(RC–Pin 라인)는 스타트(Leg 1)와 피니시(최종 Leg)에서만 통과 가능**하며, 중간 레그(L1: Leg 2~6 / L2: Leg 2~9)에서 통과 시 `RRS-28` Gate 반칙 부여(RC/Pin 외곽 회항으로 해소).
  - 스타트 시 조기 출발(**OCS**) 발생 시 Gate 반칙 없이 출발선 후방으로 복귀하면 즉시 정상 재출발 허용.
- **한강버스 장애물 (`17.6kts`, 항주파 반경 `68m`)**:
  - 가양대교 ↔ 월드컵대교 구간을 왕복하는 한강버스 `68m` 위험 반경 진입 시 선박 외곽 항주파 쪽으로 밀려나며 `5초`간 드래그 페널티 적용.

### 3. 코스 구성 (L1 / L2)

| 코스 | 총 레그 | 정식 마크 순회 순서 |
| :---: | :---: | :--- |
| **L1** | 7 Legs | `Start → Mark 1 → Mark 2 → Mark 4 → Mark 1 → Mark 2 → Finish` |
| **L2** | 10 Legs | `Start → Mark 1 → Mark 2 → Mark 4 → Mark 1 → Mark 2 → Mark 4 → Mark 1 → Mark 2 → Finish` |

### 4. 모바일 QR 리모콘 (`/remote`) & 투명 글래스 게임방법
- **QR 원클릭 입장**: 대시보드 플레이어 입장 QR 박스(`Cloudflare Quick Tunnel` 공인 URL 또는 같은 공유기 `LAN` IP 자동 감지)를 스캔해 앱 설치 없이 즉시 조종기 실행.
- **가시성·조작성 특화 리모콘 UI**:
  - 다양한 스마트폰 화면에서 슬라이더가 잘리지 않는 반응형 레이아웃(`ResizeObserver` / `overflow-y-auto`).
  - 세로 **지브 시트(Jib)** · **메인 시트(Main)** 슬라이더, 하단 **러더(Rudder)** 휠, 원터치 **제네이커(Gennaker) ON/OFF** 토글, 실시간 `TWA`/범주 상태/벌칙 진행률 표시.
- **투명 글래스 게임방법 팝업 (`05-how-to-play.js`)**:
  - 실제 경기장 위에 반투명 오버레이로 실제 리모콘과 동일한 UI를 띄워 손가락 애니메이션 시연으로 요트 움직임을 직관적으로 학습.

### 5. 무한 데모 모드 (Demo Mode) & AI 조종 학습
- 대시보드 QR 박스 위에 **실제 리모콘과 1:1 동기화되는 데모 리모콘 오버레이**를 띄우고 L1 코스를 무한 반복 시연(`06-demo-mode.js`, `demoAutopilot.js`).
- **참가 3척 구성**:
  - **`리모콘호`** (네온 시안 `#00f0ff`): 외부 리모콘 제어(`GAME_CONTROL`)로만 조타되며, 풍상 `Mark 1` 이상적 레이라인·실시간 `TWA` 최적 트림·2마크 통과 후 제네이커 전개·Gate 엄수 주행을 시연.
  - **`데모1호`** (반투명 점선 핫 마젠타 `#ff007f`) & **`데모2호`** (반투명 점선 앰버 오렌지 `#ffaa00`): 시청자가 `리모콘호`와 쉽게 구분할 수 있도록 반투명 점선 스타일로 렌더링되는 AI 경쟁 요트.
- `RRS 10/11/12/14/18` 사전 피항과 마크 회피·벌칙 후 복귀를 거쳐 3척 모두 **10분(600초) 이내** 완주 후 다음 라운드로 자동 재시작.

### 6. 올림픽 요트 지도자 관점 사후 경기 브리핑 (`coachBriefing.js`)
- 경기 종료 시 참가 요트별로 경기 중 발생한 반칙, 잘한 점, 아쉬운 점, 향후 개선 방향 및 종합 등급/점수를 지도자 관점으로 생성해 대시보드 및 모바일 리모콘에서 바로 열람 가능.

---

## 🚀 빠른 시작 및 실행 방법

### 사전 요구사항
- **Node.js `>= 18.0.0`** (`package.json` 기준)

### 방법 1. Windows 원클릭 실행 (가장 간편)
프로젝트 폴더 내 배치 파일을 더블클릭하면 서버 실행과 동시에 기본 브라우저로 대시보드가 열립니다.
- [`서버실행.bat`](./서버실행.bat): `node_modules` 미설치 시 자동 `npm install` 후 서버 및 대시보드 실행 (`bin\node.exe` 포터블 런타임 우선 지원).
- [`run.bat`](./run.bat): 바로 서버 및 대시보드 실행.

### 방법 2. 터미널 실행
```powershell
cd D:\My_Apps\swlc
Copy-Item .env.example .env   # 필요 시 포트/터널 설정 수정 (macOS/Linux: cp .env.example .env)
npm install
npm start                     # 개발 자동 재시작: npm run dev
```

실행 후 브라우저 접속 주소:
- **게임 대시보드 (운영 PC / 관전)**: `http://localhost:3000/dashboard`
- **모바일 리모콘 (직접 테스트)**: `http://localhost:3000/remote`
- **헬스 체크**: `http://localhost:3000/health`

### 환경변수 (`.env.example` 참고)

| 변수명 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP 및 WebSocket 서버 포트 |
| `ENABLE_TUNNEL` | `true` | Cloudflare Quick Tunnel 자동 실행 여부 (`false` 시 LAN/로컬 전용) |
| `DATA_DIR` | `./data` | 부표 좌표(`custom_marks.json`) 등 데이터 저장 경로 |
| `ADMIN_KEY` | *(비어 있음)* | 선택형 원격 운영자 PIN/비밀번호 (미설정 시 `localhost` 전용, 설정 시 외부 대시보드에서도 PIN 인증 후 운영 제어 가능. `localhost` PC는 설정 여부와 무관하게 인증 생략) |

### 운영 보안 모델
- **로컬호스트(`localhost` / `127.0.0.1`) 자동 운영자 권한 (기존과 100% 동일)**: 서버가 실행 중인 현장 PC에서 접속할 때는 `ADMIN_KEY` 설정 여부와 관계없이 별도 로그인·PIN 입력 없이 즉시 모든 운영 기능을 사용할 수 있습니다.
- **선택형 원격 운영자 인증 (`ADMIN_KEY`)**: 서버 환경변수에 `ADMIN_KEY`를 설정하면, Render.com 등 외부 호스팅 환경이나 원격 태블릿 대시보드 상단에 **`🔑 운영자 인증`** 버튼이 표시됩니다. 운영자 PIN을 입력하면 서버가 상수 시간 비교(`crypto.timingSafeEqual`)로 검증한 뒤 HTTP 헤더(`x-admin-key`)와 WebSocket(`ADMIN_AUTH`) 세션을 잠금 해제합니다(현재 브라우저 탭 `sessionStorage` 유지).
- **미인증 외부 접속 차단**: `ADMIN_KEY`가 없거나 일치하지 않는 외부 접속자의 경기 시작/정지/리셋, 코스 변경(L1/L2), 풍속 조절, 항적 모드, 한강버스 수동 스폰, 부표 위치 이동, 데모 모드 시작/종료 요청은 모두 `403 FORBIDDEN`으로 차단됩니다.
- **원격 플레이어 권한**: 모바일 리모콘 접속자는 본인이 입장한 `playerId`에 대한 조종(`GAME_CONTROL`) 및 퇴장(`GAME_LEAVE`)만 수행할 수 있습니다.

---

## 🌐 무료 공개 서버 배포 및 현장 운영 가이드

### 방법 1. 현장 노트북 로컬 실행 + 내장 Cloudflare Tunnel (추천)
별도 포트포워딩 없이 `.env`에 `ENABLE_TUNNEL=true`(기본값)로 `npm start`를 실행하면 `TunnelService`가 자동으로 `*.trycloudflare.com` HTTPS/WSS 임시 공개 URL을 발급해 대시보드 QR 코드에 반영합니다. 스마트폰으로 QR을 스캔하면 즉시 리모콘에 접속할 수 있습니다.

### 방법 2. Render.com 무료 웹 서비스 배포
1. GitHub 저장소(`seksek123/swlc`)를 [Render.com](https://render.com/) Web Service에 연결합니다.
2. 배포 설정:
   - **Name**: `swlc` *(접속 주소: `https://swlc.onrender.com`)*
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Health Check Path**: `/health`
   - **Environment Variables**:
     - `ENABLE_TUNNEL=false` (Render가 자체 HTTPS/WSS 도메인 제공)
     - `ADMIN_KEY=<원하는_운영자_PIN>` *(권장 — 설정 시 Render 대시보드 상단에 `🔑 운영자 인증` 버튼이 활성화되어 원격에서도 시작/정지/코스/풍속/데모 제어 가능)*
3. **운영 방법**:
   - 일반 관람객이나 QR로 입장한 선수는 `ADMIN_KEY`를 모르므로 관전/리모콘 조종만 가능합니다.
   - 대회 운영자는 Render 대시보드(`/dashboard`) 좌측 상단의 **`🔑 운영자 인증`** 버튼을 눌러 설정한 `ADMIN_KEY`를 한 번만 입력하면 현장 PC와 동일하게 대회를 운영할 수 있습니다. (`ADMIN_KEY`를 비워두면 Render는 완전 관람 전용으로 동작하며, 대회 현장 운영은 현장 PC 로컬 실행을 권장합니다.)

---

## 🏗️ 디렉토리 구조 및 API 레퍼런스

```text
swlc/
├── server.js                         # Express + WebSocket 게임 서버 및 REST/WS 라우팅
├── package.json                      # 스크립트(start, dev, test, build:css, bump) & 의존성
├── run.bat / 서버실행.bat            # Windows 원클릭 실행 스크립트
├── .env.example                      # 기본 환경변수 템플릿
├── data/
│   └── custom_marks.json             # 사용자 지정 부표 좌표(RC, Pin, M1, M2, M4)
├── src/
│   ├── engine/
│   │   ├── gameEngine.js             # 20Hz 세일링 물리, L1/L2 규칙, 데모 루프, 한강버스 엔진
│   │   ├── worldSailingRules.js      # 7-꼭짓점 선체-마크/선체-선체 시각 충돌 및 RRS 판정
│   │   ├── demoAutopilot.js          # 데모 모드 3척 전술(레이라인, Gate 우회, 피항, 벌칙 복귀)
│   │   ├── coachBriefing.js          # 요트 지도자 관점 사후 경기 브리핑 생성기
│   │   ├── courseContext.js          # 코스/풍속/부표/항적 상태 관리 및 영속화
│   │   ├── hanRiverShore.js          # 한강 수역 경계/해안 충돌 감지 (Node + 브라우저 UMD)
│   │   ├── lineCrossing.js           # 2D 선분 교차 및 거리/방위각 기하 계산
│   │   └── lineCrossing.test.js      # 기하 엔진 단위 테스트
│   ├── services/
│   │   └── tunnelService.js          # Cloudflare Quick Tunnel 연동 서비스
│   └── styles/tailwind.input.css     # Tailwind 입력 스타일
├── public/
│   ├── dashboard/
│   │   ├── index.html                # 관제/게임 대시보드 UI
│   │   ├── css/dashboard.css         # 대시보드 커스텀 스타일
│   │   └── js/
│   │       ├── 01-map-and-bridges.js # 한강 지도, 다리 Pane, 바람 흐름 레이어
│   │       ├── 02-game-render.js     # 요트/고스트/항적/마크/순위표/브리핑 렌더링
│   │       ├── 03-qr-and-ws.js       # QR 생성, WebSocket 연결 및 1Hz/20Hz 상태 동기화
│   │       ├── 04-init.js            # 대시보드 컨트롤 핸들러 및 초기화
│   │       ├── 05-how-to-play.js     # 투명 글래스 게임방법 인터랙티브 시연 팝업
│   │       └── 06-demo-mode.js       # 데모 모드 오버레이, 손가락 애니메이션, 1:1 리모콘 싱크
│   ├── remote/index.html             # 모바일 전용 요트 리모콘 PWA UI
│   └── vendor/                       # Leaflet, QRCode, Tailwind 빌드 CSS, 폰트 에셋
├── scripts/bump_version.js           # 10진 올림 버전 증가 스크립트
└── tests/
    ├── run_all.js                    # 전체 테스트 러너
    └── game.test.js                  # 코어/충돌/Gate/데모/HTTP+WS/UI 종합 검증
```

### 주요 REST API (`server.js`)

| 메서드 & 경로 | 권한 | 설명 |
| :--- | :---: | :--- |
| `GET /health` | 공개 | 서버 버전, 게임 상태, 코스, 접속 요트 수 조회 |
| `GET /api/tunnel` | 공개 | 터널/LAN 접속 URL 및 QR 대상 주소 조회 |
| `GET /api/admin/status` | 공개 | 현재 접속자의 로컬/운영자 인증 상태 및 `ADMIN_KEY` 활성화 여부 조회 |
| `POST /api/admin/verify` | 공개 | 원격 운영자 PIN(`{ adminKey }`) 상수 시간 검증 |
| `GET /api/game/state` | 공개 | 전체 게임 상태 스냅샷 조회 |
| `GET /api/game/briefing` | 공개 | 사후 요트별 코치 브리핑 조회 |
| `GET /api/marks` | 공개 | 부표 좌표(`rc`, `pin`, `mark1`, `mark2`, `mark4`) 및 바람 조회 |
| `GET /api/game/trail-mode` | 공개 | 항적 전체 표시 모드 여부 조회 |
| `POST /api/game/join` | 공개 | 플레이어 입장 (`{ playerId, name }`) |
| `POST /api/game/control` | 공개 | 요트 조종 입력 (`{ playerId, controls }`) |
| `POST /api/game/start` / `stop` / `reset` | 운영자 (로컬 / ADMIN_KEY) | 카운트다운 시작, 정지, 대기 리셋 |
| `POST /api/game/demo/start` / `stop` | 운영자 (로컬 / ADMIN_KEY) | 무한 데모 모드 시작 / 종료 |
| `POST /api/game/course` | 운영자 (로컬 / ADMIN_KEY) | 코스 변경 (`L1` / `L2`) |
| `POST /api/game/wind` | 운영자 (로컬 / ADMIN_KEY) | 풍속 설정 (`{ speedKnots }`) |
| `POST /api/game/trail-mode` | 운영자 (로컬 / ADMIN_KEY) | 전체 항적 토글 (`{ isFullTrailMode }`) |
| `POST /api/game/spawn-bus` | 운영자 (로컬 / ADMIN_KEY) | 한강버스 수동 스폰 |
| `POST /api/marks` | 운영자 (로컬 / ADMIN_KEY) | 대기 상태에서 마크 좌표 이동 |

### 주요 WebSocket 메시지
- **서버 → 클라이언트**: `SERVER_VERSION`, `TUNNEL_STATUS`, `ADMIN_AUTH_RESULT`, `GAME_STATE_UPDATE`, `GAME_TICK_DELTA` / `GAME_COUNTDOWN_SYNC`, `GAME_LEG_ADVANCE`, `GAME_FINISH_EVENT`, `GAME_ALL_FINISHED`, `GAME_PENALTY_ALERT`, `GAME_PENALTY_CLEARED`, `BUS_PENALTY_EVENT`, `MARKS_UPDATED`, `TRAIL_MODE_UPDATE`
- **클라이언트 → 서버**: `GAME_JOIN`, `GAME_CONTROL`, `GAME_LEAVE`, `ADMIN_AUTH`, `ADMIN_LOGOUT`, (운영자 전용: `GAME_START`, `GAME_STOP`, `GAME_RESET`, `SET_COURSE_TYPE` / `GAME_SET_COURSE`, `SET_TRAIL_MODE`)

---

## 🧪 개발, 테스트 및 버전 관리

```powershell
# 1. 전체 자동 검증 실행 (기하 엔진 + L1/L2 코스 + Gate/충돌 + 데모 완주/복구 + HTTP/WS + UI 점검)
npm test

# 2. Tailwind CSS 정적 번들 재빌드
npm run build:css

# 3. 10진 올림 자동 버전 증가 (예: 0.1.6 -> 0.1.7, 0.1.9 -> 0.2.0)
npm run bump
```

---

## 📝 버전 히스토리

| 버전 | 주요 변경 사항 |
| :--- | :--- |
| **v0.0.1 ~ v0.0.4** | 독립 게임 프로젝트 분리, QR 원격 입장(터널+LAN), 반투명 바람 흐름 화살표 레이어, 한강버스(`17.6kts` / `85m`), L1/L2 코스 정합성 검증 |
| **v0.0.5 ~ v0.0.7** | 그래픽 선체 폴리곤 충돌(RRS 10/11/12/13/18/31), 모든 회전 벌칙 **360° 통일**, 순위표 반칙 사유 표시, Gate 없는 OCS 복귀, 한강버스 위험 반경 `68m`(-20%), 항적 OFF 기본값(200m 꼬리) |
| **v0.0.8 ~ v0.1.0** | 4배 정밀 줌(`0.25` 단계), 실제 리모콘 UI 미러링 투명 글래스 게임방법 팝업 |
| **v0.1.1 ~ v0.1.2** | L1 무한 데모 모드(`#demoRemoteOverlay` 1:1 싱크 + 점선 AI 라이벌), PD 조타 댐핑 및 신사적 사전 피항 |
| **v0.1.3 ~ v0.1.4** | `리모콘호`/`데모1호`/`데모2호` 명칭 통일 및 등급 표기 제거, 이상적 레이라인 최적화, 데모 1·2호 반투명 선명 색상(`#ff007f`, `#ffaa00`) 적용 |
| **v0.1.5** | 엄격한 좌현 마크 회항 판정, 마크 터치 후 360° 복귀·완주, 2마크 통과 후 제네이커 전개, 전원 10분 이내 완주 |
| **v0.1.6** | `hasPassedStart` WebSocket 직렬화 보완 및 스타트·피니시 외 전 구간 Gate 통과 금지/우회 강화 |
| **v0.1.7** | Render·원격 태블릿 운영을 위한 선택형 `ADMIN_KEY` 운영자 PIN 인증 추가 (`localhost` 무인증 운영 100% 유지) |
| **v0.1.8** | 서버 버전 업그레이드 감지 시 열려 있는 대시보드·모바일 리모콘 자동 새로고침(`SERVER_VERSION` + `no-cache`) |
| **v0.1.9** | 프로젝트·패키지·GitHub·로컬 경로 명칭을 `swlc`(`swlc.onrender.com`)로 통합 변경 |
| **v0.2.0** | 실시간 풍향/풍속 팝업 내 나침반 드래그 추가 |
| **v0.2.1** | 전체 경기장 배경(지도 뷰포트) 360° 회전 (`수평`·`수직`·`정북` 프리셋 + 나침반 자유 드래그·휠, 라벨 정립 유지 & 회전 팬/줌 보정) |
| **v0.2.2** | 회전 뷰포트 깜박임 해소(GPU 레이어·바람 캔버스·10Hz 마커 리페인트 최적화) 및 초기 로드·F5 시 경기장 마크 중앙 고정 |
| **v0.2.3** | 회전 전환 스핀 플래시·지도 내부 `backdrop-filter` GPU 깜박임·10Hz 항적 SVG 재생성 완전 제거 및 타일 버퍼(`keepBuffer: 4`) 최적화 |
