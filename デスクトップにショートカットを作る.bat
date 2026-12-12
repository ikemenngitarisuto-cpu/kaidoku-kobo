@echo off
chcp 932 >nul
if not exist "%~dp0launcher\launch.ps1" (
    echo ショートカットを作れません。launcher フォルダにある launch.ps1 が見つかりません。
    echo ファイルを移動した場合は、元の場所に戻してください。
    pause
    exit /b 1
)
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launcher\launch.ps1" -Shortcut
