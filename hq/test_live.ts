// Live test: broker (dry, no Telegram) + a REAL headless Claude Code session (haiku), incl. a permission prompt.
//   bun run test_live.ts        (uses a little Claude usage)
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const BUN = process.execPath
const state = mkdtempSync(join(tmpdir(), 'hq-live-'))
const proj = mkdtempSync(join(tmpdir(), 'hq-live-proj-'))
writeFileSync(join(state, 'hq.json'), JSON.stringify({ owner_id: '1', group_id: '-100', projects: { demo: { path: proj, thread_id: 42, model: 'haiku', permission_mode: 'manual' } } }))
const PORT = '8798'
const env: Record<string, string> = { HQ_DRY: '1', HQ_STATE_DIR: state, HQ_PORT: PORT }
for (const [k, v] of Object.entries(process.env)) if (v != null && !(k in env)) env[k] = v
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
let fails = 0
const check = (name: string, ok: any, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + extra}`); if (!ok) fails++ }

const broker = Bun.spawn([BUN, 'run', join(import.meta.dir, 'broker.ts')], { env, stderr: 'ignore', stdout: 'ignore' })
await sleep(2500)
const secret = readFileSync(join(state, 'broker.secret'), 'utf8').trim()
const api = async (path: string, body?: any) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-hq-secret': secret, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return (await r.json().catch(() => null)) as any
}
const out = async () => ((await api('/dry/out')) ?? []) as any[]
const until = async (pred: () => Promise<any>, ms: number) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await pred(); if (v) return v; await sleep(400) } }
const replies = async () => (await out()).filter(o => o.thread === 42 && !o.keyboard && !o.file).map(o => o.text)

let t = Date.now()
check('message starts a real session', (await api('/dry/inbound', { thread: 42, text: 'Remember the word PINEAPPLE. Reply with just OK.' }))?.how === 'started')
const r1 = await until(async () => (await replies())[0], 120000)
check(`first reply arrives (${((Date.now() - t) / 1000).toFixed(0)}s)`, !!r1, 'no reply'); console.log('   reply:', JSON.stringify(r1))

t = Date.now()
await api('/dry/inbound', { thread: 42, text: 'Create a file named hello.txt in the current folder containing exactly the word hi. Then reply with just DONE.' })
const ask = await until(async () => (await out()).find(o => o.keyboard), 120000)
check(`permission request reaches the topic (${((Date.now() - t) / 1000).toFixed(0)}s)`, !!ask, JSON.stringify(await out()).slice(0, 600))
if (ask) {
  console.log('   request:', ask.text.replace(/\s+/g, ' ').slice(0, 160))
  check('file is NOT written before approval', !existsSync(join(proj, 'hello.txt')))
  check('tapping Allow is accepted', (await api('/dry/press', { request_id: ask.keyboard, behavior: 'allow' }))?.ok === true)
  // more prompts may follow (e.g. a second tool): allow each
  const seen = new Set([ask.keyboard])
  const done = await until(async () => {
    for (const o of await out()) if (o.keyboard && !seen.has(o.keyboard)) { seen.add(o.keyboard); await api('/dry/press', { request_id: o.keyboard, behavior: 'allow' }) }
    return (await replies())[1]
  }, 120000)
  check('reply after approval arrives', !!done); console.log('   reply:', JSON.stringify(done))
  check('the file was really written', existsSync(join(proj, 'hello.txt')) && /hi/.test(readFileSync(join(proj, 'hello.txt'), 'utf8')))
}

// restart: same conversation should be resumed
await api('/dry/inbound', { text: '/stop demo' })
await until(async () => /sleeping\s+demo/.test((await api('/dry/inbound', { text: '/status' }))?.reply ?? ''), 20000)
const before = (await replies()).length
check('message after /stop starts it again', (await api('/dry/inbound', { thread: 42, text: 'Which word did I ask you to remember at the start? One word.' }))?.how === 'started')
const r3 = await until(async () => (await replies())[before], 120000)
check('resumed session remembers the earlier conversation', /pineapple/i.test(r3 ?? ''), JSON.stringify(r3)); console.log('   reply:', JSON.stringify(r3))

await api('/dry/inbound', { text: '/stop demo' }); await sleep(3000)
try { broker.kill() } catch {}
console.log(fails ? `\n${fails} FAILED` : '\nall passed')
process.exit(fails ? 1 : 0)
