@echo off
setlocal enableextensions
chcp 65001 >nul
title BTC volatility forecast - daily
cd /d "%~dp0"

echo ==========================================================
echo   BTC 24h volatility forecast - daily run
echo   %DATE% %TIME%
echo   folder: %CD%
echo ==========================================================
echo.

set "NODE="
if defined VOLFC_NODE if exist "%VOLFC_NODE%" set "NODE=%VOLFC_NODE%"
if not defined NODE for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%LocalAppData%\Programs\nodejs\node.exe" set "NODE=%LocalAppData%\Programs\nodejs\node.exe"

if not defined NODE goto nonode

echo [env] node: %NODE%
"%NODE%" -v
echo.

echo [1/5] publish forecast
"%NODE%" src\predict.mjs
if errorlevel 1 goto fail
echo.

echo [2/5] settle closed windows
"%NODE%" src\settle.mjs
if errorlevel 1 goto fail
echo.

echo [3/5] verify hash chain
"%NODE%" verify-ledger.mjs
if errorlevel 1 goto fail
echo.

echo [4/5] build dashboard
"%NODE%" src\report.mjs
if errorlevel 1 goto fail
echo.

echo [5/5] push to GitHub
where git >nul 2>nul
if errorlevel 1 (
  echo [skip] git not found in PATH - files stay local
) else (
  git add -A
  git commit -m "daily update"
  git push
)

set "DASH=%CD%\out\dashboard.html"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%CHROME%" (
  start "" "%CHROME%" "%DASH%"
) else (
  start "" "%DASH%"
)

echo.
echo ==========================================================
echo   DONE. Dashboard opened in your browser.
echo   If it did not open, double-click out\dashboard.html
echo ==========================================================
echo.
pause
exit /b 0

:nonode
echo [ERROR] node.exe not found on this computer.
echo.
echo   Install Node.js 20 or newer from https://nodejs.org
echo   or point VOLFC_NODE at node.exe:
echo     setx VOLFC_NODE "C:\Program Files\nodejs\node.exe"
echo.
pause
exit /b 1

:fail
echo.
echo [ERROR] a step failed. Read the message above.
echo.
pause
exit /b 1
