# Windows PowerShell 5.1 compatible. Never print secret values.
function ConvertTo-NormalizedLocalSecret([AllowEmptyString()][string]$Value) {
  if ($null -eq $Value) { return '' }
  return [regex]::Replace($Value, '\A[\s\p{Z}\u200B\u200C\u200D\u2060\uFEFF]+|[\s\p{Z}\u200B\u200C\u200D\u2060\uFEFF]+\z', '')
}
function Test-LocalSecret([string]$Kind, [string]$Value) {
  if ($Kind -in @('Api','FootballData')) { return [regex]::IsMatch($Value, '\A[A-Za-z0-9_-]+\z') }
  if ($Kind -eq 'Telegram') { return [regex]::IsMatch($Value, '\A[0-9]+:[A-Za-z0-9_-]+\z') }
  throw 'Bilinmeyen gizli bilgi turu.'
}
function Read-LocalSecret([string]$Prompt) {
  $secureValue = Read-Host $Prompt -AsSecureString
  $pointer = [IntPtr]::Zero
  try { $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue); return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally {
    if ($pointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($null -ne $secureValue) { $secureValue.Dispose() }
  }
}
function Save-LocalEnvValues([string]$TargetFile, [System.Collections.IDictionary]$Values) {
  $allowed = @('FOOTBALL_V2_FOOTBALL_DATA_KEY','FOOTBALL_V2_API_FOOTBALL_KEY','FOOTBALL_V2_TELEGRAM_BOT_TOKEN','FOOTBALL_V2_TELEGRAM_PREMATCH_CHAT_ID','FOOTBALL_V2_TELEGRAM_RADAR_CHAT_ID','FOOTBALL_V2_TELEGRAM_EXPECTED_BOT')
  foreach ($key in $Values.Keys) {
    if ($key -notin $allowed -or -not [regex]::IsMatch([string]$Values[$key], '\A[A-Za-z0-9_:@-]+\z')) { throw 'Guvenli kayit dogrulamasi basarisiz; deger yazdirilmadi.' }
  }
  $lines = @(); if ([IO.File]::Exists($TargetFile)) { $lines = @([IO.File]::ReadAllLines($TargetFile)) }
  $kept = New-Object 'System.Collections.Generic.List[string]'
  foreach ($line in $lines) {
    $match = [regex]::Match($line, '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=')
    if (-not $match.Success -or -not $Values.Contains($match.Groups[1].Value)) { $kept.Add($line) }
  }
  foreach ($key in $Values.Keys) { $kept.Add($key + '=' + $Values[$key]) }
  $tempFile = $TargetFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
  try {
    [IO.File]::WriteAllLines($tempFile, $kept.ToArray(), [Text.UTF8Encoding]::new($false))
    if ([IO.File]::Exists($TargetFile)) { [IO.File]::Replace($tempFile, $TargetFile, [System.Management.Automation.Language.NullString]::Value) } else { [IO.File]::Move($tempFile, $TargetFile) }
  } catch { throw 'Yerel dosya kaydedilemedi; gizli degerler yazdirilmadi.' }
  finally { if ([IO.File]::Exists($tempFile)) { [IO.File]::Delete($tempFile) } }
}
