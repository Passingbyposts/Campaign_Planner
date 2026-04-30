@echo off
REM Campaign Planner - first-time setup (Windows).
REM Verifies Bun is on PATH, then runs `bun install` in this folder.
REM Run this once after cloning. After it finishes, use run.bat.

setlocal
title Campaign Planner - Install
cd /d "%~dp0"

echo.
echo === Campaign Planner Install =============================
echo Working dir: %CD%
echo.

REM Check Bun is installed.
where bun >nul 2>&1
if errorlevel 1 (
  echo [error] Bun is not installed or not on PATH.
  echo.
  echo Install it from https://bun.sh:
  echo.
  echo   powershell -c "irm bun.sh/install.ps1 ^| iex"
  echo.
  echo Then close and reopen this terminal and re-run install.bat.
  echo.
  pause
  exit /b 1
)

for /f "tokens=*" %%V in ('bun --version 2^>nul') do set BUN_VER=%%V
echo Bun version: %BUN_VER%
echo.
echo Installing dependencies. This downloads ~100MB of packages
echo into node_modules\ - first run takes 10-30 seconds.
echo.

bun install
if errorlevel 1 (
  echo.
  echo [error] bun install failed. See output above.
  pause
  exit /b 1
)

echo.
echo Creating "Campaign Planner.lnk" shortcut...
REM Build a Windows shortcut that points at run.bat with icon.ico set.
REM This is what the user drags to their taskbar / Start menu / desktop -
REM cmd.exe's window icon can't be customised from inside a .bat, but a
REM shortcut's icon can, and Windows uses it for both the pinned tile and
REM the launching application.
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\make-shortcut.ps1" -ShortcutPath (Join-Path "%CD%" "Campaign Planner.lnk") -TargetPath (Join-Path "%CD%" "run.bat") -WorkingDirectory "%CD%" -IconPath (Join-Path "%CD%" "icon.ico") -AppId "CampaignPlanner.App"

echo.
echo === Install complete =====================================
echo.
echo Launch the planner with run.bat (or the new shortcut).
echo.
echo To pin it to your taskbar:
echo   1. Right-click "Campaign Planner.lnk" in this folder.
echo   2. Choose "Pin to taskbar" (or "Pin to Start").
echo.
echo The pinned icon will be the compass-rose icon and clicking
echo it boots the planner instantly.
echo.
echo Stop a stuck planner with kill.bat.
echo.
pause
endlocal
