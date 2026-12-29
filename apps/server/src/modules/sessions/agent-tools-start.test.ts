/**
 * THE SHARED MCP SERVERS AND SWITCHED-OFF TOOLS AT A SESSION START, through the composed server:
 * the start material carries them with their secrets, and nothing that is stored does.
 */
import { AgentToolsPolicy, agentToolSecretKey, firstAdminMemberId } from '@podium/model'
import { afterEach, describe, expect, it } from 'vitest'
import { seedRows } from '../../test-support/seed-rows'
import { completeRun, nextRunCommand } from '../../test-support/session-run'
import { startToolsFor } from './agent-tools-start'
import { disposeOracles, makeOracle, type Oracle } from './oracle-support'

afterEach(() => disposeOracles())

const SECRET = 'a-shared-server-secret'
const POLICY = {
  servers: [
    {
      id: 'one',
      name: 'docs',
      transport: {
        type: 'http',
        url: 'https://mcp.example.test/',
        headers: [
          { name: 'x-api-key', secret: true },
          { name: 'x-region', value: 'west' },
        ],
      },
    },
    {
      id: 'two',
      name: 'files',
      transport: { type: 'stdio', command: 'npx', startWithSession: true },
      enabled: false,
    },
  ],
  switches: [{ harness: 'claude-code', kind: 'plugin', name: 'p@m', enabled: false }],
}

async function setPolicy(o: Oracle, policy: object) {
  await seedRows(o.store, async () => {
    await o.store.settings.setSettings({
      ...(await o.store.settings.getSettings()),
      agentTools: AgentToolsPolicy.parse(policy),
    })
  })
}
const setSecret = (o: Oracle) =>
  o.store.secrets.set(agentToolSecretKey('one', 'x-api-key'), SECRET, new Date().toISOString())

async function start(o: Oracle, agentKind: 'claude-code' | 'cursor' = 'claude-code') {
  const { sessionId } = await o.call.sessions.create({ agentKind, cwd: '/p' })
  const command = await nextRunCommand(o.daemon, sessionId)
  const { material } = await completeRun(o.reg, o.machineId, o.daemon, command)
  return { material, row: await o.store.machineCommands.get(command.id) }
}

describe('agent tools at a session start', () => {
  it('the start material carries them, for every agent, and no stored command does', async () => {
    const o = await makeOracle({ runSessionRuns: false })
    await setPolicy(o, POLICY)
    await setSecret(o)
    const docs = {
      type: 'http',
      name: 'docs',
      url: 'https://mcp.example.test/',
      headers: { 'x-api-key': SECRET, 'x-region': 'west' },
    }
    const claude = await start(o)
    expect(claude.material.sharedMcpServers).toEqual([docs])
    expect(claude.material.toolsOff).toEqual([{ kind: 'plugin', name: 'p@m' }])
    expect(`${claude.row?.bodyJson}${claude.row?.resultJson}`).not.toContain(SECRET)
    // An agent that takes no Podium mount still gets the person's servers.
    const cursor = await start(o, 'cursor')
    expect(cursor.material.sharedMcpServers).toEqual([docs])
    expect(cursor.material.toolsOff ?? []).toEqual([])
  })

  it('names the agent’s own servers that start with every session, and only that agent’s', async () => {
    const o = await makeOracle({ runSessionRuns: false })
    await setPolicy(o, { startWithSession: [{ harness: 'claude-code', name: 'files' }] })
    expect((await start(o)).material.ownServersWithSession).toEqual(['files'])
    expect((await start(o, 'cursor')).material.ownServersWithSession).toBeUndefined()
  })

  it('a server whose secret is not saved is left out; the start goes on', async () => {
    const o = await makeOracle({ runSessionRuns: false })
    await setPolicy(o, POLICY)
    const { material } = await start(o)
    expect(material.ok).toBe(true)
    expect(material.sharedMcpServers ?? []).toEqual([])
  })

  it('a project’s own choices count for its folder, and a shell gets nothing', async () => {
    const o = await makeOracle()
    await seedRows(o.store, async () => {
      await o.store.repos.addRepo('/repo', o.machineId)
    })
    const repoId = (await o.store.repos.repoIdResolver())('/repo', o.machineId)
    if (!repoId) throw new Error('no repo id')
    await setPolicy(o, {
      ...POLICY,
      projects: [
        { serverId: 'one', repoId, enabled: false },
        { serverId: 'two', repoId, enabled: true },
      ],
      switches: [...POLICY.switches, { ...POLICY.switches[0], repoId, enabled: true }],
    })
    await setSecret(o)
    const at = (cwd: string, agentKind: 'claude-code' | 'shell' = 'claude-code') =>
      startToolsFor(o.store, { agentKind, cwd, machineId: o.machineId }).then((tools) => [
        tools.sharedMcpServers.map((server) => server.name),
        tools.toolsOff.length,
      ])
    expect(await at('/repo/src')).toEqual([['files'], 0])
    const inRepo = { agentKind: 'claude-code', cwd: '/repo', machineId: o.machineId } as const
    expect((await startToolsFor(o.store, inRepo)).sharedMcpServers).toMatchObject([
      { name: 'files', command: 'npx', startWithSession: true },
    ])
    expect(await at('/elsewhere')).toEqual([['docs'], 1])
    expect(await at('/repo', 'shell')).toEqual([[], 0])
  })

  it('the owner’s profile narrows them: the project’s own, else the default', async () => {
    const o = await makeOracle()
    const owner = firstAdminMemberId()
    await seedRows(o.store, async () => {
      await o.store.repos.addRepo('/repo', o.machineId)
    })
    const repoId = (await o.store.repos.repoIdResolver())('/repo', o.machineId)
    if (!repoId) throw new Error('no repo id')
    await setPolicy(o, POLICY)
    await setSecret(o)
    const tools = (servers: string[], mcp: string[]) => ({ servers, mcp, plugins: [] })
    const saved = {
      profiles: [
        { id: 'web', name: 'Web', skills: [], tools: tools(['one', 'two'], ['browser']) },
        { id: 'quiet', name: 'Quiet', skills: [], tools: tools([], []) },
      ],
      defaultProfileId: 'quiet',
      projects: [{ repoId, profileId: 'web', rules: [] }],
    }
    await seedRows(o.store, async () => {
      for (const [key, value] of Object.entries(saved))
        await o.store.settings.userPreferences.set(
          owner,
          `skills.${key}`,
          value,
          new Date().toISOString(),
        )
    })
    const at = async (cwd: string, ownerUserId?: typeof owner) => {
      const found = await startToolsFor(o.store, {
        agentKind: 'claude-code',
        cwd,
        machineId: o.machineId,
        ...(ownerUserId ? { ownerUserId } : {}),
      })
      return { ...found, sharedMcpServers: found.sharedMcpServers.map((server) => server.name) }
    }
    const toolsOff = [{ kind: 'plugin', name: 'p@m' }]
    // 'two' is off for every project, so the profile that lists it does not start it.
    expect(await at('/repo', owner)).toEqual({
      sharedMcpServers: ['docs'],
      toolsOff,
      toolsOnly: [{ kind: 'mcp', name: 'browser' }],
    })
    expect(await at('/elsewhere', owner)).toEqual({ sharedMcpServers: [], toolsOff, toolsOnly: [] })
    expect(await at('/repo')).toEqual({ sharedMcpServers: ['docs'], toolsOff })
  })

  it('the secret is listed by presence only, sealed at rest, and goes when it is cleared', async () => {
    const o = await makeOracle()
    await setSecret(o)
    const key = agentToolSecretKey('one', 'x-api-key')
    const listed = (await o.store.secrets.presence()).filter((row) => row.key === key)
    expect(listed).toHaveLength(1)
    expect(JSON.stringify(listed)).not.toContain(SECRET)
    expect(await o.store.secrets.get(key)).toBe(SECRET)
    await o.store.secrets.clear(key)
    expect((await o.store.secrets.presence()).some((row) => row.key === key)).toBe(false)
  })
})
