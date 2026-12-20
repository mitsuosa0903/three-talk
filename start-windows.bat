@echo off
setlocal
chcp 65001 >nul 2>&1
cd /d "%~dp0"

set "PATH=%ProgramFiles%\nodejs;%ProgramFiles(x86)%\nodejs;%LocalAppData%\Volta\bin;%PATH%"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js was not found.
  echo Please install Node.js ^(LTS^) from https://nodejs.org/ and try again.
  echo.
  pause
  exit /b 1
)

node scripts\start.mjs %*
set "EXIT_CODE=%errorlevel%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo Stopped with error code %EXIT_CODE%.
  pause
)

endlocal
exit /b %EXIT_CODE%
