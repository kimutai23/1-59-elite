@echo off
rem ======================================================================
rem  1:159 Elite - double-click to start.
rem  Checks Python and its packages, builds the web app the first time,
rem  starts the server and opens the browser. Close this window to stop.
rem ======================================================================
setlocal
title 1:159 Elite
cd /d "%~dp0"

echo.
echo   1:159 Elite - AI training assistant for coaches
echo   ------------------------------------------------
echo.

rem ---- pick a Python the pose library supports (MediaPipe: 3.10 to 3.12).
rem      Order: project .venv, then the py launcher's 3.12 / 3.11 / 3.10,
rem      then plain "python" if it is one of those versions.
set "PY="
set "CHECK=import sys; sys.exit(0 if (3,10) <= sys.version_info[:2] <= (3,12) else 1)"
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" -c "%CHECK%" >nul 2>&1 && set "PY=.venv\Scripts\python.exe"
)
for %%V in (3.12 3.11 3.10) do (
  if not defined PY (
    py -%%V -c "%CHECK%" >nul 2>&1 && set "PY=py -%%V"
  )
)
if not defined PY (
  python -c "%CHECK%" >nul 2>&1 && set "PY=python"
)
if not defined PY (
  echo   No supported Python found. 1:159 Elite needs Python 3.10, 3.11 or 3.12
  echo   ^(the pose library does not support newer versions yet^).
  echo   Install Python 3.12 from https://www.python.org/downloads/
  echo   and tick "Add python.exe to PATH" during setup, then try again.
  goto :fail
)
echo   Using Python: %PY%

rem ---- first run: install the Python packages if any are missing
%PY% -c "import fastapi, uvicorn, multipart, cv2, mediapipe, numpy" >nul 2>&1
if errorlevel 1 (
  echo   Installing Python packages - first run only, this takes a few minutes...
  %PY% -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo   Package install failed. 1:159 Elite needs Python 3.10 to 3.12.
    goto :fail
  )
)

rem ---- the web app is built by run.py when needed; that step needs Node.js
if not exist "studio\dist\index.html" (
  where npm >nul 2>&1
  if errorlevel 1 (
    echo   The web app is not built yet and Node.js was not found.
    echo   Install Node.js 18 or newer from https://nodejs.org/ and try again.
    goto :fail
  )
)

echo   Starting... the browser opens by itself when it is ready.
echo   Keep this window open while you use the app. Close it to stop.
echo.
%PY% run.py --open %*
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
pause
exit /b 1
