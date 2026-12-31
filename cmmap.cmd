@echo off
rem CMMap 命令入口：找到 Node.js 24+ 再转给 npm，Node 不在 PATH 里也能用。
rem 用法：cmmap            打开导航 App（先构建）
rem       cmmap editor     打开地图编辑器
rem       cmmap ^<npm 脚本^>  例如 cmmap test、cmmap pack:c109
setlocal enabledelayedexpansion
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_DIR="
if defined CMMAP_NODE for %%I in ("%CMMAP_NODE%") do set "NODE_DIR=%%~dpI"
if not defined NODE_DIR for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_DIR call :try "%%I"
if not defined NODE_DIR for /d %%D in ("%USERPROFILE%\.conda\envs\*") do if not defined NODE_DIR if exist "%%D\node.exe" call :try "%%D\node.exe"
if not defined NODE_DIR (
  echo 找不到 Node.js 24 或更新版本。请从 https://nodejs.org 安装，或用环境变量 CMMAP_NODE 指定 node.exe 的路径。
  exit /b 1
)
set "PATH=%NODE_DIR%;%PATH%"
if not exist node_modules call npm ci || exit /b 1
if "%~1"=="" (call npm run build -w @cmmap/navi && call npm run preview -- --open & exit /b)
if /i "%~1"=="editor" (call npm run build -w @cmmap/editor && call npm run preview:editor -- --open & exit /b)
if /i "%~1"=="install" (call npm ci & exit /b)
call npm run %*
exit /b %errorlevel%

:try
for /f "tokens=1 delims=v." %%V in ('"%~1" -v 2^>nul') do if %%V GEQ 24 set "NODE_DIR=%~dp1"
exit /b 0
