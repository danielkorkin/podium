/**
 * THE AGENT'S OWN COMMAND SERVERS ONE LAUNCH STARTS ON FIRST USE.
 *
 * Read from this machine's config at each start and put in the launch, never recorded. A launch
 * with no start in hand (an engine wake) has none, so there the agent starts its own as it
 * always did. That is also what every failure here comes down to.
 */
import { type HarnessContext, harnessAdapterFor, type OwnCommandServer } from '@podium/harness'
import { createLogger } from '@podium/logger'
import type { SessionId } from '@podium/model'
import type { AgentToolOffWire } from '@podium/protocol'
import { firstUseStart } from './control/tool-mounts'
import { repoRootOf } from './session-posture'

const log = createLogger('daemon:own-servers')

export async function ownServersOnFirstUse(input: {
  sessionId: SessionId
  harness: string
  context: HarnessContext
  workdir: string
  /** The tools this start goes without. */
  off?: readonly AgentToolOffWire[] | undefined
  /** The names that are to start with every session. */
  withSession?: readonly string[] | undefined
}): Promise<OwnCommandServer[]> {
  const read = harnessAdapterFor(input.harness)?.ownCommandServers
  if (!read || !firstUseStart()) return []
  try {
    const repoRoot = await repoRootOf(input.workdir)
    const servers = await read({
      context: input.context,
      workdir: input.workdir,
      ...(repoRoot ? { repoRoot } : {}),
    })
    return servers.filter(
      ({ name }) =>
        !input.withSession?.includes(name) &&
        !input.off?.some((tool) => tool.kind === 'mcp' && tool.name === name),
    )
  } catch (err) {
    log.warn('could not read the agent config, so its own MCP servers start with the session', {
      err,
      sessionId: input.sessionId,
      harness: input.harness,
    })
    return []
  }
}
