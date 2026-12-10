<#
Starts ONE project's Claude session with its own Telegram bot.

  powershell -ExecutionPolicy Bypass -File start-session.ps1 -Name crm -Path "C:\Users\you\Desktop\crm"
  ... add -NewWindow to open it in its own window.

Each session needs its own bot (Telegram allows one reader per bot token) and its own state
folder, set here through TELEGRAM_STATE_DIR. Run set-bot-token.ps1 for that Name first.

First time only: DM your bot in Telegram, it replies with a pairing code, then inside this
Claude session run:   /telegram:access pair <code>     then:   /telegram:access policy allowlist
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9-]{2,24}$')][string]$Name,
  [Parameter(Mandatory = $true)][string]$Path,
  [switch]$NewWindow
)
$state = Join-Path $env:USERPROFILE ".claude\channels\telegram-$Name"
if (-not (Test-Path (Join-Path $state ".env"))) { Write-Host "No token for '$Name'. Run set-bot-token.ps1 -Name $Name first." -ForegroundColor Red; exit 1 }
if (-not (Test-Path $Path)) { Write-Host "Project folder not found: $Path" -ForegroundColor Red; exit 1 }
if ($Path -match 'OneDrive') { Write-Host "Refusing: that path is inside OneDrive. Use the new local path." -ForegroundColor Red; exit 1 }
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) { Write-Host "Bun is not installed or not on PATH." -ForegroundColor Red; exit 1 }

# A session started from inside another Claude session inherits that session's markers
# (child-session flag, messaging socket/token, session id), which turns transcript saving off and
# ties the new session to the old one. Scrub them so every session here is a clean top-level one.
$scrub = "Get-ChildItem Env: | Where-Object { `$_.Name -match '^(CLAUDECODE|CLAUDE_PID|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(?!GIT_BASH_PATH))' } | ForEach-Object { Remove-Item ('Env:' + `$_.Name) }"
$cmd = "$scrub; `$env:TELEGRAM_STATE_DIR='$state'; `$Host.UI.RawUI.WindowTitle='claude: $Name'; Set-Location -LiteralPath '$Path'; claude --model sonnet --channels plugin:telegram@claude-plugins-official"
if ($NewWindow) {
  $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))   # avoids quoting problems
  # A tab in the shared "astra-hq" Windows Terminal window, next to the project tabs.
  if (Get-Command wt.exe -ErrorAction SilentlyContinue) {
    Start-Process wt.exe -ArgumentList @('-w', 'astra-hq', 'new-tab', '--title', "dm-$Name", '--suppressApplicationTitle', 'powershell.exe', '-NoExit', '-EncodedCommand', $enc)
  } else {
    Start-Process powershell -ArgumentList @('-NoExit', '-EncodedCommand', $enc)
  }
} else { Invoke-Expression $cmd }
