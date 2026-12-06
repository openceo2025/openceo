@echo off
rem Starts the normal company with all adopted integration features enabled.
chcp 65001 > nul
cd /d "%~dp0"
powershell -NoProfile -File "%~dp0scripts\start-company.ps1" -WithChild
pause
