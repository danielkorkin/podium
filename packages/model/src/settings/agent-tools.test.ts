import { describe, expect, it } from 'vitest'
import {
  AgentToolSelection,
  AgentToolServer,
  AgentToolsPolicy,
  agentToolSecretKey,
  agentToolSecretNames,
  agentToolServerEnabled,
  agentToolSwitchedOn,
  isAgentToolSecretKey,
  resolveAgentTools,
  withAgentToolProjectChoice,
  withAgentToolSwitch,
} from './agent-tools'

const docs = {
  id: 'one',
  name: 'docs',
  transport: { type: 'http' as const, url: 'https://mcp.example.test/' },
}
const files = {
  id: 'two',
  name: 'files',
  transport: { type: 'stdio' as const, command: 'npx' },
  enabled: false,
  harnesses: ['codex', 'pi'],
}
const policy = (extra: object = {}) => AgentToolsPolicy.parse({ servers: [docs, files], ...extra })
const names = (p: AgentToolsPolicy, harness: string, repoId?: string) =>
  resolveAgentTools(p, { harness, ...(repoId ? { repoId } : {}) }).servers.map((s) => s.name)

describe('agent tools', () => {
  it('a project’s answer wins over the general one, both ways, and only there', () => {
    let p = policy()
    expect(names(p, 'codex', 'r')).toEqual(['docs'])
    p = { ...p, projects: withAgentToolProjectChoice(p, 'one', 'r', false) }
    p = { ...p, projects: withAgentToolProjectChoice(p, 'two', 'r', true) }
    expect(names(p, 'codex', 'r')).toEqual(['files'])
    expect(names(p, 'codex', 'other')).toEqual(['docs'])
    expect(names(p, 'codex')).toEqual(['docs'])
    p = { ...p, projects: withAgentToolProjectChoice(p, 'one', 'r', undefined) }
    expect(agentToolServerEnabled(p, { id: 'one', enabled: true }, 'r')).toBe(true)
  })

  it('a server named for some agents reaches only those', () => {
    const p = policy({ projects: [{ serverId: 'two', repoId: 'r', enabled: true }] })
    expect(names(p, 'pi', 'r')).toEqual(['docs', 'files'])
    expect(names(p, 'grok', 'r')).toEqual(['docs'])
  })

  it('a switch is one agent’s: off everywhere, on again for a project', () => {
    const tool = { harness: 'codex', kind: 'mcp' as const, name: 'own' }
    let p = policy()
    p = { ...p, switches: withAgentToolSwitch(p, tool, false) }
    expect(resolveAgentTools(p, { harness: 'codex' }).off).toEqual([{ kind: 'mcp', name: 'own' }])
    expect(resolveAgentTools(p, { harness: 'pi' }).off).toEqual([])
    expect(agentToolSwitchedOn(p, { ...tool, kind: 'plugin' })).toBe(true)
    p = { ...p, switches: withAgentToolSwitch(p, { ...tool, repoId: 'r' }, true) }
    expect(resolveAgentTools(p, { harness: 'codex', repoId: 'r' }).off).toEqual([])
    expect(resolveAgentTools(p, { harness: 'codex', repoId: 'x' }).off).toHaveLength(1)
    p = { ...p, switches: withAgentToolSwitch(p, tool, undefined) }
    expect(p.switches).toEqual([{ ...tool, repoId: 'r', enabled: true }])
  })

  it('a profile leaves out what it does not list, and turns nothing on', () => {
    const own = { harness: 'codex', kind: 'mcp' as const, name: 'own' }
    let p = policy()
    p = { ...p, switches: withAgentToolSwitch(p, own, false) }
    const at = (profile: object | undefined, repoId?: string) => {
      const found = resolveAgentTools(p, {
        harness: 'codex',
        ...(repoId ? { repoId } : {}),
        profile: profile && AgentToolSelection.parse(profile),
      })
      return { ...found, servers: found.servers.map((s) => s.name) }
    }
    expect(at(undefined)).toEqual({ servers: ['docs'], off: [{ kind: 'mcp', name: 'own' }] })
    expect(at({})).toEqual({ servers: [], off: [{ kind: 'mcp', name: 'own' }], only: [] })
    // 'files' and 'own' are switched off for every project: listing them changes nothing.
    expect(at({ servers: ['one', 'two'], mcp: ['own'], plugins: ['p@m'] })).toEqual({
      servers: ['docs'],
      off: [{ kind: 'mcp', name: 'own' }],
      only: [
        { kind: 'mcp', name: 'own' },
        { kind: 'plugin', name: 'p@m' },
      ],
    })
  })

  it('a project’s own answer wins over the profile, on or off', () => {
    const own = { harness: 'codex', kind: 'mcp' as const, name: 'own', repoId: 'r' }
    let p = policy()
    p = { ...p, projects: withAgentToolProjectChoice(p, 'two', 'r', true) }
    p = { ...p, projects: withAgentToolProjectChoice(p, 'one', 'r', false) }
    p = { ...p, switches: withAgentToolSwitch(p, own, true) }
    const profile = AgentToolSelection.parse({ servers: ['one'] })
    const at = (repoId: string) => resolveAgentTools(p, { harness: 'codex', repoId, profile })
    expect(at('r').servers.map((s) => s.name)).toEqual(['files'])
    expect(at('r').only).toEqual([{ kind: 'mcp', name: 'own' }])
    expect(at('other').servers.map((s) => s.name)).toEqual(['docs'])
    expect(at('other').only).toEqual([])
  })

  it('refuses a secret in the settings, a name an agent would not take, and two alike', () => {
    const server = (over: object) => AgentToolServer.safeParse({ ...docs, ...over }).success
    const http = (over: object) => server({ transport: { ...docs.transport, ...over } })
    expect(server({})).toBe(true)
    expect(server({ name: 'My Server' })).toBe(false)
    expect(http({ headers: [{ name: 'a', secret: true }] })).toBe(true)
    expect(http({ headers: [{ name: 'a', secret: true, value: 'x' }] })).toBe(false)
    expect(http({ headers: [{ name: 'a', value: 'x\ny' }] })).toBe(false)
    expect(http({ url: 'https://me:pw@example.test/' })).toBe(false)
    expect(http({ url: 'file:///etc/passwd' })).toBe(false)
    expect(AgentToolsPolicy.safeParse({ servers: [docs, { ...docs, id: 'x' }] }).success).toBe(
      false,
    )
  })

  it('a secret’s key names its server and value, and no other secret', () => {
    const key = agentToolSecretKey('one', 'x-api-key')
    expect(isAgentToolSecretKey(key)).toBe(true)
    expect(isAgentToolSecretKey('integrations.linearApiKey')).toBe(false)
    const { transport } = AgentToolServer.parse({
      ...docs,
      transport: {
        ...docs.transport,
        headers: [
          { name: 'a', secret: true },
          { name: 'b', value: 'plain' },
        ],
      },
    })
    expect(agentToolSecretNames(transport)).toEqual(['a'])
  })
})
