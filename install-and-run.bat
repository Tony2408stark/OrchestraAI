@echo off
setlocal
title OrchestraAI v6.1.0 - Clean Installer and Launcher
cd /d "%~dp0"

echo ==================================================
echo   OrchestraAI v6.1.0 - Clean Install and Launcher
echo ==================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :no_node

where npm >nul 2>&1
if errorlevel 1 goto :no_npm

for /f "tokens=1,2 delims=." %%v in ('node -p "process.versions.node"') do (
  set "NODE_MAJOR=%%v"
  set "NODE_MINOR=%%w"
)
echo [OK] Detected Node.js %NODE_MAJOR%.%NODE_MINOR%+

if %NODE_MAJOR% LSS 22 goto :old_node
if %NODE_MAJOR% EQU 22 if %NODE_MINOR% LSS 12 goto :old_node

if /i "%~1"=="--clean" (
  if exist "node_modules" (
    echo [INFO] Cleaning existing node_modules...
    rmdir /s /q "node_modules"
  )
)

if exist "node_modules\electron" goto :launch

echo.
echo [INFO] Installing pinned dependencies - this only runs once...
call npm install --no-audit --no-fund
if errorlevel 1 goto :install_failed

echo [OK] Dependencies installed successfully.

:launch
echo.
echo [INFO] Starting OrchestraAI v6.1.0...
call npm start
if errorlevel 1 (
  echo.
  echo [ERROR] OrchestraAI exited with an error.
  pause
  exit /b 1
)
exit /b 0

:no_node
echo [ERROR] Node.js is not installed or not in PATH.
echo Please install Node.js 22.12+ LTS from: https://nodejs.org/
pause
exit /b 1

:no_npm
echo [ERROR] npm was not found in PATH.
echo Please reinstall Node.js 22.12+ LTS from: https://nodejs.org/
pause
exit /b 1

:old_node
echo [ERROR] Node.js 22.12 or higher is required by Electron 45.
echo Please update Node.js from: https://nodejs.org/
pause
exit /b 1

:install_failed
echo.
echo [ERROR] Dependency installation failed. Check your internet connection and try again.
pause
exit /b 1
