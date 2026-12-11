@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

title NEEQ Financial Research Workbench (Local Python Engine)

echo ========================================================================
echo   NEEQ Financial Research Workbench - Local FastAPI + AI Engine Launcher
echo ========================================================================
echo   Working directory: %CD%
echo.

:: Detect Python 3 (prefer Windows py launcher, fall back to python)
set "PY_CMD="
where py >nul 2>nul
if %errorlevel%==0 (
    py -3 --version >nul 2>nul
    if %errorlevel%==0 set "PY_CMD=py -3"
)
if "%PY_CMD%"=="" (
    where python >nul 2>nul
    if %errorlevel%==0 (
        python --version >nul 2>nul
        if %errorlevel%==0 set "PY_CMD=python"
    )
)

if "%PY_CMD%"=="" (
    echo [ERROR] Python 3 not found in PATH. Please install Python 3.10+ from https://www.python.org/
    pause
    exit /b 1
)

echo [1/3] Checking Python API dependencies (%PY_CMD%)...
%PY_CMD% -c "import fastapi, uvicorn, openpyxl, pdfplumber, fitz, duckdb, sklearn" >nul 2>nul
if not %errorlevel%==0 (
    echo       Installing missing API dependencies from requirements-api.txt...
    %PY_CMD% -m pip install -r requirements-api.txt
    if not %errorlevel%==0 (
        echo [ERROR] Failed to install dependencies.
        pause
        exit /b 1
    )
)

echo [2/3] Starting local FastAPI + Interactive Workbench on http://127.0.0.1:8000 ...
echo       Browser will open automatically once ready.
echo       Close this window (or press Ctrl+C) anytime to stop the server cleanly.
echo.

:: Background helper: wait for /api/health then open default browser
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 40; $i++) { Start-Sleep -Milliseconds 500; try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process 'http://127.0.0.1:8000/'; break } } catch {} }"

echo [3/3] Server logs:
%PY_CMD% -m uvicorn api_server:app --host 127.0.0.1 --port 8000

echo.
echo Server stopped.
pause
