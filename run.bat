@echo off
cd /d "%~dp0"
if exist "SpellCardStudio.exe" (
    start "" "SpellCardStudio.exe" %*
    exit /b 0
)
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" main.py %*
) else (
    python main.py %*
)
