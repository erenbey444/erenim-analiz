param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$startupFolder = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupFolder 'ERENIM Futbol V2.lnk'
if ($Remove) {
  if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath }
  Write-Host 'Yalniz Futbol V2 otomatik baslatma kisayolu kaldirildi.'
  exit
}
$nodePath = (Get-Command node -ErrorAction Stop).Source
$launchFile = Join-Path $projectRoot 'scripts/futbol-v2/launch-local.mjs'
if (-not (Test-Path -LiteralPath $launchFile)) { throw 'V2 baslatici bulunamadi.' }
$localFolder = Join-Path $projectRoot '.local/futbol-v2'
[IO.Directory]::CreateDirectory($localFolder) | Out-Null
$hiddenFile = Join-Path $localFolder 'start-hidden.vbs'
$command = '"' + $nodePath + '" "' + $launchFile + '"'
$vbs = 'Set shell = CreateObject("WScript.Shell")' + "`r`n" + 'shell.Run "' + $command.Replace('"','""') + '", 0, False'
[IO.File]::WriteAllText($hiddenFile,$vbs,[Text.Encoding]::Unicode)
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32/wscript.exe'
$shortcut.Arguments = '"' + $hiddenFile + '"'
$shortcut.WorkingDirectory = $projectRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Yerel ERENIM futbol V2; Windows oturumu acildiginda baslar.'
$shortcut.Save()
Write-Host 'Futbol V2, Windows kullanici oturumu acildiginda otomatik baslayacak.'
