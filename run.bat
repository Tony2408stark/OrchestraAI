@echo off
cd /d "%~dp0"
if not exist "node_modules\electron" (
  call "%~dp0install-and-run.bat"
  exit /b %errorlevel%
)
call npm start
