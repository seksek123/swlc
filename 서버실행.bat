@echo off
chcp 949 >nul
cd /d "%~dp0"
title Yacht Race Game Server (SWLC)
echo ================================================
echo   서울수상레포츠센터 요트 레이스 게임 서버
echo   대시보드: http://localhost:3000/dashboard
echo   리모콘  : http://localhost:3000/remote
echo ================================================
if not exist "node_modules" (
  echo [안내] node_modules가 없어 npm install을 실행합니다...
  call npm install
)
start "" "http://localhost:3000/dashboard"
if exist "bin\node.exe" (
  "bin\node.exe" server.js
) else (
  node server.js
)
pause
