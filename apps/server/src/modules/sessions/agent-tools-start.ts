/**
 * THE TOOLS ONE PROCESS START GETS FROM THE `agentTools` SETTINGS AND ITS OWNER'S PROFILE: the
 * workspace's shared MCP servers, with their secrets filled in, and the agent's own servers and
 * plugins it starts without. Read again for every start and resume, so a change counts from the next start.
 *
 * The answer travels only in the start material: a secret is never in a machine command, never
 * stored on a machine and never logged.
 */
import { createLogger } from '@podium/logger'
import {
  type AgentKind,
  type AgentToolServer,
  agentToolSecretKey,
  asRepoId,
  type IssueId,
  type MachineId,
  projectSkills,
  resolveAgentTools,
  type UserId,
} from '@podium/model'
import { type AgentToolOffWire, SharedMcpServer } from '@podium/protocol'
import type { SessionStore } from '../../store'

const log = createLogger('server:agent-tools')

export interface StartTools {
  sharedMcpServers: SharedMcpServer[]
  toolsOff: AgentToolOffWire[]
  toolsOnly?: AgentToolOffWire[]
  /** The agent's own command servers that do not wait for their first use. */
  ownServersWithSession?: string[]
}

export async function startToolsFor(
  store: Pick<SessionStore, 'settings' | 'secrets' | 'repos' | 'issues'>,
  start: {
    agentKind: AgentKind
    cwd: string
    machineId?: MachineId
    issueId?: IssueId
    /** Whose profile counts; without one, only the workspace's settings do. */
    ownerUserId?: UserId
  },
): Promise<StartTools> {
  const none: StartTools = { sharedMcpServers: [], toolsOff: [] }
  if (start.agentKind === 'shell') return none
  const { agentTools: policy, skills } = start.ownerUserId
    ? await store.settings.getSettingsFor(start.ownerUserId)
    : { ...(await store.settings.getSettings()), skills: undefined }
  // Most workspaces set nothing: nothing else is read for them.
  const mayHaveProfile = skills?.profiles.some((profile) => profile.tools) === true
  const ownServersWithSession = policy.startWithSession
    .filter((server) => server.harness === start.agentKind)
    .map((server) => server.name)
  const always = ownServersWithSession.length > 0 ? { ownServersWithSession } : {}
  if (policy.servers.length === 0 && policy.switches.length === 0 && !mayHaveProfile)
    return { ...none, ...always }
  const repoId = await repoOf(store, start)
  const profile =
    skills && projectSkills(skills, repoId === undefined ? undefined : asRepoId(repoId)).profile
  const { servers, off, only } = resolveAgentTools(policy, {
    harness: start.agentKind,
    ...(repoId ? { repoId } : {}),
    profile: profile?.tools,
  })
  const sharedMcpServers: SharedMcpServer[] = []
  for (const server of servers) {
    const filled = await withSecrets(store, server)
    if (filled) sharedMcpServers.push(filled)
  }
  return { sharedMcpServers, toolsOff: off, ...(only ? { toolsOnly: only } : {}), ...always }
}

/** The project a start belongs to: its task's, else the repository its folder is in. */
async function repoOf(
  store: Pick<SessionStore, 'repos' | 'issues'>,
  start: { cwd: string; machineId?: MachineId; issueId?: IssueId },
): Promise<string | undefined> {
  const issue = start.issueId ? await store.issues.getIssue(start.issueId) : null
  if (issue?.repoId) return issue.repoId
  return (await store.repos.repoIdResolver())(start.cwd, start.machineId) ?? undefined
}

/**
 * A server with its secret values. One whose secret is not saved (or cannot be opened) is left
 * out, not started half signed in; the settings page shows the missing value.
 */
async function withSecrets(
  store: Pick<SessionStore, 'secrets'>,
  server: AgentToolServer,
): Promise<SharedMcpServer | undefined> {
  const { transport } = server
  const values: Record<string, string> = {}
  for (const entry of transport.type === 'http' ? transport.headers : transport.env) {
    if (!entry.secret) {
      values[entry.name] = entry.value
      continue
    }
    const secret = await store.secrets
      .get(agentToolSecretKey(server.id, entry.name))
      .catch((err: unknown) => {
        log.warn('could not open a shared MCP server secret', { err, server: server.name })
        return undefined
      })
    if (!secret) {
      log.warn('a shared MCP server is left out: one of its secrets is not saved', {
        server: server.name,
        missing: entry.name,
      })
      return undefined
    }
    values[entry.name] = secret
  }
  return SharedMcpServer.parse(
    transport.type === 'http'
      ? { type: 'http', name: server.name, url: transport.url, headers: values }
      : {
          type: 'stdio',
          name: server.name,
          command: transport.command,
          args: transport.args,
          env: values,
          ...(transport.startWithSession ? { startWithSession: true } : {}),
        },
  )
}
