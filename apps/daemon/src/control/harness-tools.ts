/**
 * `harness.tools`: the MCP servers and plugins each installed agent is already set up with, for
 * the settings page. Names and on/off only; what a config holds beside them never leaves the
 * adapter that read it. Read under each agent's own account home, as its sessions are.
 */
import { harnessAdapterFor } from '@podium/harness'
import { BUILTIN_HARNESS_KINDS, type BuiltinHarnessKind } from '@podium/model'
import { MACHINE_QUERY_KINDS, type QueryAnswer } from '@podium/protocol'
import { registerQueryKind } from '../machine-queries/kinds'
import { driverHarnessContextFrom } from '../session-harness-context'
import { repoRootOf } from '../session-posture'
import type { DaemonContext } from './context'
import { firstUseStart } from './tool-mounts'

const MAX_TOOLS = 1024

registerQueryKind(MACHINE_QUERY_KINDS.harnessTools, async (request, ctx) =>
  ctx.harnessTools ? await ctx.harnessTools(request.cwd) : { harnesses: [] },
)

/** What the daemon binds as {@link QueryRunContext.harnessTools}. */
export async function readHarnessTools(
  ctx: DaemonContext,
  cwd: string | undefined,
): Promise<QueryAnswer<typeof MACHINE_QUERY_KINDS.harnessTools>> {
  const snapshot = await ctx.harnessRuntime?.current()
  if (!snapshot) return { harnesses: [] }
  const installs = snapshot
  const repoRoot = cwd ? await repoRootOf(cwd) : undefined
  const installed = BUILTIN_HARNESS_KINDS.filter(
    (kind) => snapshot.executables.has(kind) || snapshot.managed?.has(kind),
  )
  const harnesses = await Promise.all(
    installed.flatMap((harness) => {
      const adapter = harnessAdapterFor(harness)
      return adapter ? [readOne(harness, adapter)] : []
    }),
  )
  return { harnesses }

  async function readOne(
    harness: BuiltinHarnessKind,
    adapter: NonNullable<ReturnType<typeof harnessAdapterFor>>,
  ) {
    const { mcpSwitch, pluginSwitch, note } = adapter.capabilities.agentTools
    const facts = { harness, mcpSwitch, pluginSwitch, ...(note ? { note } : {}) }
    try {
      const input = {
        context: driverHarnessContextFrom(ctx, installs, harness, undefined),
        ...(cwd ? { workdir: cwd } : {}),
        ...(repoRoot ? { repoRoot } : {}),
      }
      const tools = await adapter.configuredTools(input)
      // The same read a start makes, so the page offers the choice only where it counts.
      const own = firstUseStart()
        ? await adapter.ownCommandServers?.(input).catch(() => [])
        : undefined
      const onFirstUse = new Set(own?.map((server) => server.name))
      const named = tools
        .filter((tool) => tool.name !== '' && tool.name.length <= 256)
        .map((tool) =>
          tool.kind === 'mcp' && onFirstUse.has(tool.name) ? { ...tool, onFirstUse: true } : tool,
        )
      return { ...facts, tools: named.slice(0, MAX_TOOLS) }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { ...facts, tools: [], error: reason.slice(0, 500) }
    }
  }
}
