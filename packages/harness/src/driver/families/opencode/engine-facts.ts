// packages/harness/src/driver/families/opencode/engine-facts.ts
//
// THE OPENCODE ENGINE'S FACTS (1.5, spec §5; handed sections per POD-4494).
// Same rule as ../codex/engine-facts.ts, with one extra row: this protocol
// has TWO speakers — opencode 1.x's server and 2.x's — so the facts come in
// two flavors. The v1 flavor reads off the HANDED sections' server; the v2
// flavor reads the handed sections' `serverAlternatives` entry (spawn stem,
// label token) and declares 2.x's own facts beside it. Either way the engine host takes facts,
// never names — and neither flavor fetches the registry by name.
//
// That is also the spec's genericity test in miniature: the same engine host
// drives both speakers with no edits, differing only in the facts object.

import type { HarnessAgent } from '@podium/model'
import { type AgentManifest, declaredValue } from '../../../manifest.js'

/**
 * The harness kind both flavors' facts are read for, as a VALUE for the
 * composition root (same shape as `claudeSdkHarnessKind`): the daemon hands
 * `opencodeFlavor`/`opencode2Flavor` the sections of THIS adapter without
 * writing the name itself — identifiers may flow as values, literals may not
 * (vendor lint).
 */
export const opencodeHarnessKind = 'opencode' as const

/** One speaker of the opencode HTTP protocol. */
export interface OpencodeEngineFlavor {
  driverId: 'opencode-server' | 'opencode2-server'
  /** Value passed as the engine child's harness identity (env composition). */
  harnessKind: HarnessAgent
  /** Bare executable name, resolved to a path by the supervisor's inventory. */
  executableName: string
  /** `runtime.server.spawn` stem with the resolved executable and the
   *  daemon-picked port substituted. */
  serveArgs: (executable: string, port: number) => string[]
  /** The account name the driver authenticates as. Constant because it is not
   *  a secret and not a principal — the password is the credential. */
  username: string
  healthPath: string
  /** Env vars that override the stored login and must not reach the child. */
  stripEnv: readonly string[]
  /** `podium-<token>-<sessionId>`: the scope label, from the client-terminal
   *  section's label token. */
  scopeToken: string
  /** The binding-journal namespace: durable metadata, keyed per flavor. */
  journalNamespace: string
  /** The attach-target kind for the stock client terminal. */
  attachKind: string
  /** Flags this speaker's server and its attached terminal run with. */
  extraEnv(): Record<string, string>
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`opencode adapter does not declare ${what}`)
  return value
}

const DAEMON_PORT = '<daemon-picked>'

function serveArgsFromStem(stem: readonly string[]) {
  return (executable: string, port: number): string[] =>
    stem.map((token, i) => {
      if (i === 0) return executable
      return token === DAEMON_PORT ? String(port) : token
    })
}

/** The stable speaker, read off the HANDED adapter sections. */
export function opencodeFlavor(
  sections: Pick<AgentManifest, 'kind' | 'runtime' | 'inventory'>,
): OpencodeEngineFlavor {
  const server = required(declaredValue(sections.runtime.server), 'runtime.server')
  const clientTerminal = required(
    declaredValue(server.clientTerminal),
    'runtime.server.clientTerminal',
  )
  return {
    driverId: 'opencode-server',
    harnessKind: sections.kind,
    executableName:
      sections.inventory.executable.names[0] ??
      required(server.spawn[0], 'runtime.server.spawn[0]'),
    serveArgs: serveArgsFromStem(server.spawn),
    username: 'podium',
    healthPath: '/global/health',
    stripEnv: sections.inventory.foreignCredentialEnv,
    scopeToken: clientTerminal.labelToken,
    journalNamespace: 'opencode-servers',
    attachKind: 'opencode',
    extraEnv: () => ({}),
  }
}

/** The 2.x speaker, off the HANDED sections' `serverAlternatives` entry. */
export function opencode2Flavor(
  sections: Pick<AgentManifest, 'kind' | 'runtime' | 'inventory'>,
): OpencodeEngineFlavor {
  const alternative = sections.runtime.serverAlternatives?.find(
    (server) => server.driverId === 'opencode2-server',
  )
  if (!alternative) throw new Error("opencode adapter declares no 'opencode2-server' alternative")
  const clientTerminal = required(
    declaredValue(alternative.clientTerminal),
    'runtime.serverAlternatives[0].clientTerminal',
  )
  const [executable] = alternative.spawn
  return {
    driverId: 'opencode2-server',
    harnessKind: sections.kind,
    executableName: required(executable, 'serverAlternatives[0].spawn[0]'),
    serveArgs: serveArgsFromStem(alternative.spawn),
    // 2.x takes no other name: it ignores OPENCODE_SERVER_USERNAME (2.6.7).
    username: 'opencode',
    healthPath: '/api/info',
    stripEnv: sections.inventory.foreignCredentialEnv,
    scopeToken: clientTerminal.labelToken,
    journalNamespace: 'opencode2-servers',
    attachKind: 'opencode',
    // A server that updated itself could leave the versions this driver speaks.
    extraEnv: () => ({ OPENCODE_DISABLE_AUTOUPDATE: '1' }),
  }
}
