<#
Starts the Claude session for ONE Astra HQ project (its Telegram topic talks to this session).
Normally the broker runs this itself when you message a topic whose session is not running.

  powershell -ExecutionPolicy Bypass -File start-hq-session.ps1 -Name crm

The project must be registered first (/new or /link in the Telegram group). Custom channels are a research
preview, so Claude Code shows a confirmation at launch (--dangerously-load-development-channels): someone
has to accept it at the PC.
#>
param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9-]{2,24}$')][string]$Name,
  [string]$Model = 'sonnet',
  [ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$Chat,   # link this topic to an existing conversation id (see list-chats.ps1)
  [switch]$Fresh                                           # forget the linked conversation and start a new one
)

$state = Join-Path $env:USERPROFILE ".claude\channels\telegram-hq"
$cfgFile = Join-Path $state "hq.json"
if (-not (Test-Path $cfgFile)) { Write-Host "No registry yet ($cfgFile). Start the broker and register a project first." -ForegroundColor Red; exit 1 }
$cfg = Get-Content -Raw -LiteralPath $cfgFile | ConvertFrom-Json
$proj = $cfg.projects.$Name
if (-not $proj) { Write-Host "Project '$Name' is not registered. Use /new or /link in the Telegram group." -ForegroundColor Red; exit 1 }
$path = $proj.path
if (-not (Test-Path $path)) { Write-Host "Project folder not found: $path" -ForegroundColor Red; exit 1 }
if ($path -match 'OneDrive') { Write-Host "Refusing: that path is inside OneDrive. Use the local copy." -ForegroundColor Red; exit 1 }

# One MCP config per project, kept in the state folder so nothing is written into the project's repo.
$channel = (Join-Path $PSScriptRoot "channel.ts") -replace '\\', '/'
$mcp = Join-Path $state "mcp-$Name.json"
$json = '{"mcpServers":{"hq":{"command":"bun","args":["run","' + $channel + '"],"env":{"HQ_PROJECT":"' + $Name + '"}}}}'
[IO.File]::WriteAllText($mcp, $json, (New-Object Text.UTF8Encoding($false)))

# One conversation per project, kept across restarts. chats.json maps project -> conversation id.
# If that conversation already exists on disk we resume it, so the topic keeps its context.
$chatsFile = Join-Path $state "chats.json"
$chats = @{}
if (Test-Path $chatsFile) { (Get-Content -Raw -LiteralPath $chatsFile | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $chats[$_.Name] = $_.Value } }
if ($Chat) { $chats[$Name] = $Chat.ToLower() }
if ($Fresh -or -not $chats[$Name]) { $chats[$Name] = [guid]::NewGuid().ToString() }
$id = $chats[$Name]
[IO.File]::WriteAllText($chatsFile, ($chats | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
$exists = Get-ChildItem (Join-Path $env:USERPROFILE ".claude\projects") -Directory -ErrorAction SilentlyContinue |
  Where-Object { Test-Path (Join-Path $_.FullName "$id.jsonl") } | Select-Object -First 1
$chatArg = if ($exists) { "--resume $id" } else { "--session-id $id" }
Write-Host ("{0} conversation {1}" -f $(if ($exists) { 'Resuming' } else { 'New' }), $id)

# Scrub the markers a session inherits when started from inside another Claude session (see start-session.ps1).
$scrub = "Get-ChildItem Env: | Where-Object { `$_.Name -match '^(CLAUDECODE|CLAUDE_PID|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(?!GIT_BASH_PATH))' } | ForEach-Object { Remove-Item ('Env:' + `$_.Name) }"
$cmd = "$scrub; `$Host.UI.RawUI.WindowTitle='hq: $Name'; Set-Location -LiteralPath '$path'; claude $chatArg --model $Model --mcp-config '$mcp' --dangerously-load-development-channels server:hq"
$enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))
# One Windows Terminal window ("astra-hq") with a tab per project, instead of a separate window per session.
if (Get-Command wt.exe -ErrorAction SilentlyContinue) {
  Start-Process wt.exe -ArgumentList @('-w', 'astra-hq', 'new-tab', '--title', "hq-$Name", '--suppressApplicationTitle', 'powershell.exe', '-NoExit', '-EncodedCommand', $enc)
} else {
  Start-Process powershell -ArgumentList @('-NoExit', '-EncodedCommand', $enc)
}
