@echo off
setlocal enabledelayedexpansion
title FoodCraft — Local Windows Server (No Docker)

REM ============================================================================
REM FoodCraft — Local Windows (AMD / x86_64) Launcher — NO DOCKER REQUIRED
REM ============================================================================
REM Double-click this file (or run from Command Prompt / PowerShell) inside the
REM folder where FoodCraft lives. By default it stores SQLite data in .\data
REM right beside this script (or respects FOODCRAFT_DATA_DIR in .env, e.g. D:\foodcraft).
REM ============================================================================

cd /d "%~dp0"

echo.
echo ============================================================================
echo   FoodCraft Local Server (Windows x86_64 — Direct Node.js, No Docker)
echo ============================================================================
echo   App Directory : %CD%
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found on your PATH.
  echo         Install Node.js 20 or 22 LTS (x64) from https://nodejs.org/
  echo         then double-click start-windows.bat again.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODE_VER=%%v
echo   Node.js       : %NODE_VER%

if not exist ".env" (
  if exist ".env.example" (
    echo.
    echo [INFO] Creating initial .env configured for local directory storage (.\data)...
    (
      echo # FoodCraft Local Windows Configuration (No Docker)
      echo PORT=3000
      echo APP_URL=http://localhost:3000
      echo # Change to D:\foodcraft if you want the database stored on D:\foodcraft instead of .\data
      echo FOODCRAFT_DATA_DIR=.\data
      echo DB_ENGINE=sqlite
    ) > .env
  )
)

if not exist "node_modules" (
  echo.
  echo [STEP 1/3] Installing npm dependencies (first run only)...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed. Check your internet connection or Visual C++ Build Tools.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo.
  echo [STEP 2/3] Building FoodCraft web interface (first run only)...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Production build failed.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
set NODE_ENV=production

echo.
echo [STEP 3/3] Starting FoodCraft in production mode...
echo   Local URL     : http://localhost:%PORT%
echo   Stop Server   : Press Ctrl+C in this window
echo ============================================================================
echo.

start "" /b cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:%PORT%"
call npx tsx server.ts
pause
