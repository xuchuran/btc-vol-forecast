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
for %%N in (1 2 3) do "%CHROME%" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=1080,1920 --screenshot="%CD%\out\card-%%N.png" "%BASE%/card-%%N.html" >nul 2>&1
if not exist "%CD%\out\card-3.png" goto fail
echo   card-1.png card-2.png card-3.png

echo [3/4] stitch the tall X version
powershell -NoProfile -ExecutionPolicy Bypass -File "src\stack.ps1" "%CD%"
if errorlevel 1 goto fail

echo [3b/4] build the gallery with embedded images (download buttons work)
"%NODE%" src\gallery.mjs
if errorlevel 1 goto fail

echo [4/4] copy to Desktop and open the gallery
for /f %%d in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set "DAY=%%d"
set "DEST=%DESK%\btc-vol-forecast\%DAY%"
if not exist "%DEST%" mkdir "%DEST%" >nul 2>&1
copy /y "%CD%\out\card-1.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-2.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-3.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\card-stack.png" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\gallery.html" "%DEST%\" >nul 2>&1
copy /y "%CD%\out\gallery-data.js" "%DEST%\" >nul 2>&1
if exist "%DEST%\card-stack.png" echo   saved to Desktop\btc-vol-forecast\%DAY%
if not exist "%DEST%\card-stack.png" echo   desktop copy failed - images are still in out\

start "" "%DEST%\gallery.html"

echo.
echo   Done: 3 cards + 1 tall image, opened in the browser.
echo.
ping -n 4 127.0.0.1 >nul
exit /b 0

:fail
echo.
echo   FAILED - see the message above.
echo.
pause
exit /b 1