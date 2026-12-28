/** What this daemon knows about its own processes and its sessions, for `attribute.ts`. */
import { AGENT_MANIFESTS } from '@podium/harness'
import { asSessionId, type SessionId } from '@podium/model'
import type { DaemonContext } from '../control/context'
import type { HeldSessionRecord } from '../db'
import type { PodiumProcesses, SessionHint } from './attribute'

interface Sessions {
  readonly bindings: readonly {
    readonly sessionId: SessionId
    readonly harness: string
    readonly workdir: string
    readonly process: { readonly pid?: number; readonly scopeUnit?: string }
  }[]
  readonly held: readonly Pick<
    HeldSessionRecord,
    'sessionId' | 'durableLabel' | 'agentKind' | 'cwd'
  >[]
}

/** Cursor's other name, `agent`, is left out: a person's own program can be called that. */
const AGENT_PROGRAMS: ReadonlySet<string> = new Set(
  Object.values(AGENT_MANIFESTS)
    .flatMap(({ inventory }) => inventory.executable.names)
    .filter((name) => name !== 'agent'),
)

/** The server's port when its address is this computer's own. */
export function localServerPort(serverUrl: string): number | undefined {
  try {
    const { hostname, port, protocol } = new URL(serverUrl)
    if (!/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/.test(hostname)) return undefined
    return port ? Number(port) : /^(https|wss):$/.test(protocol) ? 443 : 80
  } catch {
    return undefined
  }
}

export function podiumProcesses(
  ctx: Pick<DaemonContext, 'sessions' | 'durableLabelFor'>,
  input: Sessions & { readonly serverUrl: string },
): PodiumProcesses {
  const bindings = new Map(input.bindings.map((binding) => [String(binding.sessionId), binding]))
  const rows = new Map(input.held.map((row) => [row.sessionId, row]))
  const sessions = [...new Set([...bindings.keys(), ...rows.keys()])].map((id): SessionHint => {
    const sessionId = asSessionId(id)
    const binding = bindings.get(id)
    const row = rows.get(id)
    const live = ctx.sessions.get(sessionId)
    const { pid, scopeUnit } = binding?.process ?? {}
    return {
      sessionId: id,
      agent: (binding?.harness ?? row?.agentKind) !== 'shell',
      labels: [
        ...new Set(
          [
            ctx.durableLabelFor(sessionId),
            row?.durableLabel,
            live?.label,
            live?.engine?.label,
            live?.clientLabel,
          ].flatMap((label) => label || []),
        ),
      ],
      ...(pid ? { pid } : {}),
      ...(scopeUnit ? { scopeUnit } : {}),
    }
  })
  const serverPort = localServerPort(input.serverUrl)
  return {
    // Podium's supervisor also runs the server; any other parent is not Podium's.
    pids: [process.pid, ...(process.env.PODIUM_UNDER_PARENT === '1' ? [process.ppid] : [])],
    ports: new Set(serverPort === undefined ? [] : [serverPort]),
    agentPrograms: AGENT_PROGRAMS,
    sessions,
  }
}

/** The checkout each session is grouped under, or the folder it was started in. */
export function sessionFolders(
  ctx: Pick<DaemonContext, 'sessionCwdTracker'>,
  { bindings, held }: Sessions,
): Map<string, string> {
  const folders = new Map([
    ...bindings.map(({ sessionId, workdir }) => [String(sessionId), workdir] as const),
    ...held.map(({ sessionId, cwd }) => [sessionId, cwd] as const),
  ])
  for (const id of folders.keys()) {
    const root = ctx.sessionCwdTracker.root(asSessionId(id))
    if (root) folders.set(id, root)
  }
  return folders
}
