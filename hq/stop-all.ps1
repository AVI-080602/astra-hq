<#
Stops the Astra HQ sessions (and their terminal tabs). Conversations are kept: the next start resumes them.

  powershell -ExecutionPolicy Bypass -File stop-all.ps1                 # project sessions only
  powershell -ExecutionPolicy Bypass -File stop-all.ps1 -Everything     # also the broker and the DM bot session

Only shells that these scripts launched (powershell -EncodedCommand) are closed, never your own terminals.
#>
param([switch]$Everything)

$all = Get-CimInstance Win32_Process
function Stop-WithShell($p) {
  # close the process, then the launcher shell that hosts its tab (so the tab closes too)
  $cur = $p; $shell = $null
  for ($i = 0; $i -lt 6 -and $cur; $i++) {
    $par = $all | Where-Object { $_.ProcessId -eq $cur.ParentProcessId } | Select-Object -First 1
    if ($par -and $par.Name -eq 'powershell.exe' -and $par.CommandLine -match '-EncodedCommand') { $shell = $par; break }
    $cur = $par
  }
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  if ($shell) { Stop-Process -Id $shell.ProcessId -Force -ErrorAction SilentlyContinue }
}

$sessions = @($all | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -match 'development-channels' })
$sessions | ForEach-Object { Stop-WithShell $_ }
Write-Host "stopped $($sessions.Count) project session(s)"

if ($Everything) {
  $dm = @($all | Where-Object { $_.Name -eq 'claude.exe' -and $_.CommandLine -match '--channels\s+plugin:telegram' })
  $dm | ForEach-Object { Stop-WithShell $_ }
  $broker = @($all | Where-Object { $_.Name -eq 'bun.exe' -and $_.CommandLine -match 'broker\.ts' })
  $broker | ForEach-Object { Stop-WithShell $_ }
  Write-Host "stopped $($dm.Count) DM session(s) and $($broker.Count) broker process(es)"
}

# helper processes that outlived their session would fight the next one for the topic
Start-Sleep 2
$left = Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq 'bun.exe' -and ($_.CommandLine -match 'hq[\\/]channel\.ts' -or ($Everything -and $_.CommandLine -match 'claude-plugins-official.telegram|broker\.ts|hq[\\/]tools\.ts'))) -or
  ($Everything -and $_.Name -eq 'claude.exe' -and $_.CommandLine -match 'mcp-run-')      # background sessions end with the broker
}
$left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if ($left) { Write-Host "cleaned $(@($left).Count) leftover helper process(es)" }
