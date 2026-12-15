@echo off
cd /d "%~dp0"
if exist "bin\node.exe" (
  start "" "http://localhost:3000/dashboard"
  "bin\node.exe" server.js
) else (
  start "" "http://localhost:3000/dashboard"
  node server.js
)
pause
