@echo off
title Migrasi Perubahan ITSM Helpdesk ke Docker VM
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0migrate-changes.ps1"
pause
