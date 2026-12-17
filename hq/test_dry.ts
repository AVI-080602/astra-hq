// Dry-run test of the broker (v2: background sessions). No Telegram, no real Claude, temp state folder.
//   bun run test_dry.ts
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { diffStat, snapshot } from './diffstat'
import { tmpdir, homedir } from 'os'
import { join } from 'path'

const BUN = process.execPath
const state = mkdtempSync(join(tmpdir(), 'hq-test-'))
const proj = process.env.HQ_TEST_PROJECT ?? join(homedir(), 'Desktop', 'Personal_Projects', 'Avi')   // any existing folder under ~/Desktop
const repo = mkdtempSync(join(tmpdir(), 'hq-repo-'))
const git = (...a: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo }).stdout.toString()
const put = (f: string, t: string) => writeFileSync(join(repo, f), t)
git('init', '-q'); put('kept.txt', 'one\n'); put('dirty.txt', 'one\n'); put('.gitignore', 'secret.env\n'); git('add', '-A'); git('commit', '-qm', 'start')
writeFileSync(join(state, 'hq.json'), JSON.stringify({ owner_id: '1', group_id: '-100', projects: { demo: { path: proj, thread_id: 42 }, tabby: { path: proj, thread_id: 43 }, gitty: { path: repo, thread_id: 44 } } }))
const PORT = '8799'
const env = { ...process.env, HQ_DRY: '1', HQ_STATE_DIR: state, HQ_PORT: PORT,
  HQ_CLAUDE_CMD: JSON.stringify([BUN, 'run', join(import.meta.dir, 'fake_claude.ts')]) }
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name: string, ok: any, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`); if (!ok) fails++ }
const procs: any[] = []

const broker = Bun.spawn([BUN, 'run', join(import.meta.dir, 'broker.ts')], { env, stderr: 'ignore', stdout: 'ignore' }); procs.push(broker)
await sleep(2500)
const secret = readFileSync(join(state, 'broker.secret'), 'utf8').trim()
const api = async (path: string, body?: any, s = secret) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-hq-secret': s, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json().catch(() => null) }
}
const out = async () => ((await api('/dry/out')).json ?? []) as any[]
const until = async (pred: () => Promise<any> | any, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await pred(); if (v) return v; await sleep(150) } }

// --- background session: starts by itself, answers in the topic, keeps running ---
check('first message starts a background session', (await api('/dry/inbound', { thread: 42, text: 'hello from phone' })).json?.how === 'started')
check('its reply is posted to topic 42', await until(async () => (await out()).some(o => o.text?.startsWith('echo: ') && o.text.endsWith('hello from phone') && o.thread === 42)))
check('second message reuses the running session', (await api('/dry/inbound', { thread: 42, text: 'second' })).json?.how === 'sent')
check('second reply is posted', await until(async () => (await out()).some(o => o.text === 'echo: second' && o.thread === 42)))
check('/status shows it ON', /ON\s+demo/.test((await api('/dry/inbound', { text: '/status' })).json?.reply ?? ''))
check('/status shows the other project sleeping', /sleeping\s+tabby/.test((await api('/dry/inbound', { text: '/status' })).json?.reply ?? ''))

// --- wrong secret ---
const bad = await fetch(`http://127.0.0.1:${PORT}/ws?name=demo`, { headers: { 'x-hq-secret': 'nope', upgrade: 'websocket', connection: 'Upgrade' } })
check('wrong secret is refused', bad.status === 403, String(bad.status))

// --- helper: drive an MCP server over stdio like Claude Code does ---
function mcpClient(file: string, project: string) {
  const p = Bun.spawn([BUN, 'run', join(import.meta.dir, file)], { env: { ...env, HQ_PROJECT: project }, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' }); procs.push(p)
  const got: any[] = []
  ;(async () => {
    let buf = ''; const dec = new TextDecoder()
    for await (const chunk of p.stdout as any) {
      buf += dec.decode(chunk); let i
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) try { got.push(JSON.parse(line)) } catch {} }
    }
  })()
  const tx = (o: any) => { p.stdin.write(JSON.stringify(o) + '\n'); p.stdin.flush() }
  const waitFor = (pred: (m: any) => boolean, ms = 15000) => until(() => got.find(pred), ms)
  return { tx, waitFor }
}

// --- tools.ts: send_file and the permission prompt (Allow / Deny buttons) ---
const tools = mcpClient('tools.ts', 'demo')
tools.tx({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
await tools.waitFor(m => m.id === 1)
tools.tx({ jsonrpc: '2.0', method: 'notifications/initialized' })
tools.tx({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
check('tools: send_file, approve', JSON.stringify((await tools.waitFor(m => m.id === 2))?.result?.tools?.map((t: any) => t.name)) === '["send_file","approve"]')

tools.tx({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Bash', input: { command: 'npm test' } } } })
const asked = await until(async () => (await out()).find(o => o.keyboard && /Bash/.test(o.text) && o.thread === 42))
check('permission request shows up in the topic with buttons', !!asked)
check('pressing Allow is accepted', (await api('/dry/press', { request_id: asked?.keyboard, behavior: 'allow' })).json?.ok === true)
const allowed = JSON.parse((await tools.waitFor(m => m.id === 3))?.result?.content?.[0]?.text ?? '{}')
check('session receives allow with the original input', allowed.behavior === 'allow' && allowed.updatedInput?.command === 'npm test', JSON.stringify(allowed))

tools.tx({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'approve', arguments: { tool_name: 'Write', input: { file_path: 'x' } } } })
const asked2 = await until(async () => (await out()).find(o => o.keyboard && /Write/.test(o.text)))
await api('/dry/press', { request_id: asked2?.keyboard, behavior: 'deny' })
check('pressing Deny denies', JSON.parse((await tools.waitFor(m => m.id === 4))?.result?.content?.[0]?.text ?? '{}').behavior === 'deny')
check('a button cannot be pressed twice', (await api('/dry/press', { request_id: asked2?.keyboard, behavior: 'allow' })).json?.ok === false)

tools.tx({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'send_file', arguments: { path: join(state, 'broker.secret') } } })
check('state files cannot be sent', (await tools.waitFor(m => m.id === 5))?.result?.isError === true)
tools.tx({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'send_file', arguments: { path: join(import.meta.dir, 'package.json'), caption: 'here' } } })
await tools.waitFor(m => m.id === 6)
check('send_file posts into the topic', (await out()).some(o => o.file?.endsWith('package.json') && o.thread === 42 && o.caption === 'here'))

// --- /stop, then the next message starts it again ---
check('/stop stops the session', /Stopping demo/.test((await api('/dry/inbound', { text: '/stop demo' })).json?.reply ?? ''))
check('it shows as sleeping afterwards', await until(async () => /sleeping\s+demo/.test((await api('/dry/inbound', { text: '/status' })).json?.reply ?? '')))
check('next message starts it again', (await api('/dry/inbound', { thread: 42, text: 'again' })).json?.how === 'started')
check('and it answers', await until(async () => (await out()).some(o => o.text?.startsWith('echo: ') && o.text.endsWith('again'))))

// --- an old terminal-tab session (channel.ts) still takes its topic while it is open ---
const tab = mcpClient('channel.ts', 'tabby')
tab.tx({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
await tab.waitFor(m => m.id === 1)
tab.tx({ jsonrpc: '2.0', method: 'notifications/initialized' })
await until(async () => /ON \(tab\)\s+tabby/.test((await api('/dry/inbound', { text: '/status' })).json?.reply ?? ''))
check('message goes to the open tab, not a background session', (await api('/dry/inbound', { thread: 43, text: 'to the tab' })).json?.how === 'tab')
check('the tab receives it', !!(await tab.waitFor(m => m.method === 'notifications/claude/channel' && m.params?.content === 'to the tab')))

// --- diff stat: only what the turn changed, including new files ---
put('dirty.txt', 'edited by the owner before the turn\n')
const said = async (word: string) => until(async () => (await out()).find(o => o.thread === 44 && o.text?.startsWith('echo: ') && o.text.includes(word)))
await api('/dry/inbound', { thread: 44, text: 'write-file new.txt please' })
const t1 = (await said('new.txt'))?.text ?? ''
check('a turn that adds a file lists it', /Changed this turn:\n new\.txt \|/.test(t1), t1)
check('changes from before the turn are left out', !t1.includes('dirty.txt'), t1)
await api('/dry/inbound', { thread: 44, text: 'just talking' })
const t2 = (await said('just talking'))?.text ?? 'missing'
check('a turn that changes nothing has no stat', !t2.includes('Changed this turn') && t2 !== 'missing', t2)
await api('/dry/inbound', { thread: 44, text: 'write-file kept.txt now' })
const t3 = (await said('kept.txt now'))?.text ?? ''
check('a turn that edits a file lists only that file', /kept\.txt \|/.test(t3) && !t3.includes('new.txt') && /1 file changed/.test(t3), t3)

const staged = git('status', '--porcelain')
const a = await snapshot(repo)
put('gone-later.txt', 'x\n'); put('secret.env', 'x\n'); put('kept.txt', 'two\n'); git('add', 'kept.txt'); git('commit', '-qm', 'during the turn')
const stat = await diffStat(repo, a, await snapshot(repo))
check('a commit made during the turn still shows', /kept\.txt/.test(stat) && /gone-later\.txt/.test(stat), stat)
check('ignored files stay out', !stat.includes('secret.env'), stat)
check('the real index is not touched', git('status', '--porcelain').includes('?? gone-later.txt') && staged.includes('?? new.txt'), git('status', '--porcelain'))
check('a folder without git gives no snapshot', await snapshot(state) === null)

// --- commands ---
const made = (await api('/dry/inbound', { text: '/new hq-test-proj' })).json?.reply ?? ''
check('/new registers a project', /Created topic/.test(made), made)
const od = (await api('/dry/inbound', { text: '/new od C:\\Users\\someone\\OneDrive\\Desktop\\x' })).json?.reply ?? ''
check('/new refuses OneDrive paths', /^Error: .*OneDrive/.test(od), od)
check('unlinked topic is not routed', (await api('/dry/inbound', { thread: 777, text: 'hi' })).json?.error === 'unlinked topic')

await api('/dry/inbound', { text: '/stop demo' })
await sleep(500)
for (const p of procs) { try { p.kill() } catch {} }
console.log(fails ? `\n${fails} FAILED` : '\nall passed')
process.exit(fails ? 1 : 0)
