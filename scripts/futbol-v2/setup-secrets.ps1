param([ValidateSet('All','Api','Telegram','FootballData')][string]$Mode = 'All')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'secret-tools.ps1')
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$targetFile = Join-Path $projectRoot '.env.local'
function Save-PromptedSecret([string]$Kind, [string]$Key, [string]$Prompt) {
  while ($true) {
    $value = ConvertTo-NormalizedLocalSecret (Read-LocalSecret $Prompt)
    try {
      if (-not $value) { Write-Host 'Bos gecildi; onceki kayit korundu.'; return }
      if (-not (Test-LocalSecret $Kind $value)) {
        Write-Host 'Bicim gecersiz. Yalniz anahtari yapistirin; aciklama, tirnak veya URL eklemeyin. Yeniden deneyin ya da bos Enter ile gecin.'
        continue
      }
      $updates = [ordered]@{}; $updates[$Key] = $value
      if ($Kind -eq 'Telegram') {
        $updates['FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID'] = '@erenim_macanaliz'
        $updates['FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID'] = '@erenim_golradar'
        $updates['FOOTBALL_V2_TELEGRAM_EXPECTED_BOT'] = 'ErenimAI_Futbol_bot'
      }
      Save-LocalEnvValues $targetFile $updates
      Write-Host ($Kind + ' kaydedildi. Diger ayarlar korundu. Deger ekrana yazdirilmadi.')
      return
    } finally { $value = $null; $updates = $null }
  }
}
if ($Mode -in @('All','Api')) { Save-PromptedSecret 'Api' 'FOOTBALL_V2_API_FOOTBALL_KEY' 'API-Football anahtari (bos Enter: koru/gec)' }
if ($Mode -in @('All','FootballData')) { Save-PromptedSecret 'FootballData' 'FOOTBALL_V2_FOOTBALL_DATA_KEY' 'Football-data.org anahtari (bos Enter: koru/gec)' }
if ($Mode -in @('All','Telegram')) { Save-PromptedSecret 'Telegram' 'FOOTBALL_V2_TELEGRAM_BOT_TOKEN' 'Telegram bot tokeni (bos Enter: koru/gec)' }
Write-Host 'Tamamlandi. Bu arac ag istegi gondermez. V2 sunucusunu yeniden baslatin.'
