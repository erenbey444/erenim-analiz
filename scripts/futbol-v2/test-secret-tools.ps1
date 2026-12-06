$ErrorActionPreference = 'Stop'
trap { Write-Output ('Synthetic test failure after check ' + $script:checkNumber); Write-Output $_.ScriptStackTrace; exit 1 }
. (Join-Path $PSScriptRoot 'secret-tools.ps1')
$script:checkNumber = 0
function Assert-Check([bool]$Condition) { $script:checkNumber++; if (-not $Condition) { throw ('Synthetic secret setup regression failed at check ' + $script:checkNumber) } }
# All inputs below are synthetic, never real credentials.
$sample = '123456:TEST_ONLY_abcdef-123456789'
$wrapped = " `t" + [char]0xFEFF + [char]0x200B + $sample + [char]0x00A0 + "`r`n"
Assert-Check ((ConvertTo-NormalizedLocalSecret $wrapped) -ceq $sample)
Assert-Check (Test-LocalSecret 'Telegram' $sample)
foreach ($bad in @('abc:token', '123 no-colon', '123:ab cd', ('123:ab' + [char]0x200B + 'cd'), 'https://api.telegram.org/bot123:token', '"123:token"', "123:abc`n")) {
  Assert-Check (-not (Test-LocalSecret 'Telegram' $bad))
}
Assert-Check (Test-LocalSecret 'Api' 'SYNTHETIC_API_ONLY')
Assert-Check (-not (Test-LocalSecret 'Api' 'SYNTHETIC API'))
# Exercise the same SecureString/BSTR roundtrip used by the real hidden input.
function Read-Host { param($Prompt, [switch]$AsSecureString) return (ConvertTo-SecureString $sample -AsPlainText -Force) }
$roundtrip = Read-LocalSecret 'Synthetic test'
Assert-Check ($roundtrip -ceq $sample)
$testFile = Join-Path ([IO.Path]::GetTempPath()) ('futbol-v2-secret-test-' + [Guid]::NewGuid().ToString('N') + '.env')
try {
  Save-LocalEnvValues $testFile ([ordered]@{ FOOTBALL_V2_API_FOOTBALL_KEY = 'SYNTHETIC_API_ONLY' })
  Save-LocalEnvValues $testFile ([ordered]@{ FOOTBALL_V2_TELEGRAM_BOT_TOKEN = $sample })
  $lines = [IO.File]::ReadAllLines($testFile)
  Assert-Check ($lines.Count -eq 2)
  Assert-Check ($lines -contains 'FOOTBALL_V2_API_FOOTBALL_KEY=SYNTHETIC_API_ONLY')
  Assert-Check ($lines -contains ('FOOTBALL_V2_TELEGRAM_BOT_TOKEN=' + $sample))
  Save-LocalEnvValues $testFile ([ordered]@{ FOOTBALL_V2_API_FOOTBALL_KEY = 'REPLACEMENT_TEST_ONLY' })
  $lines = [IO.File]::ReadAllLines($testFile)
  Assert-Check ($lines.Count -eq 2)
  Assert-Check ($lines -contains ('FOOTBALL_V2_TELEGRAM_BOT_TOKEN=' + $sample))
  $before = [IO.File]::ReadAllText($testFile); $rejected = $false
  try { Save-LocalEnvValues $testFile ([ordered]@{ FOOTBALL_V2_TELEGRAM_BOT_TOKEN = "bad`nINJECT=value" }) } catch { $rejected = $true }
  Assert-Check $rejected
  Assert-Check ([IO.File]::ReadAllText($testFile) -ceq $before)
} finally { if ([IO.File]::Exists($testFile)) { [IO.File]::Delete($testFile) } }
Write-Output 'PASS: normalization, strict regex, hidden input, independent save, replacement, injection protection.'
