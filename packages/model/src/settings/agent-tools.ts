/**
 * AGENT TOOLS: which MCP servers and plugins a session's agent starts with.
 *
 * INSTANCE tier. Two things live here:
 *
 *  - THE LIBRARY (`servers`): MCP servers defined once in Podium and handed to every agent
 *    that can take them, whatever its provider. Each is on or off everywhere, and a project
 *    may say otherwise (`projects`).
 *  - THE SWITCHES (`switches`): MCP servers and plugins a person already set up in an agent's
 *    own config. Podium never edits those files: a switch only says what one session starts
 *    without. A switch for a project wins over the one for everywhere. `startWithSession` names
 *    the command servers among them that start with every session and not on first use.
 *
 * Written by an admin person, never by an agent acting for one: a `stdio` server is a command
 * every machine runs. A header or variable marked `secret` holds no value here. The value is a
 * sealed server secret under {@link agentToolSecretKey}.
 */
import { z } from 'zod'

/** The server's name in the agent: what every provider accepts unquoted. */
export const AgentToolServerName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lower-case letters, digits and dashes.')

/** A harness id. Not the closed list: settings may name one a newer build ships. */
const HarnessName = z.string().min(1).max(64)

export const AgentToolServerId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9-]+$/)

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
/** A value that is one line: a header or a variable with a line break is a mistake or an attack. */
const oneLine = z
  .string()
  .max(4096)
  .refine((value) => !/[\r\n\0]/.test(value), 'The value must be one line.')

const namedValue = (name: RegExp, wrong: string) =>
  z
    .object({
      name: z.string().min(1).max(128).regex(name, wrong),
      /** Empty for a secret: its value is in the sealed store. */
      value: oneLine.default(''),
      secret: z.boolean().default(false),
    })
    .refine((entry) => !entry.secret || entry.value === '', {
      message: 'A secret value is saved separately, never in the settings.',
    })

export const AgentToolHeader = namedValue(HEADER_NAME, 'That is not a header name.')
export const AgentToolVariable = namedValue(ENV_NAME, 'That is not a variable name.')
export type AgentToolValue = z.infer<typeof AgentToolHeader>

export const AgentToolTransport = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('http'),
    url: z
      .string()
      .url()
      .max(4096)
      .refine((url) => /^https?:\/\//i.test(url), 'The address must start with http or https.')
      .refine((url) => !/^https?:\/\/[^/?#]*@/i.test(url), {
        message: 'Put sign-in details in a secret header, not in the address.',
      }),
    headers: z.array(AgentToolHeader).max(32).default([]),
  }),
  z.object({
    type: z.literal('stdio'),
    command: oneLine.refine((value) => value.trim() !== '', 'Enter a command.'),
    args: z.array(oneLine).max(128).default([]),
    env: z.array(AgentToolVariable).max(64).default([]),
    /** Started with every session. Absent: when the session's agent first uses it. */
    startWithSession: z.boolean().optional(),
  }),
])
export type AgentToolTransport = z.infer<typeof AgentToolTransport>

export const AgentToolServer = z.object({
  /** Stable across a rename: project choices and secrets name it. */
  id: AgentToolServerId,
  name: AgentToolServerName,
  transport: AgentToolTransport,
  /** On in every project that does not say otherwise. */
  enabled: z.boolean().default(true),
  /** The agents it is given to; absent means every agent that can take it. */
  harnesses: z.array(HarnessName).max(32).optional(),
})
export type AgentToolServer = z.infer<typeof AgentToolServer>

/** One project's own answer for a library server. No entry: the server's `enabled`. */
export const AgentToolProjectChoice = z.object({
  serverId: AgentToolServerId,
  repoId: z.string().min(1).max(256),
  enabled: z.boolean(),
})
export type AgentToolProjectChoice = z.infer<typeof AgentToolProjectChoice>

export const AgentToolKind = z.enum(['mcp', 'plugin'])
export type AgentToolKind = z.infer<typeof AgentToolKind>

/** One MCP server or plugin of an agent's own config, as that agent names it. */
export const AgentToolSwitch = z.object({
  harness: HarnessName,
  kind: AgentToolKind,
  name: z.string().min(1).max(256),
  /** Absent: everywhere. */
  repoId: z.string().min(1).max(256).optional(),
  /** `false` starts sessions without it; `true` undoes a switch set for everywhere. */
  enabled: z.boolean(),
})
export type AgentToolSwitch = z.infer<typeof AgentToolSwitch>

/** One command server of an agent's own config that starts with every session. */
export const AgentToolWithSession = z.object({
  harness: HarnessName,
  name: z.string().min(1).max(256),
})
export type AgentToolWithSession = z.infer<typeof AgentToolWithSession>

export const AgentToolsPolicy = z.object({
  servers: z
    .array(AgentToolServer)
    .max(64)
    .refine((servers) => new Set(servers.map((s) => s.name)).size === servers.length, {
      message: 'Two servers have the same name.',
    })
    .refine((servers) => new Set(servers.map((s) => s.id)).size === servers.length, {
      message: 'Two servers have the same id.',
    })
    .default([]),
  projects: z.array(AgentToolProjectChoice).max(4096).default([]),
  switches: z.array(AgentToolSwitch).max(4096).default([]),
  startWithSession: z.array(AgentToolWithSession).max(4096).default([]),
})
export type AgentToolsPolicy = z.infer<typeof AgentToolsPolicy>

export interface AgentToolOff {
  kind: AgentToolKind
  name: string
}

const ToolNames = z.array(z.string().min(1).max(256)).max(512).default([])

/**
 * THE TOOLS A PROFILE KEEPS ON (`SkillProfile.tools`): library servers by id, and by name the MCP
 * servers and plugins a person has in every project, whichever agent has them. It only leaves
 * tools out. What an admin switched off for everywhere stays off, a project's own choice wins over
 * it, and the servers and plugins of a project's own config are not its to decide.
 */
export const AgentToolSelection = z.object({
  servers: z.array(AgentToolServerId).max(64).default([]),
  mcp: ToolNames,
  plugins: ToolNames,
})
export type AgentToolSelection = z.infer<typeof AgentToolSelection>

/** Whether a library server is on for a project (or everywhere, with no project). */
export function agentToolServerEnabled(
  policy: Pick<AgentToolsPolicy, 'projects'>,
  server: Pick<AgentToolServer, 'id' | 'enabled'>,
  repoId?: string,
): boolean {
  const choice =
    repoId === undefined
      ? undefined
      : policy.projects.find((c) => c.serverId === server.id && c.repoId === repoId)
  return choice?.enabled ?? server.enabled
}

/** Whether a natively configured tool is left on: the project's switch, then the general one. */
export function agentToolSwitchedOn(
  policy: Pick<AgentToolsPolicy, 'switches'>,
  tool: { harness: string; kind: AgentToolKind; name: string },
  repoId?: string,
): boolean {
  const same = policy.switches.filter(
    (s) => s.harness === tool.harness && s.kind === tool.kind && s.name === tool.name,
  )
  const own = repoId === undefined ? undefined : same.find((s) => s.repoId === repoId)
  return (own ?? same.find((s) => s.repoId === undefined))?.enabled ?? true
}

/** Whether a session in a project gets a library server, its profile's choice included. */
export function agentToolServerInProfile(
  policy: Pick<AgentToolsPolicy, 'projects'>,
  server: Pick<AgentToolServer, 'id' | 'enabled'>,
  profile: AgentToolSelection | undefined,
  repoId?: string,
): boolean {
  if (!agentToolServerEnabled(policy, server, repoId)) return false
  if (!profile || profile.servers.includes(server.id)) return true
  return (
    repoId !== undefined &&
    policy.projects.some((c) => c.serverId === server.id && c.repoId === repoId && c.enabled)
  )
}

/**
 * What one session's agent starts with: the library servers it gets, its own tools it loses and,
 * with a profile, the only ones it keeps. Which others there are, only its machine knows.
 */
export function resolveAgentTools(
  policy: AgentToolsPolicy,
  session: { harness: string; repoId?: string; profile?: AgentToolSelection | undefined },
): { servers: AgentToolServer[]; off: AgentToolOff[]; only?: AgentToolOff[] } {
  const { profile } = session
  const servers = policy.servers.filter(
    (server) =>
      (server.harnesses === undefined || server.harnesses.includes(session.harness)) &&
      agentToolServerInProfile(policy, server, profile, session.repoId),
  )
  const off = new Map<string, AgentToolOff>()
  for (const { harness, kind, name } of policy.switches) {
    if (harness !== session.harness) continue
    if (agentToolSwitchedOn(policy, { harness, kind, name }, session.repoId)) continue
    off.set(`${kind}:${name}`, { kind, name })
  }
  if (!profile) return { servers, off: [...off.values()] }
  const only = new Map<string, AgentToolOff>()
  const keep = (kind: AgentToolKind, name: string) => only.set(`${kind}:${name}`, { kind, name })
  for (const name of profile.mcp) keep('mcp', name)
  for (const name of profile.plugins) keep('plugin', name)
  for (const s of policy.switches)
    if (s.enabled && s.harness === session.harness && s.repoId && s.repoId === session.repoId)
      keep(s.kind, s.name)
  return { servers, off: [...off.values()], only: [...only.values()] }
}

/** The policy with one project's answer for a library server set, or dropped (`undefined`). */
export function withAgentToolProjectChoice(
  policy: AgentToolsPolicy,
  serverId: string,
  repoId: string,
  enabled: boolean | undefined,
): AgentToolProjectChoice[] {
  const rest = policy.projects.filter((c) => c.serverId !== serverId || c.repoId !== repoId)
  return enabled === undefined ? rest : [...rest, { serverId, repoId, enabled }]
}

/** The policy's switches with one set, or dropped (`undefined`). */
export function withAgentToolSwitch(
  policy: AgentToolsPolicy,
  tool: Pick<AgentToolSwitch, 'harness' | 'kind' | 'name' | 'repoId'>,
  enabled: boolean | undefined,
): AgentToolSwitch[] {
  const rest = policy.switches.filter(
    (s) =>
      s.harness !== tool.harness ||
      s.kind !== tool.kind ||
      s.name !== tool.name ||
      s.repoId !== tool.repoId,
  )
  if (enabled === undefined) return rest
  const { harness, kind, name, repoId } = tool
  return [...rest, { harness, kind, name, ...(repoId !== undefined ? { repoId } : {}), enabled }]
}

/** The policy's `startWithSession` with one server in it, or out of it. */
export function withAgentToolStart(
  policy: Pick<AgentToolsPolicy, 'startWithSession'>,
  { harness, name }: AgentToolWithSession,
  withSession: boolean,
): AgentToolWithSession[] {
  const rest = policy.startWithSession.filter((s) => s.harness !== harness || s.name !== name)
  return withSession ? [...rest, { harness, name }] : rest
}

// ---- secrets ----

const AGENT_TOOL_SECRET_PREFIX = 'agentTools.'
const AGENT_TOOL_SECRET_KEY = /^agentTools\.[A-Za-z0-9-]{1,64}\.[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/

/** The sealed secret holding one library server's header or variable value. */
export const AgentToolSecretKey = z.string().max(204).regex(AGENT_TOOL_SECRET_KEY)

export const agentToolSecretKey = (serverId: string, name: string): string =>
  `${AGENT_TOOL_SECRET_PREFIX}${serverId}.${name}`

export const isAgentToolSecretKey = (key: string): boolean => AGENT_TOOL_SECRET_KEY.test(key)

/** The header or variable names of a server whose values are secrets. */
export function agentToolSecretNames(transport: AgentToolTransport): string[] {
  const entries = transport.type === 'http' ? transport.headers : transport.env
  return entries.filter((entry) => entry.secret).map((entry) => entry.name)
}
