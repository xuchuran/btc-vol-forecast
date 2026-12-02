@echo off
setlocal
cd /d "%~dp0"

rem 每日流程：发布预测 -> 结算已结束的窗口。
rem 需要 Node.js 20 或以上。若 node 不在 PATH 里，设置环境变量 VOLFC_NODE 指向 node.exe。

where node >nul 2>nul
if %errorlevel%==0 (
  set "NODE=node"
) else (
  set "NODE=%VOLFC_NODE%"
)

if "%NODE%"=="" (
  echo [ERROR] 找不到 node。请安装 Node.js 20+，或设置 VOLFC_NODE 指向 node.exe
  exit /b 1
)

echo === forecast ===
"%NODE%" src\predict.mjs
if errorlevel 1 (
  echo [ERROR] predict failed
  exit /b 1
)

echo.
echo === settle ===
"%NODE%" src\settle.mjs
if errorlevel 1 (
  echo [ERROR] settle failed
  exit /b 1
)

echo.
echo === verify ===
"%NODE%" verify-ledger.mjs

echo.
echo 完成。接下来手动提交：
echo   git add -A
echo   git commit -m "daily update"
echo   git push
