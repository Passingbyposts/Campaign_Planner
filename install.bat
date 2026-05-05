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

REM Check Bun is installed; if not, fetch and install it from bun.sh. Goto-
REM based flow because batch evaluates %VAR% inside parens at parse time, so
REM setting BUN inside an `if (...)` block and reading it on the next line
REM doesn't work without delayed expansion. Linear gotos sidestep that.
where bun >nul 2>&1
if errorlevel 1 goto :install_bun
set "BUN=bun"
goto :have_bun

:install_bun
echo Bun is not installed. Installing from https://bun.sh ...
echo (one-time download, ~30MB; the planner needs it to run)
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex"
if errorlevel 1 (
  echo.
  echo [error] Bun install failed. See output above.
  echo You can try installing manually: https://bun.sh
  pause
  exit /b 1
)
REM Bun's installer writes to %USERPROFILE%\.bun\bin and updates the user PATH,
REM but the running cmd inherits the parent's PATH and won't see the change
REM until a new shell starts. Reference the absolute path so this same script
REM can finish the bun install step without making the user reopen anything.
set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if not exist "%BUN%" (
  echo.
  echo [error] Bun install seemed to succeed but bun.exe was not found at:
  echo   %BUN%
  echo Try opening a new terminal and running install.bat again.
  pause
  exit /b 1
)
echo.
echo Bun installed to %BUN%
echo.

:have_bun
for /f "tokens=*" %%V in ('"%BUN%" --version 2^>nul') do set BUN_VER=%%V
echo Bun version: %BUN_VER%
echo.
echo Installing dependencies. This downloads ~100MB of packages
echo into node_modules\ - first run takes 10-30 seconds.
echo.

"%BUN%" install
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
REM Paths are built here in cmd, not via PowerShell's Join-Path. cmd treats
REM `(Join-Path ...)` as literal tokens, so PowerShell -File saw stray
REM positional args ("A positional parameter cannot be found...").
set "SHORTCUT=%CD%\Campaign Planner.lnk"
set "TARGET=%CD%\run.bat"
set "ICON=%CD%\icon.ico"
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\make-shortcut.ps1" -ShortcutPath "%SHORTCUT%" -TargetPath "%TARGET%" -WorkingDirectory "%CD%" -IconPath "%ICON%" -AppId "CampaignPlanner.App"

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
