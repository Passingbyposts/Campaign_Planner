@echo off
REM Campaign Planner - main launcher (Windows).
REM Boots the Bun API + Vite dev server, opens the browser when ready,
REM and streams logs to this terminal. Close this window to stop.
REM
REM Pin this to your taskbar: right-click -> Create shortcut -> right-click
REM the shortcut -> Pin to taskbar. Set the shortcut's icon to icon.ico
REM (right-click -> Properties -> Change Icon) for a tidy look.

setlocal
title Campaign Planner
cd /d "%~dp0"

REM Tag this console window with icon.ico + an AppUserModelID so the taskbar
REM entry (a) shows the compass icon, and (b) groups under the same identity
REM as the pinned shortcut. Without this, the running window inherits cmd's
REM default icon and right-click -> Pin to taskbar pins cmd, not us.
if exist "icon.ico" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\set-console-icon.ps1" -IconPath "%CD%\icon.ico" >nul 2>&1
)

REM First-run check: did the user run install.bat?
if not exist "node_modules" (
  echo.
  echo === Campaign Planner =====================================
  echo node_modules\ not found. Run install.bat first.
  echo.
  pause
  exit /b 1
)

REM Bun resolution: prefer the version on PATH, fall back to the default
REM install location (%USERPROFILE%\.bun\bin\bun.exe). Without the fallback,
REM running run.bat in the same cmd session that just ran install.bat fails —
REM the bun installer updates the user PATH, but the parent shell's copy is
REM stale until a new terminal starts.
where bun >nul 2>&1
if errorlevel 1 goto :try_default_bun
set "BUN=bun"
goto :have_bun

:try_default_bun
set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if exist "%BUN%" goto :have_bun
echo.
echo [error] Bun was not found on PATH or at %USERPROFILE%\.bun\bin\bun.exe
echo Run install.bat first to fetch it.
pause
exit /b 1

:have_bun

echo.
echo === Campaign Planner =====================================
echo Working dir: %CD%
echo.
echo Bun API:  http://localhost:5174
echo Web UI:   http://localhost:5173
echo.
echo Browser will open when the server is up.
echo Close this window to stop the planner.
echo If something is stuck, run kill.bat.
echo ==========================================================
echo.

REM Free the ports if a previous launch crashed without cleanup. Errors
REM silenced - first run will have nothing to kill.
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5173 " ^| findstr LISTENING') do taskkill /F /PID %%P >nul 2>&1
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5174 " ^| findstr LISTENING') do taskkill /F /PID %%P >nul 2>&1

REM Open the browser after a short delay so Vite has time to bind.
REM Using `ping` instead of `timeout` because Git Bash / MSYS may shadow
REM `timeout` with a GNU version that doesn't understand /t.
start "" /b cmd /c "ping -n 5 127.0.0.1 >nul 2>&1 && start http://localhost:5173"

REM Foreground: run the dev server. Ctrl+C or window close stops it.
"%BUN%" run dev

endlocal
