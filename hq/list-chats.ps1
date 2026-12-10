<#
Lists the saved Claude conversations for a folder, newest first, so you can link one to a Telegram topic.

  powershell -ExecutionPolicy Bypass -File list-chats.ps1 -Path "C:\Users\you\Desktop\crm"
  then:  start-hq-session.ps1 -Name crm -Chat <id>

A conversation can only be resumed from the folder it was created in. After linking, stop using that
conversation in VS Code: open in two places it splits into two diverging copies.
#>
param([Parameter(Mandatory = $true)][string]$Path, [int]$Top = 8)

$key = ($Path.TrimEnd('\') -replace '[^A-Za-z0-9]', '-')
$dir = Get-ChildItem (Join-Path $env:USERPROFILE ".claude\projects") -Directory | Where-Object { $_.Name -ieq $key } | Select-Object -First 1
if (-not $dir) { Write-Host "No saved conversations for $Path" -ForegroundColor Yellow; exit 0 }
Get-ChildItem $dir.FullName -Filter *.jsonl | Sort-Object LastWriteTime -Descending | Select-Object -First $Top | ForEach-Object {
  $first = ''
  foreach ($line in [IO.File]::ReadLines($_.FullName)) {
    if ($line -match '"type":"user"' -and $line -notmatch 'tool_result|system-reminder|local-command') {
      try {
        $c = ($line | ConvertFrom-Json).message.content
        if ($c -is [string]) { $first = $c } else { $first = ($c | Where-Object { $_.type -eq 'text' } | Select-Object -First 1).text }
      } catch {}
      if ($first) { break }
    }
  }
  if ($first.Length -gt 70) { $first = $first.Substring(0, 70) }
  [pscustomobject]@{ LastUsed = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm'); MB = [math]::Round($_.Length / 1MB, 1); Id = $_.BaseName; FirstMessage = ($first -replace '\s+', ' ') }
} | Format-Table -AutoSize -Wrap
