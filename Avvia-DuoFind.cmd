@echo off
rem Avvia DuoFind nel browser (server locale, solo su questo computer).
title DuoFind
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\serve.ps1" %*
if errorlevel 1 pause
