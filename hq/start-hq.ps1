<#
Starts the Astra HQ broker (the one program that reads the Telegram group) in its own window.
Does nothing if a broker is already running.

  powershell -ExecutionPolicy Bypass -File start-hq.ps1
#>
$running = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'bun.exe' -and $_.CommandLine -match 'broker\.ts' }
if ($running) { Write-Host "Broker already running (pid $($running[0].ProcessId))."; exit 0 }
$state = Join-Path $env:USERPROFILE ".claude\channels\telegram-hq"
if (-not (Test-Path (Join-Path $state ".env"))) { Write-Host "No bot token yet. Run: ..\set-bot-token.ps1 -Name hq" -ForegroundColor Red; exit 1 }
$scrub = "Get-ChildItem Env: | Where-Object { `$_.Name -match '^(CLAUDECODE|CLAUDE_PID|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(?!GIT_BASH_PATH))' } | ForEach-Object { Remove-Item ('Env:' + `$_.Name) }"
$cmd = "$scrub; `$Host.UI.RawUI.WindowTitle='Astra HQ broker'; Set-Location -LiteralPath '$PSScriptRoot'; bun run broker.ts"
$enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))
# A tab in the shared "astra-hq" Windows Terminal window.
if (Get-Command wt.exe -ErrorAction SilentlyContinue) {
  Start-Process wt.exe -ArgumentList @('-w', 'astra-hq', 'new-tab', '--title', 'broker', '--suppressApplicationTitle', 'powershell.exe', '-NoExit', '-EncodedCommand', $enc)
} else {
  Start-Process powershell -ArgumentList @('-NoExit', '-EncodedCommand', $enc)
}
