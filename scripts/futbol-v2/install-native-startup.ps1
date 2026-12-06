param([switch]$TestRun)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$nodePath = (Get-Command node -ErrorAction Stop).Source
$launchFile = Join-Path $projectRoot 'scripts/futbol-v2/launch-local.mjs'
$taskName = 'ERENIM-Futbol-V2'
$userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$action = New-ScheduledTaskAction -Execute $nodePath -Argument ('"' + $launchFile + '"') -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userSid
$principal = New-ScheduledTaskPrincipal -UserId $userSid -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'ERENIM futbol V2 localhost; mevcut kullanici, sifresiz ve yonetici yetkisi olmadan.'
try {
  Register-ScheduledTask -TaskName $taskName -InputObject $task -Force | Out-Null
  $tested = $false
  if ($TestRun) {
    $startedAt = Get-Date
    Start-ScheduledTask -TaskName $taskName
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      Start-Sleep -Milliseconds 500
      $testInfo = Get-ScheduledTaskInfo -TaskName $taskName
      if ($testInfo.LastRunTime -ge $startedAt.AddSeconds(-2) -and $testInfo.LastTaskResult -eq 0) { $tested = $true; break }
    }
    if (-not $tested) { throw 'Baslangic gorevi testi tamamlanamadi.' }
  }
  $shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'ERENIM Futbol V2.lnk'
  if (Test-Path -LiteralPath $shortcutPath) {
    $old = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
    if ($old.Arguments -like ('*' + (Join-Path $projectRoot '.local/futbol-v2/start-hidden.vbs') + '*')) { Remove-Item -LiteralPath $shortcutPath }
  }
  $status = @{ installed=$true; method='scheduled-task'; name=$taskName; user=$userSid; elevated=$false; passwordStored=$false; tested=$tested; checkedAt=[DateTime]::UtcNow.ToString('o') }
  $status | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $projectRoot '.local/futbol-v2/autostart.json') -Encoding UTF8
  Write-Output 'Yerel kullanici icin dogrudan Node baslangic gorevi kaydedildi. Guvenlik politikasi degistirilmedi.'
} catch {
  @{ installed=$false; method='scheduled-task'; reason='Windows gorev kaydina izin vermedi; mevcut baslatici korundu.' } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $projectRoot '.local/futbol-v2/autostart.json') -Encoding UTF8
  Write-Error 'Windows gorev kaydi/testi basarisiz. Yetki veya guvenlik politikasi degistirilmedi.'
  exit 1
}
