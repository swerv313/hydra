@echo off
setlocal
cd /d "%~dp0"
node scripts\dev-butler.cjs
if errorlevel 1 pause
