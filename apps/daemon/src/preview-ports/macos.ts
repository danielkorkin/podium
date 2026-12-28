import { type ExecFileException, execFile } from 'node:child_process'
import { basename } from 'node:path'
import type { Listener, PortProbe, ProcessDetail, ProcessRow } from './snapshot'

/** The system's own tools: a Homebrew one earlier on PATH may read other flags. */
const LSOF = '/usr/sbin/lsof'
const PS = '/bin/ps'
const TIMEOUT_MS = 10_000

/** Runs a tool. `lsof` and `ps` exit 1 when a named process ended or nothing matched. */
type RunTool = (file: string, args: readonly string[]) => Promise<string>

const runTool: RunTool = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: TIMEOUT_MS,
        maxBuffer: 32 * 1024 * 1024,
        // Without a UTF-8 locale lsof prints a folder name's letters as `\xc3`.
        env: { LC_ALL: 'en_US.UTF-8' },
      },
      (error: ExecFileException | null, stdout) => {
        if (error && !(error.code === 1 && !error.killed)) reject(error)
        else resolve(stdout)
      },
    )
  })

/** `lsof -F pftn`: one field a line, a process's files after its `p` line. */
export function parseLsofListeners(output: string): Listener[] {
  const found: Listener[] = []
  let pid = 0
  let family = ''
  for (const line of output.split('\n')) {
    const value = line.slice(1)
    if (line[0] === 'p') pid = Number(value)
    else if (line[0] === 't') family = value
    else if (line[0] === 'n') {
      const match = /^(.*):(\d+)$/.exec(value)
      if (!match) continue
      const [, host = '', port] = match
      const wildcard = family === 'IPv6' ? '::' : '0.0.0.0'
      const address = host === '*' ? wildcard : host.replace(/^\[(.*)\]$/, '$1')
      found.push({ pid, port: Number(port), address: address.replace(/^::ffff:(?=\d+\.)/i, '') })
    }
  }
  return found
}

export function parseLsofFolders(output: string): Map<number, string> {
  const folders = new Map<number, string>()
  let pid = 0
  for (const line of output.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1))
    else if (line[0] === 'n') folders.set(pid, line.slice(1))
  }
  return folders
}

const perProcess = (output: string, wanted: ReadonlySet<number>): Map<number, string> =>
  new Map(
    output.split('\n').flatMap((line) => {
      const match = /^\s*(\d+)\s(.*)$/.exec(line)
      const pid = Number(match?.[1])
      return match && wanted.has(pid) ? [[pid, match[2] ?? ''] as const] : []
    }),
  )

/** The environment `ps -E` appends to a command, each entry after a space. */
function environmentValue(text: string, name: string): string | undefined {
  const at = text.lastIndexOf(` ${name}=`)
  if (at < 0) return undefined
  // A value may hold spaces: it ends where the next variable starts.
  return text.slice(at + name.length + 2).split(/ (?=[A-Za-z_]\w*=)/)[0]
}

export function macosPortProbe(run: RunTool = runTool): PortProbe {
  return {
    async listeners() {
      return parseLsofListeners(await run(LSOF, ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpftn']))
    },
    async processes() {
      const output = await run(PS, ['-axww', '-o', 'pid=,ppid=,comm='])
      return output.split('\n').flatMap((line): ProcessRow[] => {
        const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
        return match
          ? [{ pid: Number(match[1]), ppid: Number(match[2]), name: basename(match[3] ?? '') }]
          : []
      })
    },
    async describe(pids) {
      if (pids.length === 0) return new Map()
      const wanted = new Set(pids)
      // Every process, though few are wanted: `ps -p` with a list takes 200 ms however short it
      // is, and all of them take 75 ms (130 ms with environments), measured on macOS 26.5.
      const [commands, environments, folders] = await Promise.all([
        run(PS, ['-axww', '-o', 'pid=,command=']).then((text) => perProcess(text, wanted)),
        // macOS leaves the environment out for its own protected programs, such as /bin/sleep.
        run(PS, ['-E', '-axww', '-o', 'pid=,command=']).then((text) => perProcess(text, wanted)),
        run(LSOF, ['-nP', '-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn']).then(parseLsofFolders),
      ])
      return new Map(
        [...commands].map(([pid, command]): [number, ProcessDetail] => {
          const cwd = folders.get(pid)
          // Only what follows the command itself is environment.
          const environment = (environments.get(pid) ?? '').slice(command.length)
          const sessionId = environmentValue(environment, 'PODIUM_SESSION_ID')
          const debugOptions = ['NODE_OPTIONS', 'BUN_INSPECT']
            .flatMap((name) => {
              const value = environmentValue(environment, name)
              return value ? [`${name}=${value}`] : []
            })
            .join(' ')
          return [
            pid,
            {
              command,
              ...(cwd ? { cwd } : {}),
              ...(sessionId ? { sessionId } : {}),
              ...(debugOptions ? { debugOptions } : {}),
            },
          ]
        }),
      )
    },
  }
}
