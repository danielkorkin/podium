/**
 * A PROJECT'S SHELL LINES, RUN IN ORDER (POD-18): `/bin/sh -c` on POSIX, `cmd.exe /d /s /c` on
 * Windows, in the worktree's root, stopping at the first that fails. One time limit covers them
 * all; an app that is meant to stay has none. A cancel or the limit ends the whole process tree: the process group on POSIX (asked first,
 * killed after 3 s), `taskkill /T /F` on Windows. The caller holds no lock while this runs.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

/** The most output kept while lines run; a result keeps far less. */
const OUTPUT_KEEP_CHARS = 256 * 1024
const TERM_GRACE_MS = 3_000
/** How long a finished line's pipes may stay open: a service it left running holds them. */
const DRAIN_MS = 500

export type RunLinesOutcome = {
  /** stdout and stderr as they came, the last 256 K characters, whole lines, without colours. */
  readonly output: string
} & (
  | { readonly state: 'done' }
  | { readonly state: 'cancelled' }
  | { readonly state: 'failed'; readonly line: string; readonly exitCode?: number }
  | { readonly state: 'timed-out'; readonly line: string }
)

export interface RunLinesInput {
  readonly lines: readonly string[]
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
  readonly timeoutMs?: number
  readonly signal: AbortSignal
  /** Each line's process, as it starts: the root of everything the line runs. */
  onStart?(pid: number): void
  /** Output as it comes, not made plain yet. */
  onOutput?(text: string): void
}

const groupAlive = (pid: number): boolean => {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}

/** End a POSIX process group: asked first, killed after 3 s. `pid` is its leader's. */
export async function endGroup(pid: number): Promise<void> {
  const send = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-pid, signal)
    } catch {
      // The group is gone.
    }
  }
  send('SIGTERM')
  const until = Date.now() + TERM_GRACE_MS
  while (groupAlive(pid) && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  send('SIGKILL')
}

/** End a child and everything it started; resolves once that was asked for and, on POSIX, done. */
async function endTree(child: ChildProcess): Promise<void> {
  const { pid } = child
  if (pid === undefined) return
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.once('error', () => {
        child.kill('SIGKILL')
        resolve()
      })
      killer.once('exit', () => resolve())
    })
    return
  }
  await endGroup(pid)
}

/** What a line shows after its last redraw. By index: a pattern takes quadratic time on a long line. */
const redrawn = (line: string): string => line.slice(line.lastIndexOf('\r', line.length - 2) + 1)

/** Colours, cursor moves and other control characters are no text; a lone CR redraws a line. */
export const plainOutput = (text: string): string =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: this removes them.
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/gu, '')
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map(redrawn)
    .join('\n')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: this removes them.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, '')

export async function runLines(input: RunLinesInput): Promise<RunLinesOutcome> {
  let kept = ''
  let cut = false
  const keep = (text: string): void => {
    input.onOutput?.(text)
    kept += text
    if (kept.length > OUTPUT_KEEP_CHARS * 2) {
      kept = kept.slice(-OUTPUT_KEEP_CHARS)
      cut = true
    }
  }
  /** Cut output opens on a whole line, so no half of a hidden value is left at its start. */
  const output = (): string => plainOutput(cut ? kept.slice(kept.indexOf('\n') + 1) : kept)
  const limit =
    input.timeoutMs === undefined
      ? new AbortController().signal
      : AbortSignal.timeout(input.timeoutMs)
  const stop = AbortSignal.any([input.signal, limit])
  for (const line of input.lines) {
    if (input.signal.aborted) return { state: 'cancelled', output: output() }
    if (limit.aborted) return { state: 'timed-out', line, output: output() }
    keep(`$ ${line}\n`)
    const exitCode = await runLine(line, input, stop, keep)
    if (kept !== '' && !kept.endsWith('\n')) keep('\n')
    if (input.signal.aborted) return { state: 'cancelled', output: output() }
    if (limit.aborted) return { state: 'timed-out', line, output: output() }
    if (exitCode !== 0) {
      return {
        state: 'failed',
        line,
        ...(typeof exitCode === 'number' ? { exitCode } : {}),
        output: output(),
      }
    }
  }
  return { state: 'done', output: output() }
}

/** One line's exit code; `null` when a signal ended it or it could not start. */
function runLine(
  line: string,
  input: RunLinesInput,
  stop: AbortSignal,
  keep: (text: string) => void,
): Promise<number | null> {
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    let child: ChildProcess
    try {
      child = windows
        ? spawn(input.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
            cwd: input.cwd,
            env: input.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            windowsVerbatimArguments: true,
          })
        : spawn('/bin/sh', ['-c', line], {
            cwd: input.cwd,
            env: input.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            // Its own process group, so a stop reaches all it starts.
            detached: true,
          })
    } catch (error) {
      keep(`${error instanceof Error ? error.message : String(error)}\n`)
      resolve(null)
      return
    }
    if (child.pid !== undefined) input.onStart?.(child.pid)
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder('utf8')
      stream?.on('data', (chunk: Buffer) => keep(decoder.write(chunk)))
    }
    let ending: Promise<void> | undefined
    const onStop = (): void => {
      ending ??= endTree(child)
    }
    let settled = false
    const finish = (code: number | null): void => {
      if (settled) return
      settled = true
      stop.removeEventListener('abort', onStop)
      child.stdout?.destroy()
      child.stderr?.destroy()
      void (ending ?? Promise.resolve()).then(() => resolve(code))
    }
    child.once('error', (error) => {
      keep(`${error.message}\n`)
      finish(null)
    })
    child.once('close', (code) => finish(code))
    child.once('exit', (code) => {
      setTimeout(() => finish(code), DRAIN_MS)
    })
    if (stop.aborted) onStop()
    else stop.addEventListener('abort', onStop, { once: true })
  })
}
