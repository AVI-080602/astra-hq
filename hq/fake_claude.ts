// Test stand-in for a headless Claude Code session: answers every stdin message with "echo: <text>".
let buf = ''
const dec = new TextDecoder()
for await (const chunk of Bun.stdin.stream()) {
  buf += dec.decode(chunk)
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
    if (!line) continue
    try {
      const m = JSON.parse(line)
      const text = m.message?.content?.[0]?.text ?? ''
      console.log(JSON.stringify({ type: 'assistant', message: { content: [] } }))
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: `echo: ${text}` }))
    } catch {}
  }
}
