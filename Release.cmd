@echo off
rem Double-click to ship the latest commit: raises the version, builds and signs it, and publishes it on GitHub Releases.
rem Then in JunkoManga (yours and your friends'): Settings > Updates > Check for updates > Update and restart.
cd /d "%~dp0"
call npm run release
echo.
if errorlevel 1 (echo Release FAILED - see the messages above.) else (echo Done. Published on GitHub - JunkoManga will find it with Check for updates.)
pause
