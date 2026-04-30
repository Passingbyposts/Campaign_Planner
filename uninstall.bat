@echo off
REM Campaign Planner -- uninstaller (Windows).
REM Removes everything install.bat created (node_modules, bun.lock, dist).
REM Asks separately before touching your campaign data so a misclick can't
REM erase work. To fully remove the planner, delete this folder afterwards.

setlocal enabledelayedexpansion
title Campaign Planner -- Uninstall
cd /d "%~dp0"

echo.
echo === Campaign Planner -- Uninstall ========================
echo Working dir: %CD%
echo.
echo This removes the install artefacts:
echo   - node_modules\        (downloaded packages)
echo   - bun.lock             (install lockfile)
echo   - dist\                (build output, if present)
echo.
echo It does NOT remove your campaign data by default.
echo.

REM Stop the planner if it's running so we don't try to delete files
REM that are open. Errors silenced - nothing to kill is fine.
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5173 " ^| findstr LISTENING') do taskkill /F /PID %%P >nul 2>&1
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5174 " ^| findstr LISTENING') do taskkill /F /PID %%P >nul 2>&1

set /p CONFIRM="Proceed with the basic uninstall? [y/N] "
if /i not "!CONFIRM!"=="y" (
  echo Aborted.
  pause
  exit /b 0
)

echo.
if exist "node_modules" (
  echo Removing node_modules\ ...
  rmdir /S /Q "node_modules"
)
if exist "bun.lock" (
  echo Removing bun.lock ...
  del /F /Q "bun.lock"
)
if exist "dist" (
  echo Removing dist\ ...
  rmdir /S /Q "dist"
)
if exist "Campaign Planner.lnk" (
  echo Removing Campaign Planner.lnk ...
  del /F /Q "Campaign Planner.lnk"
)
echo Done.
echo.
echo NOTE: a taskbar pin you created from the shortcut is NOT
echo removed automatically - right-click the pinned icon and
echo choose "Unpin from taskbar".
echo.

echo ==========================================================
echo Optional: also wipe your campaign data.
echo This deletes:
echo   - data\              (entities + terrain.geojson)
echo   - assets\maps\*      (uploaded map backdrops)
echo   - assets\locations\  (pin images)
echo   - assets\features\   (feature images)
echo It does NOT touch config\*.yaml.
echo This CANNOT be undone. Export your campaign first if unsure.
echo ==========================================================
echo.

set /p WIPE="Also wipe campaign data? [y/N] "
if /i not "!WIPE!"=="y" (
  echo Skipped data wipe. Your campaign data is intact.
  goto :final
)

echo.
echo Wiping data and uploaded assets ...
if exist "data" (
  for /f "delims=" %%F in ('dir /b /a-d "data" 2^>nul') do (
    if /i not "%%F"==".gitkeep" del /F /Q "data\%%F"
  )
  for /d %%D in ("data\*") do rmdir /S /Q "%%D"
)
if exist "assets\maps" (
  for /f "delims=" %%F in ('dir /b /a-d "assets\maps" 2^>nul') do (
    if /i not "%%F"==".gitkeep" del /F /Q "assets\maps\%%F"
  )
)
if exist "assets\locations" (
  for /f "delims=" %%F in ('dir /b /a-d "assets\locations" 2^>nul') do (
    if /i not "%%F"==".gitkeep" del /F /Q "assets\locations\%%F"
  )
  for /d %%D in ("assets\locations\*") do rmdir /S /Q "%%D"
)
if exist "assets\features" (
  for /f "delims=" %%F in ('dir /b /a-d "assets\features" 2^>nul') do (
    if /i not "%%F"==".gitkeep" del /F /Q "assets\features\%%F"
  )
  for /d %%D in ("assets\features\*") do rmdir /S /Q "%%D"
)
echo Campaign data wiped.

:final
echo.
echo ==========================================================
echo Uninstall complete.
echo.
echo To completely remove the planner: delete this folder.
echo If you pinned run.bat to your taskbar, right-click the
echo pinned icon and choose "Unpin from taskbar".
echo ==========================================================
echo.
pause
endlocal
