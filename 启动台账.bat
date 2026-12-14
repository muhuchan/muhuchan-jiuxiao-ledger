@echo off
set ELECTRON_RUN_AS_NODE=
if not exist "%~dp0app\node_modules\electron\dist\electron.exe" (
  echo [!] Missing runtime. Run once:
  echo     cd /d "%~dp0app"
  echo     npm install
  echo.
  pause
  exit /b 1
)
start "" "%~dp0app\node_modules\electron\dist\electron.exe" "%~dp0app"
