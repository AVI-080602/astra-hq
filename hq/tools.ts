#!/usr/bin/env bun
/**
 * Astra HQ tools server for a BACKGROUND (headless) project session. Plain MCP server, not a channel.
 *   send_file : post an image/document into this project's Telegram topic
 *   approve   : used by Claude Code as --permission-prompt-tool. The owner gets Allow / Deny buttons in the topic.
 * Env: HQ_PROJECT (required), HQ_PORT, HQ_STATE_DIR.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { readFileSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'

const PROJECT = process.env.HQ_PROJECT ?? ''
const STATE = process.env.HQ_STATE_DIR ?? join(homedir(), '.claude', 'channels', 'telegram-hq')
const PORT = Number(process.env.HQ_PORT ?? 8765)
const APPROVE_MS = 31 * 60 * 1000
const err = (m: string) => process.stderr.write(`hq tools (${PROJECT}): ${m}\n`)
if (!PROJECT) { err('HQ_PROJECT is not set'); process.exit(1) }

const mcp = new Server({ name: 'hq', version: '0.2.0' }, { capabilities: { tools: {} } })

let ws: WebSocket | undefined
let seq = 0
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: any }>()
function connect(attempt = 0) {
  let secret = ''
  try { secret = readFileSync(join(STATE, 'broker.secret'), 'utf8').trim() } catch {}
  const sock = new WebSocket(`ws://127.0.0.1:${PORT}/ws?role=tools&name=${encodeURIComponent(PROJECT)}`, { headers: { 'x-hq-secret': secret } } as any)
  sock.onopen = () => { ws = sock; attempt = 0 }
  sock.onmessage = ev => {
    let m: any
    try { m = JSON.parse(String(ev.data)) } catch { return }
    if (m.type !== 'result') return
    const w = waiting.get(m.id)
    if (w) { clearTimeout(w.timer); waiting.delete(m.id); m.ok ? w.resolve(m) : w.reject(new Error(m.error ?? 'broker error')) }
  }
  sock.onclose = () => { if (ws === sock) ws = undefined; setTimeout(() => connect(attempt + 1), Math.min(1000 * (attempt + 1), 10000)) }
  sock.onerror = () => {}
}
connect()

async function ask(msg: Record<string, any>, ms: number): Promise<any> {
  for (let i = 0; i < 50 && (!ws || ws.readyState !== WebSocket.OPEN); i++) await new Promise(r => setTimeout(r, 200))   // link may still be opening
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('the HQ broker is not reachable'))
    const id = ++seq
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('no answer in time')) }, ms)
    waiting.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ ...msg, id }))
  })
}

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'send_file',
      description: 'Send a file (image or document, absolute path) to the owner in this project\'s Telegram topic, with an optional caption. Text replies do not need this: your final message of each turn is delivered automatically.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, caption: { type: 'string' } }, required: ['path'] },
    },
    {
      name: 'approve',
      description: 'Permission prompt handler (called by Claude Code itself, not by the assistant). Asks the owner on Telegram to allow or deny a tool call.',
      inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] },
    },
  ],
}))

mcp.setRequestHandler(CallToolRequestSchema, async req => {
  const a = (req.params.arguments ?? {}) as Record<string, any>
  if (req.params.name === 'approve') {
    // Anything other than an explicit Allow from the owner is a deny.
    let out: any
    try {
      const r = await ask({ type: 'approve', tool_name: a.tool_name, input: a.input }, APPROVE_MS)
      out = r.behavior === 'allow' ? { behavior: 'allow', updatedInput: a.input ?? {} } : { behavior: 'deny', message: 'The owner denied this on Telegram.' }
    } catch (e: any) {
      out = { behavior: 'deny', message: `Not approved (${e?.message ?? e}).` }
    }
    return { content: [{ type: 'text', text: JSON.stringify(out) }] }
  }
  if (req.params.name === 'send_file') {
    try { await ask({ type: 'send_file', path: String(a.path ?? ''), caption: a.caption }, 120000); return { content: [{ type: 'text', text: 'sent' }] } }
    catch (e: any) { return { content: [{ type: 'text', text: `failed: ${e?.message ?? e}` }], isError: true } }
  }
  return { content: [{ type: 'text', text: `unknown tool ${req.params.name}` }], isError: true }
})

await mcp.connect(new StdioServerTransport())
