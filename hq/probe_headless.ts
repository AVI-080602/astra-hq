// Probe: does a long-lived headless Claude Code process take several messages over stdin (stream-json)?
//   bun run probe_headless.ts
import { mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const CLAUDE = join(process.env.APPDATA!, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
const cwd = join(tmpdir(), 'hq-probe'); mkdirSync(cwd, { recursive: true })
const env: Record<string, string> = {}
for (const [k, v] of Object.entries(process.env)) if (v != null && !/^(CLAUDECODE|CLAUDE_PID|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(?!GIT_BASH_PATH))/.test(k)) env[k] = v

const p = Bun.spawn([CLAUDE, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'haiku',
  '--session-id', crypto.randomUUID(), '--append-system-prompt', 'Answer in as few words as possible.'], { cwd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })

const events: any[] = []
;(async () => {
  let buf = ''; const dec = new TextDecoder()
  for await (const chunk of p.stdout as any) {
    buf += dec.decode(chunk); let i
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) try { events.push(JSON.parse(line)) } catch { console.log('non-json:', line.slice(0, 120)) } }
  }
})()
const send = (text: string) => { p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null }) + '\n'); p.stdin.flush() }
const nextResult = async (n: number, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { const r = events.filter(e => e.type === 'result'); if (r.length >= n) return r[n - 1]; await new Promise(r => setTimeout(r, 200)) } }

const t0 = Date.now()
send('Remember the number 42. Reply only OK.')
const r1 = await nextResult(1); console.log(`turn 1 (${((Date.now() - t0) / 1000).toFixed(1)}s):`, r1?.result, '| is_error:', r1?.is_error)
const t1 = Date.now()
send('Which number did I ask you to remember?')
const r2 = await nextResult(2); console.log(`turn 2 (${((Date.now() - t1) / 1000).toFixed(1)}s):`, r2?.result)
console.log('event types:', [...new Set(events.map(e => e.type + (e.subtype ? ':' + e.subtype : '')))].join(', '))
console.log('init keys:', Object.keys(events.find(e => e.type === 'system') ?? {}).join(','))
console.log('still alive after 2 turns:', p.exitCode === null)
p.stdin.end(); await Promise.race([p.exited, new Promise(r => setTimeout(r, 15000))])
console.log('exit code after stdin closed:', p.exitCode)
const errTxt = await new Response(p.stderr).text(); if (errTxt.trim()) console.log('stderr:', errTxt.trim().slice(0, 400))
