@echo off
title Deploy ITSM Helpdesk ke Docker VM Ubuntu
echo ====================================================================
echo    DEPLOY PEMBARUAN ITSM HELPDESK KE DOCKER VM UBUNTU
echo ====================================================================
echo.
echo DB berjalan di host Ubuntu (127.0.0.1), aplikasi di port 3002.
echo Nginx meneruskan https://IP:3001 ke port 3002.
echo .env, docker-compose.yml, nginx, dan config Ubuntu lain tidak diubah.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-to-server.ps1"
pause
