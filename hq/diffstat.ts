// What a turn changed in a project folder, as `git diff --stat` between two snapshots of the working tree.
// A snapshot is a tree written through a temporary copy of the index, so new files are counted, changes that
// were already there before the turn are not, and the real index and history are never touched.
// Files ignored by git are not seen. A folder that is not in a git repository gives null.
import { copyFileSync, existsSync, statSync, unlinkSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'

const TIMEOUT_MS = 20_000          // a reply is never held up longer than this per git call
const MAX_FILES = 15               // keeps the message phone sized

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  try {
    const p = Bun.spawn(['git', '-c', 'core.quotepath=false', '-c', 'core.safecrlf=false', ...args],
      { cwd, env: { ...process.env, ...env } as any, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
    const timer = setTimeout(() => p.kill(), TIMEOUT_MS)
    const out = await new Response(p.stdout).text()
    const code = await p.exited
    clearTimeout(timer)
    return { code, out: out.trimEnd() }
  } catch { return { code: -1, out: '' } }
}

export async function snapshot(cwd: string): Promise<string | null> {
  const found = await git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
  if (found.code !== 0) return null
  const index = join(tmpdir(), `hq-index-${randomUUID()}`)
  try {
    if (existsSync(found.out)) {
      copyFileSync(found.out, index)
      const st = statSync(found.out)
      utimesSync(index, st.atime, st.mtime)          // a newer time could make git miss a quick same-size edit
    }
    const env = { GIT_INDEX_FILE: index }
    await git(cwd, ['add', '-A', '--ignore-errors', '--', '.'], env)
    const tree = await git(cwd, ['write-tree'], env)
    return tree.code === 0 ? tree.out : null
  } catch { return null }
  finally { try { unlinkSync(index) } catch {} }
}

/** The stat of what changed between two snapshots, limited to the project folder. Empty if nothing did. */
export async function diffStat(cwd: string, before: string | null, after: string | null): Promise<string> {
  if (!before || !after || before === after) return ''
  const r = await git(cwd, ['diff', '--no-color', '--no-ext-diff', '--relative', `--stat=50,32,${MAX_FILES}`, before, after])
  return r.code === 0 ? r.out : ''
}
