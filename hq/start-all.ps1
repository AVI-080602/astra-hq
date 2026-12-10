<#
Starts everything for the phone, as tabs in ONE Windows Terminal window ("astra-hq"):
  the broker and the DM bot session.
It CHECKS FIRST: anything that is already running is left alone, only what is closed gets started.
Meant for a daily scheduled task (for example 06:00), or by hand:

  powershell -ExecutionPolicy Bypass -File start-all.ps1 [-NoDm] [-DmName astra] [-DmPath <folder>]

Project sessions are not started here: the broker starts each one in the background, with no window,
when its Telegram topic gets a message.
-Tabs brings back the old way (one terminal tab per project; each waits for Enter at Claude Code's
development-channel confirmation). -Skip and -Only choose projects for -Tabs.
-DmPath is the folder the DM bot session works in. Default: the folder that contains this repository.
Log: start-all.log (next to this file).
#>
param([string[]]$Skip = @(), [string[]]$Only = @(), [switch]$NoDm, [switch]$Tabs,
  [string]$DmName = 'astra', [string]$DmPath = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent))

$log = Join-Path $PSScriptRoot 'start-all.log'
function Log($m) { Add-Content -LiteralPath $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $m); Write-Host $m }
function Run($file, [string[]]$more = @()) {     # child process: those scripts use "exit"
  $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $file @more 2>&1 | Out-String
  return @{ code = $LASTEXITCODE; out = $out.Trim() }
}
$state = Join-Path $env:USERPROFILE '.claude\channels\telegram-hq'
Log "---- start-all (skip: $($Skip -join ',') only: $($Only -join ','))"

# 1. broker: start only if nothing is listening
if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) { Log "broker: already running" }
else {
  $r = Run (Join-Path $PSScriptRoot 'start-hq.ps1')
  for ($i = 0; $i -lt 20 -and -not (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
  if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) { Log "broker: started" } else { Log "broker: NOT listening ($($r.out))" }
}

# 2. DM bot session (no confirmation needed): start only if it is not running
if (-not $NoDm) {
  $dm = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -match '--channels\s+plugin:telegram' }
  if ($dm) { Log "dm bot: already running" }
  else {
    $r = Run (Join-Path (Split-Path $PSScriptRoot -Parent) 'start-session.ps1') @('-Name', $DmName, '-Path', $DmPath, '-NewWindow')
    Log "dm bot: started (exit $($r.code)) $($r.out)"
    Start-Sleep 2
  }
}

# 3. Project sessions now run in the BACKGROUND: the broker starts each one by itself when you message its
#    topic, with no window and no confirmation. Nothing to do here unless the old terminal tabs are wanted (-Tabs).
if (-not $Tabs) { Log "projects: background mode, they start when you message their topic"; exit 0 }
$cfg = Get-Content -Raw -LiteralPath (Join-Path $state 'hq.json') | ConvertFrom-Json
$names = @($cfg.projects.PSObject.Properties | ForEach-Object Name)
if ($Only.Count) { $names = @($names | Where-Object { $Only -contains $_ }) }
$names = @($names | Where-Object { $Skip -notcontains $_ })
$running = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -match 'development-channels' } |
  ForEach-Object { if ($_.CommandLine -match 'mcp-([a-z0-9-]+)\.json') { $Matches[1] } })
$started = @()
foreach ($n in $names) {
  if ($running -contains $n) { continue }
  $r = Run (Join-Path $PSScriptRoot 'start-hq-session.ps1') @('-Name', $n)
  if ($r.code -eq 0) { $started += $n } else { Log "  $n FAILED: $($r.out)" }
  Start-Sleep 2      # let Windows Terminal add the tab before the next one
}
Log ("projects: started {0} ({1}); already running {2}. Each new project tab waits for Enter." -f $started.Count, ($started -join ', '), @($names | Where-Object { $running -contains $_ }).Count)
