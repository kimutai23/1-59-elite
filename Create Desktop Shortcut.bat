@echo off
rem Puts a "1-159 Elite" shortcut (with the team icon) on your desktop and in
rem the Start menu. Run it once; after that, just double-click the shortcut.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Get-Location).Path;" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$places = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) ''));" ^
  "foreach ($dir in $places) {" ^
  "  $lnk = $ws.CreateShortcut((Join-Path $dir '1-159 Elite.lnk'));" ^
  "  $lnk.TargetPath = (Join-Path $root 'Start 1-159 Elite.bat');" ^
  "  $lnk.WorkingDirectory = $root;" ^
  "  $lnk.IconLocation = (Join-Path $root 'launcher\elite159.ico') + ',0';" ^
  "  $lnk.Description = '1:159 Elite - coach dashboard and Analysis Studio';" ^
  "  $lnk.Save();" ^
  "  Write-Host ('  Created: ' + $lnk.FullName)" ^
  "}"
if errorlevel 1 (
  echo   Could not create the shortcuts.
) else (
  echo.
  echo   Done. Double-click "1-159 Elite" on your desktop to start the app.
)
echo.
pause
