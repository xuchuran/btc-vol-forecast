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

set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if defined CHROME echo [env] chrome: %CHROME%
echo.

echo [1/7] publish forecast
"%NODE%" src\predict.mjs
if errorlevel 1 goto fail
echo.

echo [2/7] settle closed windows
"%NODE%" src\settle.mjs
if errorlevel 1 goto fail
echo.

echo [3/7] verify hash chain
"%NODE%" verify-ledger.mjs
if errorlevel 1 goto fail
echo.

echo [4/7] build dashboard
"%NODE%" src\report.mjs
if errorlevel 1 goto fail
echo.

echo [5/7] build tweet text
"%NODE%" src\tweet.mjs
if errorlevel 1 goto fail
echo.

echo [6/7] render share card (1600x900)
set "CARDURL=file:///%~dp0out/card.html"
set "CARDURL=%CARDURL:\=/%"
if defined CHROME (
  "%CHROME%" --headless --disable-gpu --no-sandbox --hide-scrollbars --force-device-scale-factor=2 --user-data-dir="%TEMP%\volfc-shot" --window-size=1600,900 --screenshot="%~dp0out\card.png" "%CARDURL%" >nul 2>&1
  ping -n 3 127.0.0.1 >nul
)
if exist "out\card.png" (
  echo [ok] out\card.png is ready
) else (
  echo [skip] card.png not created; Chrome headless is unavailable.
  echo        Open out\card.html in Chrome and screenshot it by hand.
)
echo.

echo [7/7] push to GitHub
where git >nul 2>nul
if errorlevel 1 (
  echo [skip] git not found in PATH - files stay local
) else (
  git add -A
  git commit -m "daily update"
  git push
)

if defined CHROME (
  start "" "%CHROME%" "%CD%\out\dashboard.html"
) else (
  start "" "%CD%\out\dashboard.html"
)

if exist "out\tweet.txt" (
  powershell -NoProfile -Command "Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 '%CD%\out\tweet.txt')" >nul 2>&1
  if not errorlevel 1 echo [ok] tweet text is already in your clipboard
)
if exist "out\card.png" copy /y "out\card.png" "%USERPROFILE%\Desktop\BTC-card.png" >nul 2>&1
if exist "%USERPROFILE%\Desktop\BTC-card.png" (
  echo [ok] card copied to Desktop as BTC-card.png
  start "" explorer /select,"%USERPROFILE%\Desktop\BTC-card.png"
)

echo.
echo.
echo ============== COPY THIS INTO X (already on clipboard) ==============
echo.
if exist "out\tweet.txt" type "out\tweet.txt"
echo.
echo ====================================================================
echo.
echo   image : BTC-card.png on your Desktop (already selected in the window)
echo   paste : Ctrl+V the text, then click the image icon and pick BTC-card.png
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
