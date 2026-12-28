/**
 * THE MCP SERVERS AND PLUGINS A PROFILE CAN HOLD: the workspace's shared servers, and what the
 * person's agents have in every project on the machine shown. A profile goes by name, so one row
 * stands for every agent that has the tool.
 */
import {
  type AgentToolKind,
  type AgentToolSelection,
  type AgentToolsPolicy,
  agentToolSwitchedOn,
} from '@podium/model/browser'
import type { HarnessTools } from '@/features/settings/sections/harness-tools'

export interface ProfileToolRow {
  /** `shared`: a library server, whose `id` is stored; the others are stored by name. */
  readonly kind: 'shared' | AgentToolKind
  readonly id: string
  readonly name: string
  /** The agents on this machine that have it; none for a shared server. */
  readonly agents: readonly string[]
  /** Those of them Podium cannot start without it. */
  readonly always: readonly string[]
  /** An admin switched it off for every project, so no profile can have it on. */
  readonly offEverywhere: boolean
  /** Only the profile names it: this machine does not have it. */
  readonly missing: boolean
}

const listOf = { shared: 'servers', mcp: 'mcp', plugin: 'plugins' } as const

export const profileHas = (
  tools: AgentToolSelection,
  row: Pick<ProfileToolRow, 'kind' | 'id'>,
): boolean => tools[listOf[row.kind]].includes(row.id)

export function withProfileTool(
  tools: AgentToolSelection,
  row: Pick<ProfileToolRow, 'kind' | 'id'>,
  enabled: boolean,
): AgentToolSelection {
  const key = listOf[row.kind]
  const rest = tools[key].filter((id) => id !== row.id)
  return { ...tools, [key]: enabled ? [...rest, row.id].sort() : rest }
}

export function profileToolRows(
  policy: AgentToolsPolicy,
  harnesses: readonly HarnessTools[],
  tools: AgentToolSelection | undefined,
): ProfileToolRow[] {
  const shared = policy.servers.map(
    ({ id, name, enabled }): ProfileToolRow => ({
      kind: 'shared',
      id,
      name,
      agents: [],
      always: [],
      offEverywhere: !enabled,
      missing: false,
    }),
  )
  const own = (['mcp', 'plugin'] as const).flatMap((kind) => {
    const having = new Map<string, HarnessTools[]>()
    for (const harness of harnesses)
      for (const tool of harness.tools)
        if (tool.kind === kind && tool.scope === 'global' && tool.enabled)
          having.set(tool.name, [...(having.get(tool.name) ?? []), harness])
    for (const name of tools?.[listOf[kind]] ?? []) if (!having.has(name)) having.set(name, [])
    return [...having]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([name, found]): ProfileToolRow => ({
          kind,
          id: name,
          name,
          agents: found.map((h) => h.harness),
          always: found
            .filter((h) => (kind === 'mcp' ? h.mcpSwitch : h.pluginSwitch) === 'none')
            .map((h) => h.harness),
          offEverywhere:
            found.length > 0 &&
            found.every((h) => !agentToolSwitchedOn(policy, { harness: h.harness, kind, name })),
          missing: found.length === 0,
        }),
      )
  })
  return [...shared, ...own]
}

/** What a profile starts from when it begins to choose: everything that is on now. */
export function everyProfileTool(rows: readonly ProfileToolRow[]): AgentToolSelection {
  return rows
    .filter((row) => !row.offEverywhere)
    .reduce((tools, row) => withProfileTool(tools, row, true), {
      servers: [],
      mcp: [],
      plugins: [],
    } as AgentToolSelection)
}
