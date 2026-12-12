@echo off
rem Double-click to ship the latest commit: raises the version, builds, and signs an update into dist\.
rem Then in JunkoManga: Settings > Updates > Check for updates > Update and restart.
cd /d "%~dp0"
call npm run release
echo.
if errorlevel 1 (echo Release FAILED - see the messages above.) else (echo Done. Open JunkoManga and click Check for updates.)
pause
