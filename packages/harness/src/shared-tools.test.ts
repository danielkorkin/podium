/**
 * THE WORKSPACE'S SHARED MCP SERVERS AND THE SWITCHED-OFF TOOLS, in every agent's terminal
 * launch: each gets the servers its own way, no secret is in the argv or in a variable the
 * agent's commands inherit, no shared server's tools are approved, and a switch leaves out
 * exactly what the adapter says it can.
 */
import type { AgentKind } from '@podium/model'
import { describe, expect, it } from 'vitest'
import { grokAcpMcpServers } from './adapters/grok/mcp.js'
import { opencodeMcpLaunch } from './adapters/opencode/mcp.js'
import { claudeStreamMcpConfig } from './driver/families/claude-sdk/protocol.js'
import { testHarnessContext, testLaunchPosture } from './driver/testing/harness-context.js'
import { agentLaunchCommand } from './launch'
import { withoutSharedServers } from './mcp-servers.js'
import { applyTerms } from './posture.js'
import type { LaunchMode, SwitchedOffTool } from './posture-types.js'
import { harnessAdapterFor } from './registry.js'

const KINDS = ['claude-code', 'codex', 'antigravity', 'cursor', 'grok', 'opencode', 'pi'] as const
type Kind = Exclude<AgentKind, 'shell'>
const RUNTIME = '/run/podium-test/session'
const HEADER = 'header-secret'
const VARIABLE = 'variable-secret'
const CONFIG = JSON.stringify({
  mcpServers: {
    docs: {
      type: 'http',
      url: 'https://mcp.example.test/docs',
      headers: { 'x-api-key': HEADER },
      shared: true,
    },
    files: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'files-mcp'],
      env: { FILES_TOKEN: VARIABLE },
      shared: true,
    },
  },
})

function launch(
  kind: Kind,
  switchedOff: SwitchedOffTool[] = [],
  mcpConfig: string | null = CONFIG,
) {
  const version = { codex: '0.169.0', grok: '1.0.116' }[kind as string]
  const harnessContext = testHarnessContext({ kind, ...(version ? { version } : {}) })
  const { context: _context, ...posture } = testLaunchPosture(harnessContext)
  const spec = agentLaunchCommand(kind, {
    cwd: '/work',
    harnessContext,
    runtimeDir: RUNTIME,
    ...(mcpConfig ? { mcpConfig } : {}),
    posture: { ...posture, runtimeDir: RUNTIME, grants: { ...posture.grants, switchedOff } },
  })
  const files = 'files' in spec ? (spec.files ?? []) : []
  const env = ('env' in spec ? spec.env : undefined) ?? {}
  return {
    args: spec.args,
    files,
    env,
    file: (end: string) => files.find((f) => f.path.endsWith(end)),
  }
}

/** What an adapter's section adds to an engine or a turn. */
function terms(
  kind: Kind,
  mode: LaunchMode,
  switchedOff: SwitchedOffTool[],
  skillsOff: string[] = [],
) {
  const context = testHarnessContext({ kind, ...(kind === 'codex' ? { version: '0.169.0' } : {}) })
  const posture = testLaunchPosture(context)
  const adapter = harnessAdapterFor(kind)
  if (!adapter) throw new Error(kind)
  return applyTerms(
    { args: [], env: {}, files: [] },
    {
      posture: adapter.posture,
      request: {
        ...posture,
        runtimeDir: RUNTIME,
        mode,
        posture: { ...posture.posture, skillsOff },
        grants: { ...posture.grants, switchedOff },
      },
    },
  ).launch
}

describe('shared MCP servers', () => {
  it.each(
    KINDS,
  )('%s: no secret in the argv, the marker reaches nothing, no tool approved', (kind) => {
    const { args, env, files } = launch(kind)
    const everything = JSON.stringify([args, env, files])
    expect(everything).toContain(HEADER)
    expect(everything).toContain(VARIABLE)
    expect(args.join(' ')).not.toContain(HEADER)
    expect(args.join(' ')).not.toContain(VARIABLE)
    expect(files.map((file) => file.contents).join()).not.toContain('"shared"')
    expect(args.join(' ')).not.toMatch(
      /mcp__(docs|files)|MCPTool\((docs|files)|approval_mode="approve"/,
    )
  })

  it.each(KINDS.filter((kind) => kind !== 'codex'))('%s: no secret in the env', (kind) => {
    const env = JSON.stringify(launch(kind).env)
    expect(env).not.toContain(HEADER)
    expect(env).not.toContain(VARIABLE)
  })

  it('claude-code, antigravity, cursor and grok read one mcpServers file', () => {
    const servers = {
      docs: {
        type: 'http',
        url: 'https://mcp.example.test/docs',
        headers: { 'x-api-key': HEADER },
      },
      files: { command: 'npx', args: ['-y', 'files-mcp'], env: { FILES_TOKEN: VARIABLE } },
    }
    for (const [kind, name] of [
      ['claude-code', 'claude-tool-mounts.json'],
      ['antigravity', '/.agents/mcp_config.json'],
      ['cursor', '/mcp.json'],
      ['grok', '/grok-tools/.mcp.json'],
    ] as const) {
      expect(JSON.parse(launch(kind).file(name)?.contents ?? 'null'), kind).toEqual({
        mcpServers: servers,
      })
    }
    expect(launch('cursor').args).toEqual(expect.arrayContaining(['--plugin-dir', RUNTIME]))
    expect(launch('grok').args).toEqual(
      expect.arrayContaining(['--plugin-dir', `${RUNTIME}/grok-tools`]),
    )
  })

  it.skipIf(process.platform === 'win32')(
    'codex: a command server gets its variables through carriers the agent’s commands never see',
    () => {
      const { args, env } = launch('codex')
      expect(env.PODIUM_MCP_ENV_FILES__FILES_TOKEN).toBe(VARIABLE)
      expect(env).not.toHaveProperty('FILES_TOKEN')
      expect(args).toContain('mcp_servers.files.command="/bin/sh"')
      expect(args).toContain('mcp_servers.files.env_vars=["PODIUM_MCP_ENV_FILES__FILES_TOKEN"]')
      const exclude = args.find((arg) => arg.startsWith('shell_environment_policy.exclude='))
      expect(exclude).toContain('PODIUM_MCP_ENV_*')
    },
  )

  it('opencode: values sit in files the inline config names', () => {
    const { env, files } = launch('opencode')
    const { mcp } = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}')
    expect(mcp.files).toMatchObject({ type: 'local', command: ['npx', '-y', 'files-mcp'] })
    const reference = mcp.files.environment.FILES_TOKEN as string
    const path = reference.slice('{file:'.length, -1)
    expect(files.find((file) => file.path === path)?.contents).toBe(VARIABLE)
    expect(opencodeMcpLaunch(undefined, RUNTIME, 'engine')).toEqual({})
  })

  it('pi: registers them from an extension, their values read as plain text', () => {
    const odd = CONFIG.replace(VARIABLE, '!run $HOME').replace(HEADER, 'plain')
    const { args, file } = { ...launch('pi', [], odd) }
    expect(args).toEqual(expect.arrayContaining(['-e', `${RUNTIME}/pi-shared-tools.mjs`]))
    expect(file('pi-shared-tools.mjs')?.contents).toContain('"FILES_TOKEN":"$!run $$HOME"')
  })

  it('grok engine: takes them over its own pipe, in ACP’s shape', () => {
    expect(grokAcpMcpServers(CONFIG)).toEqual([
      {
        type: 'http',
        name: 'docs',
        url: 'https://mcp.example.test/docs',
        headers: [{ name: 'x-api-key', value: HEADER }],
      },
      {
        name: 'files',
        command: 'npx',
        args: ['-y', 'files-mcp'],
        env: [{ name: 'FILES_TOKEN', value: VARIABLE }],
      },
    ])
    expect(grokAcpMcpServers(undefined)).toEqual([])
  })

  it('an engine journal keeps Podium’s own servers and no shared one', () => {
    const own = { type: 'http', url: 'http://127.0.0.1:4100/mcp' }
    const both = JSON.stringify({
      mcpServers: { ...JSON.parse(CONFIG).mcpServers, podium: own },
    })
    expect(withoutSharedServers(both)).toBe(JSON.stringify({ mcpServers: { podium: own } }))
    expect(withoutSharedServers(CONFIG)).toBeUndefined()
    expect(withoutSharedServers('{')).toBeUndefined()
    expect(() => claudeStreamMcpConfig('{', RUNTIME, 'engine')).toThrow(/malformed/)
  })

  it.each(KINDS)('%s: a launch with no servers and no switches is as it was', (kind) => {
    const { args, files, env } = launch(kind, [], null)
    expect(JSON.stringify([args, files, env])).not.toMatch(
      /mcp_servers|mcp-config|plugin-dir|pi-shared|pi-switched|"mcp"|deny/,
    )
  })
})

describe('switched-off tools', () => {
  const OFF: SwitchedOffTool[] = [
    { kind: 'mcp', name: 'own' },
    { kind: 'plugin', name: 'helper@market' },
  ]

  it('codex: one override each, in every mode but a client', () => {
    for (const mode of ['terminal', 'engine', 'turn'] as const) {
      const { args } = terms('codex', mode, OFF)
      expect(args).toContain('mcp_servers.own.enabled=false')
      expect(args).toContain('plugins.helper@market.enabled=false')
    }
    expect(terms('codex', 'client', OFF).args.join(' ')).not.toContain('enabled=false')
    // Codex splits a key on ".": a dotted name would name another key.
    const dotted = terms('codex', 'engine', [{ kind: 'mcp', name: 'a.b' }])
    expect(dotted.args.join(' ')).not.toContain('a.b')
  })

  it('claude-code: a settings flag for an engine or a turn; a terminal’s ride its own file', () => {
    for (const mode of ['engine', 'turn'] as const) {
      const { args } = terms('claude-code', mode, OFF)
      expect(JSON.parse(args[args.indexOf('--settings') + 1] ?? '')).toEqual({
        deniedMcpServers: [{ serverName: 'own' }],
        enabledPlugins: { 'helper@market': false },
      })
    }
    expect(terms('claude-code', 'terminal', OFF).args).not.toContain('--settings')
  })

  it('claude-code: skills and tools share one settings flag, since only the last one counts', () => {
    const { args } = terms('claude-code', 'engine', OFF, ['review'])
    expect(args.filter((arg) => arg === '--settings')).toHaveLength(1)
    expect(JSON.parse(args[args.indexOf('--settings') + 1] ?? '')).toMatchObject({
      skillOverrides: { review: 'off' },
      deniedMcpServers: [{ serverName: 'own' }],
      enabledPlugins: { 'helper@market': false },
    })
  })

  it('opencode: switches the server off over the person’s config', () => {
    const { env } = terms('opencode', 'engine', OFF)
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}').mcp).toEqual({ own: { enabled: false } })
  })

  it('grok and pi: the server’s tools are refused', () => {
    expect(terms('grok', 'terminal', OFF).args).toEqual(
      expect.arrayContaining(['--deny', 'MCPTool(own__*)']),
    )
    const pi = terms('pi', 'turn', OFF)
    expect(pi.files[0]?.path).toBe(`${RUNTIME}/pi-switched-off-tools.mjs`)
    expect(pi.files[0]?.contents).toContain('["own"]')
  })

  it('an adapter that says it has no switch adds nothing for one', () => {
    for (const kind of KINDS) {
      const support = harnessAdapterFor(kind)?.capabilities.agentTools
      if (support?.mcpSwitch !== 'none') continue
      for (const mode of ['terminal', 'turn'] as const)
        expect(terms(kind, mode, OFF), kind).toEqual(terms(kind, mode, []))
    }
  })
})
