@echo off
chcp 65001 >nul
title Xmas Tree
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Chua cai Node.js. Hay tai va cai ban LTS tai: https://nodejs.org
  echo   Cai xong, nhap dup lai file start.bat nay.
  echo.
  start "" "https://nodejs.org"
  pause
  exit /b 1
)
node server.js
pause
