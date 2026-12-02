@echo off
REM Double-click this file: renders today's three BTC cards, stitches the tall
REM version for X, copies everything to the Desktop, then opens the gallery.
REM Offline on purpose - it only re-renders from the ledger already in this folder.
setlocal
cd /d "%~dp0"

set "NODE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"

set "DESK=%USERPROFILE%\Desktop"
if exist "%USERPROFILE%\OneDrive\Desktop" set "DESK=%USERPROFILE%\OneDrive\Desktop"

echo.
echo   BTC volatility forecast - build today's three cards
echo   --------------------------------------------------
echo.

echo [1/4] build card HTML + gallery
"%NODE%" src\card.mjs
if errorlevel 1 goto fail

if not exist "%CHROME%" (
  echo   Chrome not found - cannot render PNGs.
  goto fail
)

echo [2/4] render 3 vertical cards 1080x1920
set "BASE=file:///%CD:\=/%/out"
REM a throwaway profile keeps the render working even while Chrome is already
REM open with the normal profile (otherwise the call just hangs)
for %%N in (1 2 3) do "%CHROME%" --headless=new --disable-gpu --no-first-run --no-default-browser-check --user-data-dir="%TEMP%\btc-card-render" --hide-scrollbars --force-device-scale-factor=1 --window-size=1080,1920 --screenshot="%CD%\out\card-%%N.png" "%BASE%/card-%%N.html" >nul 2>&1
if not exist "%CD%\out\card-3.png" goto fail
echo   card-1.png card-2.png card-3.png

echo [3/4] stitch the tall X version
powershell -NoProfile -ExecutionPolicy Bypass -File "src\stack.ps1" "%CD%"
if errorlevel 1 goto fail

echo [3b/4] build the file gallery page (viewer only)
"%NODE%" src\gallery.mjs
if errorlevel 1 goto fail

REM The gallery is served over loopback: /dl/<file> answers with
REM Content-Disposition: attachment, so "Download" is a real download with no
REM script involved. The service is detached (no window to keep open) and also
REM starts at logon, so the buttons keep working hours later.
echo [4/4] copy to Desktop and open the gallery
for /f %%d in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set "DAY=%%d"
set "DEST=%DESK%\btc-vol-forecast\%DAY%"
if not exist "%DEST%" mkdir "%DEST%" >nul 2>&1
copy /y "%CD%\out\card-1.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-2.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-3.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-stack.png" "%DEST%\" && copy /y "%CD%\out\card-x-1.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\gallery.html" "%DEST%\" >nul 2>&1
if exist "%DEST%\card-stack.png" echo   saved to Desktop\btc-vol-forecast\%DAY%
if not exist "%DEST%\card-stack.png" echo   desktop copy failed - images are still in out\

"%NODE%" src\open-gallery.mjs
if errorlevel 1 goto fail
echo.
echo   Done - the gallery opened in your browser. Click Download to save.
echo   Saved copies: Desktop\btc-vol-forecast\%DAY%
echo.
ping -n 3 127.0.0.1 >nul
exit /b 0

:fail
echo.
echo   FAILED - see the message above.
echo.
pause
exit /b 1