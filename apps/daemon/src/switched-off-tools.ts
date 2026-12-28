/**
 * THE AGENT'S OWN TOOLS ONE LAUNCH STARTS WITHOUT.
 *
 * The server names them for each process start (`toolsOff`, from the `agentTools` settings); a
 * launch with no start in hand (an engine wake, a client, a headless turn) uses the names
 * recorded with the session. Codex refuses to start on a switch for a server its config does not
 * have, and one switch covers every machine, so for such a harness the names are first checked
 * against its config here.
 *
 * A profile names the tools to keep instead (`toolsOnly`). Agents only take names to leave out, so
 * the start turns it into those here, from what this machine's config has, and records them. It
 * decides about the person's own tools; one the project itself sets up stays on.
 */
import {
  type ConfiguredTool,
  type HarnessContext,
  harnessAdapterFor,
  type SwitchedOffTool,
} from '@podium/harness'
import { createLogger } from '@podium/logger'
import type { SessionId } from '@podium/model'
import { repoRootOf } from './session-posture'
import { storedToolsOff } from './session-posture-store'

const log = createLogger('daemon:switched-off-tools')

const same = (a: SwitchedOffTool) => (b: SwitchedOffTool) => a.kind === b.kind && a.name === b.name

/** The person's own tools that are on and that a profile does not keep. */
function outsideProfile(
  known: readonly ConfiguredTool[],
  only: readonly SwitchedOffTool[],
): SwitchedOffTool[] {
  return known
    .filter(
      (tool) =>
        tool.scope === 'global' &&
        tool.enabled &&
        !only.some(same(tool)) &&
        !known.some((other) => other.scope === 'project' && same(tool)(other)),
    )
    .map(({ kind, name }) => ({ kind, name }))
}

export async function switchedOffTools(input: {
  sessionId: SessionId
  harness: string
  context: HarnessContext
  /** The names this start was given; absent, the recorded ones. */
  asked?: readonly SwitchedOffTool[] | undefined
  /** With a profile: the only ones this start keeps. The recorded names already count it. */
  only?: readonly SwitchedOffTool[] | undefined
  workdir?: string
}): Promise<SwitchedOffTool[]> {
  const { only } = input
  const stored =
    input.asked === undefined && only === undefined ? storedToolsOff(input.sessionId) : undefined
  const asked = input.asked ?? stored?.toolsOff ?? []
  if (asked.length === 0 && only === undefined) return []
  const adapter = harnessAdapterFor(input.harness)
  const { switchNeedsKnownName = false } = adapter?.capabilities.agentTools ?? {}
  if (!adapter || (!switchNeedsKnownName && only === undefined)) return [...asked]
  const workdir = input.workdir ?? stored?.workdir
  try {
    const repoRoot = only && workdir ? await repoRootOf(workdir) : undefined
    const known = await adapter.configuredTools({
      context: input.context,
      ...(workdir ? { workdir } : {}),
      ...(repoRoot ? { repoRoot } : {}),
    })
    const off = switchNeedsKnownName ? asked.filter((tool) => known.some(same(tool))) : [...asked]
    if (only === undefined) return off
    return [...off, ...outsideProfile(known, only).filter((tool) => !off.some(same(tool)))]
  } catch (err) {
    // The session starts with those on: a guess could keep it from starting at all.
    log.warn('could not read the agent config, so some switched-off tools stay on', {
      err,
      sessionId: input.sessionId,
      harness: input.harness,
    })
    return switchNeedsKnownName ? [] : [...asked]
  }
}
