@echo off
REM Campaign Planner - force-stop (Windows).
REM Kills any process listening on the planner's two ports (5173, 5174).
REM Use this if a launch hung, you closed the cmd window with the X button
REM and the children stayed alive, or run.bat says the ports are in use.

setlocal
title Campaign Planner - Kill

echo.
echo === Campaign Planner - Kill ==============================
echo Looking for listeners on port 5173 (Vite) and 5174 (Bun API)...
echo.

set FOUND=0

for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5173 " ^| findstr LISTENING') do (
  echo Killing PID %%P (port 5173)...
  taskkill /F /PID %%P >nul 2>&1
  set FOUND=1
)

for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":5174 " ^| findstr LISTENING') do (
  echo Killing PID %%P (port 5174)...
  taskkill /F /PID %%P >nul 2>&1
  set FOUND=1
)

if %FOUND%==0 (
  echo No planner processes found. Ports are already free.
) else (
  echo.
  echo Done. You can run run.bat again now.
)

echo.
pause
endlocal
