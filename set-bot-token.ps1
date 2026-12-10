<#
Stores a Telegram bot token for ONE project session, without the token ever appearing in a chat.

  powershell -ExecutionPolicy Bypass -File set-bot-token.ps1 -Name crm

- Prompts for the token with hidden input (get it from @BotFather after /newbot).
- Saves it to  %USERPROFILE%\.claude\channels\telegram-<Name>\.env
- Locks that folder to your Windows user only (the plugin's own chmod does nothing on Windows).
- Asks Telegram "who is this bot?" (getMe) so you see the bot's @username. Only the token is
  sent, to api.telegram.org, nothing else.
Never prints the token. Run once per bot.
#>
param([Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9-]{2,24}$')][string]$Name)

$dir = Join-Path $env:USERPROFILE ".claude\channels\telegram-$Name"
$sec = Read-Host "Paste the bot token for '$Name' (input is hidden)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$token = $token.Trim()
if ($token -notmatch '^\d{6,12}:[A-Za-z0-9_-]{30,}$') { Write-Host "That does not look like a Telegram bot token. Nothing saved." -ForegroundColor Red; exit 1 }

New-Item -ItemType Directory -Force $dir | Out-Null
[IO.File]::WriteAllText((Join-Path $dir ".env"), "TELEGRAM_BOT_TOKEN=$token`n", (New-Object Text.UTF8Encoding($false)))
icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

try {
  $me = Invoke-RestMethod -Uri "https://api.telegram.org/bot$token/getMe" -TimeoutSec 15
  Write-Host "OK: token works. Bot is @$($me.result.username). Saved to $dir (locked to $env:USERNAME)." -ForegroundColor Green
} catch {
  Write-Host "Saved, but Telegram did not accept the token (check you copied it fully). $dir" -ForegroundColor Yellow
}
$token = $null
